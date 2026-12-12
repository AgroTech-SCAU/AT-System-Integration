import {useEffect,useRef,useState} from 'react'
import {motion} from 'motion/react'
import {ApiError,type ApiClient} from '../api'
import {Icon} from '../components/Icon'
import {useLocale} from '../locale'
import {fade} from '../motion'
import type {Json} from './shared'
import './run-artifacts.css'

type Scalar=string|number|boolean
type Fields=Record<string,Scalar|Scalar[]>
type Item={id:string;label:string;status:string;available:boolean;image_declared?:boolean;metadata:Fields}
type Group={label:string;status:string;message:string;items:Item[]}
type Manifest={summary:Fields;groups:Group[]}

// The API resolves all paths against a frozen run, the renderer only handles opaque IDs
function useAttachment<T>(client:ApiClient,url:string|null){
 const {t}=useLocale()
 const [data,setData]=useState<T|null>(null)
 const [error,setError]=useState('')
 const [revision,setRevision]=useState(0)
 useEffect(()=>{
  if(!url)return
  const controller=new AbortController()
  client.request<T>(url,'GET',undefined,controller.signal).then(result=>{
   if(!controller.signal.aborted)setData(result)
  }).catch(cause=>{
   if(!controller.signal.aborted)setError(cause instanceof ApiError&&cause.details[0]?.reason||'读取失败')
  })
  return()=>controller.abort()
 },[client,url,revision])
 const retry=()=>{setError('');setData(null);setRevision(previous=>previous+1)}
 const failure=error&&<div className="artifact-message" role="status"><span>{t(error)}</span><button onClick={retry}><Icon name="refresh"/>{t('重试')}</button></div>
 return {data,failure,retry}
}

function Values({fields}:{fields:Fields}){
 const {t}=useLocale()
 const format=(value:Scalar)=>typeof value==='boolean'?t(value?'是':'否'):String(value)
 return <dl>{Object.entries(fields).map(([label,value])=><div key={label}>
  <dt>{label}</dt><dd>{Array.isArray(value)?value.map(format).join(' · '):format(value)}</dd>
 </div>)}</dl>
}

function Preview({client,base,item,group}:{client:ApiClient;base:string;item:Item;group:string}){
 const {t}=useLocale()
 const dialog=useRef<HTMLDialogElement>(null)
 const [broken,setBroken]=useState(false)
 const {data,failure,retry}=useAttachment<{image:string}>(client,item.available?base+'/'+encodeURIComponent(item.id):null)
 const label=[group,item.label].filter(Boolean).join(' · ')
 const invalid=broken||!!data&&!/^data:image\/(png|jpeg);base64,/.test(data.image)
 return <figure className="artifact-preview">
  <figcaption><strong>{label}</strong><span>{item.status}</span></figcaption>
  <div className="artifact-image">
   {!item.available?<p role="status">{t(item.image_declared?'清单已登记图像，文件不可用':'此项无可用图像')}</p>:failure||(
    invalid?<div className="artifact-message" role="status"><span>{t('图像无法解码')}</span><button onClick={()=>{setBroken(false);retry()}}>{t('重试')}</button></div>:
    !data?<p role="status">{t('正在读取图像')}</p>:
    <button aria-label={t('放大图像')} onClick={()=>dialog.current?.showModal()}>
     <motion.img initial={{opacity:0}} animate={{opacity:1}} transition={fade} src={data.image} alt={label} onError={()=>setBroken(true)}/>
     <span><Icon name="fit"/>{t('放大图像')}</span>
    </button>
   )}
  </div>
  <Values fields={item.metadata}/>
  {data&&!invalid&&<dialog ref={dialog} className="artifact-dialog" aria-label={label}>
   <header><strong>{label}</strong><button onClick={()=>dialog.current?.close()}>{t('关闭')}</button></header>
   <img alt={label} src={data.image}/>
  </dialog>}
 </figure>
}

function Browser({client,base,groups}:{client:ApiClient;base:string;groups:Group[]}){
 const {t}=useLocale()
 const [selection,setSelection]=useState<string>()
 const [missingOnly,setMissingOnly]=useState(false)
 const list=useRef<HTMLDivElement>(null)
 const entries=groups.flatMap(group=>group.items.map(item=>({group,item})))
 const missing=entries.filter(({item})=>!item.available)
 const visible=missingOnly?missing:entries
 const current=visible.find(({item})=>item.id===selection)||visible.find(({item})=>item.available)||visible[0]
 const index=visible.indexOf(current)
 const select=(position:number)=>{
  const next=visible[position]
  if(next)setSelection(next.item.id)
 }
 function nextMissing(){
  const i=entries.indexOf(current)
  const next=entries.slice(i+1).find(({item})=>!item.available)||missing[0]
  if(next)setSelection(next.item.id)
 }
 useEffect(()=>{
  const panel=list.current
  const active=panel?.querySelector<HTMLElement>('[aria-pressed=true]')
  if(!panel||!active)return
  const bounds=panel.getBoundingClientRect(),row=active.getBoundingClientRect()
  if(row.top<bounds.top)panel.scrollTop+=row.top-bounds.top-4
  else if(row.bottom>bounds.bottom)panel.scrollTop+=row.bottom-bounds.bottom+4
  if(panel.contains(document.activeElement))active.focus({preventScroll:true})
 },[current?.item.id,missingOnly])
 return <div className="artifact-content" tabIndex={-1} onKeyDown={e=>{
  if(e.altKey||e.ctrlKey||e.shiftKey||e.metaKey||e.nativeEvent.isComposing)return
  if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft'||(e.target as HTMLElement).closest('dialog,input,select,textarea'))return
  e.preventDefault()
  e.stopPropagation()
  if((e.target as HTMLElement).closest('.artifact-preview'))e.currentTarget.focus({preventScroll:true})
  select(index+(e.key==='ArrowRight'?1:-1))
 }}>
  {!!entries.length&&<div className="artifact-nav">
   <div>
    <button disabled={index<=0} onClick={()=>select(index-1)}>{t('上一个')}</button>
    <span role="status">{index+1} / {visible.length}</span>
    <button disabled={index>=visible.length-1} onClick={()=>select(index+1)}>{t('下一个')}</button>
   </div>
   <div>
    <button disabled={!missing.length} aria-pressed={missingOnly} onClick={()=>{
     setSelection((!missingOnly&&current.item.available?missing[0]:current).item.id)
     setMissingOnly(!missingOnly)
    }}>{t('只看无图项')} · {missing.length}</button>
    <button disabled={!missing.length||missing.length===1&&missing[0]===current} onClick={nextMissing}>{t('下一处缺项')}</button>
   </div>
  </div>}
  <div className="artifact-browser">
   <div ref={list} className="artifact-groups" role="group" aria-label={t('附件分组')}>
    {groups.map((row,i)=>{
     if(missingOnly&&row.items.every(item=>item.available))return null
     return <section key={i}>
      <header><strong>{row.label||t('分组 {0}',{0:i+1})}</strong><span>{row.status}</span></header>
      {row.message&&<p>{row.message}</p>}
      <div>{row.items.map((entry,position)=>missingOnly&&entry.available?null:
       <button key={entry.id} aria-pressed={entry.id===current?.item.id}
        className={entry.available?'':'artifact-missing'} onClick={()=>setSelection(entry.id)}>
        <span>{entry.label||t('图像 {0}',{0:position+1})}</span>
        <small>{[entry.status,!entry.available&&t(entry.image_declared?'文件不可用':'无图像')].filter(Boolean).join(' · ')}</small>
       </button>)}</div>
      {!row.items.length&&<p>{t('本组无附件')}</p>}
     </section>
    })}
   </div>
   {current?<Preview key={current.item.id} client={client} base={base} item={current.item} group={current.group.label}/>:<p>{t('无可预览图像')}</p>}
  </div>
 </div>
}

function Gallery({client,base}:{client:ApiClient;base:string}){
 const {t}=useLocale()
 const {data,failure,retry}=useAttachment<Manifest>(client,base)
 return <section className="run-artifacts" aria-label={t('运行附件')}>
  <div className="artifact-layout">
   <header>
    <h3>{t('运行附件')} <span>· {t('整轮结果')}</span></h3>
    {data&&<><Values fields={data.summary}/><button onClick={retry}><Icon name="refresh"/>{t('重新读取')}</button></>}
   </header>
   {failure||(!data?<p role="status">{t('正在读取附件清单')}</p>:!data.groups.length?
    <p>{t('本次运行暂无附件')}</p>:<Browser client={client} base={base} groups={data.groups}/>)}
  </div>
 </section>
}

function hasEnded(run:Json){
 return ['SUCCEEDED','FAILED','CANCELED','STOPPED','UNKNOWN'].includes(run.status)
}

export function canShowArtifacts(run:Json){
 return !!(run.id&&run.definition?.layout?.runtime_view?.artifacts&&(hasEnded(run)||run.variables?.manifest))
}

export default function RunArtifacts({client,run}:{client:ApiClient;run:Json}){
 if(!canShowArtifacts(run))return null
 const manifest=run.variables?.manifest,terminal=hasEnded(run)
 const base='/studio/flow-runs/'+encodeURIComponent(run.id)+'/artifacts'
 return <Gallery key={JSON.stringify([run.id,manifest,terminal])} client={client} base={base}/>
}
