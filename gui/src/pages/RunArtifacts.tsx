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
type Item={id:string;label:string;status:string;available:boolean;metadata:Fields}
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
   {!item.available?<p role="status">{t('此项无可用图像')}</p>:failure||(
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

function Gallery({client,base}:{client:ApiClient;base:string}){
 const {t}=useLocale()
 const {data,failure,retry}=useAttachment<Manifest>(client,base)
 const [selection,setSelection]=useState<{group:number;item:Item}>()
 const groups=data?.groups||[]
 const first=Math.max(0,groups.findIndex(group=>group.items.some(item=>item.available)))
 const group=groups[selection?.group??first]
 const item=selection?.item||group?.items.find(entry=>entry.available)||group?.items[0]
 return <section className="run-artifacts" aria-label={t('运行附件')}>
  <header><h3>{t('运行附件')}</h3>{data&&<Values fields={data.summary}/>}</header>
  {failure||(!data?<p role="status">{t('正在读取附件清单')}</p>:!groups.length?
   <div className="artifact-message"><span>{t('本次运行暂无附件')}</span><button onClick={retry}>{t('重新读取')}</button></div>:
   <div className="artifact-browser">
    <div className="artifact-groups" role="group" aria-label={t('附件分组')}>
     {groups.map((row,index)=><section key={index}>
      <header><strong>{row.label||t('分组 {0}',{0:index+1})}</strong><span>{row.status}</span></header>
      {row.message&&<p>{row.message}</p>}
      <div>{row.items.map((entry,position)=><button key={entry.id} aria-pressed={entry.id===item?.id}
       className={entry.available?'':'artifact-missing'} onClick={()=>setSelection({group:index,item:entry})}>
       <span>{entry.label||t('图像 {0}',{0:position+1})}</span>
       <small>{[entry.status,!entry.available&&t('无图像')].filter(Boolean).join(' · ')}</small>
      </button>)}</div>
      {!row.items.length&&<p>{t('本组无附件')}</p>}
     </section>)}
    </div>
    {item?<Preview key={item.id} client={client} base={base} item={item} group={group.label}/>:<p>{t('无可预览图像')}</p>}
   </div>)}
 </section>
}

export default function RunArtifacts({client,run}:{client:ApiClient;run:Json}){
 const terminal=['SUCCEEDED','FAILED','CANCELED','STOPPED','UNKNOWN'].includes(run.status)
 const manifest=run.variables?.manifest
 if(!run.id||!run.definition?.layout?.runtime_view?.artifacts||(!terminal&&!manifest))return null
 const base='/studio/flow-runs/'+encodeURIComponent(run.id)+'/artifacts'
 return <Gallery key={JSON.stringify([run.id,manifest,terminal])} client={client} base={base}/>
}
