import {useEffect,useRef,useState,useLayoutEffect} from 'react'
import type {ApiClient} from '../api'
import DisclosureCard from '../components/DisclosureCard'
import {preferredScrollBehavior} from '../motion'
import {useLocale} from '../locale'
import {ErrorFields,type Json} from './shared'

// Keep the leaf legible when several projects share a long directory prefix
export function ProjectPath({path,segments=1}:{path:string;segments?:number}){
 const parts=path.replace(/[\\/]+$/,'').split(/[\\/]/)
 const start=parts.length>segments?parts.slice(0,-segments).join('/').length:0
 return <span className="project-path" title={path}>
  {start>0&&<span>{path.slice(0,start)}</span>}
  <span><bdi dir="ltr">{path.slice(start)}</bdi></span>
 </span>
}

function ResourceReference({item,value,change,collect,busy}:{
 item:Json;value:string;change:(path:string)=>void;collect:()=>void;busy:boolean
}){
 const {t}=useLocale()
 const [open,setOpen]=useState(false)
 const input=useRef<HTMLInputElement>(null)
 useLayoutEffect(()=>{
  if(!open)return
  const section=input.current?.closest<HTMLElement>('.profile-resource')
  const body=input.current?.closest<HTMLElement>('.disclosure-card-collapse')
  const viewport=section?.closest<HTMLElement>('.disclosure-card-collapse')
  if(!section||!body||!viewport)return
  const observer=new ResizeObserver(()=>{
   if(body.clientHeight+1<body.scrollHeight)return
   observer.disconnect()
   if(body.contains(document.activeElement))return
   viewport.scrollTo({top:viewport.scrollTop+section.getBoundingClientRect().top-viewport.getBoundingClientRect().top,behavior:preferredScrollBehavior()})
  })
  observer.observe(body)
  return()=>observer.disconnect()
 },[open])
 return <DisclosureCard className="profile-resource" open={open} onOpenChange={setOpen}
   title={<ProjectPath path={item.path} segments={2}/>} summary={item.used_by.join(' · ')} status={t(item.exists?'路径存在':'路径不存在')}>
   <label className="field"><span>{t('新路径')}</span><input ref={input} title={item.path} disabled={busy} value={value} onChange={e=>change(e.target.value)}/></label>
   {item.packable&&item.file&&<button disabled={busy} onClick={collect}>{t('收集文件到工程')}</button>}
  </DisclosureCard>
}

export default function ProfileResources({client,robotId}:{client:ApiClient;robotId:string}){
 const {t}=useLocale(),[report,setReport]=useState<Json|null>(null),[mapping,setMapping]=useState<Record<string,string>>({}),[error,setError]=useState<unknown>(null),[busy,setBusy]=useState(false)
 useEffect(()=>{const controller=new AbortController();setReport(null);setMapping({});setError(null);void client.request<Json>(`/robot-profiles/${robotId}/dependencies`,'GET',undefined,controller.signal).then(setReport).catch(e=>{if(!controller.signal.aborted)setError(e)});return()=>controller.abort()},[client,robotId])
 async function apply(collect?:string[]){setBusy(true);setError(null);try{setReport(await client.request<Json>(`/robot-profiles/${robotId}/references`,'POST',collect?{collect}:{mapping:Object.fromEntries(Object.entries(mapping).filter(([,v])=>v.trim()))}));setMapping({});window.dispatchEvent(new Event('agro:ros:refresh'))}catch(e){setError(e)}finally{setBusy(false)}}
 const location=useRef<HTMLParagraphElement>(null)
 const [open,setOpen]=useState(false)
 useLayoutEffect(()=>{
  if(!open)return
  const root=location.current?.closest('.profile-resources')
  const list=root?.previousElementSibling
  const current=list?.querySelector<HTMLElement>('.is-current')
  if(!list||!current)return
  const keepSelected=()=>{
   if(list.contains(document.activeElement))return
   const row=current.getBoundingClientRect(),viewport=list.getBoundingClientRect()
   if(row.top<viewport.top||row.bottom>viewport.bottom)list.scrollTop+=row.top-viewport.top
  }
  keepSelected()
  const observer=new ResizeObserver(keepSelected)
  observer.observe(list)
  return()=>observer.disconnect()
 },[open,robotId])
 const missing=report?.references?.filter((item:Json)=>!item.exists)||[]
 return <DisclosureCard className="profile-resources" open={open} onOpenChange={setOpen} title={t('工程依赖与资源')} count={report?.references?.length||0} summary={t('工程保存配置，外部工作区仍需在本机准备')} status={error?t('读取失败'):!report?t('正在读取'):missing.length?t('缺少 {0} 项依赖',{0:missing.length}):t('路径已就绪')}>
  <p ref={location} className="resource-location">{report?.storage_path&&<ProjectPath path={report.storage_path}/>}</p>
  {(report?.references||[]).map((item:Json)=><ResourceReference key={item.path} item={item} busy={busy}
   value={mapping[item.path]||''} change={value=>setMapping(previous=>({...previous,[item.path]:value}))} collect={()=>void apply([item.path])}/>)}
  <p className="resource-advice">{t('重定位后需要重新加载受影响的执行环境，外部资源文件可收集到工程内')}</p>
  <button className="resource-apply" disabled={busy||!Object.values(mapping).some(v=>v.trim())} onClick={()=>void apply()}>{t('应用路径重定位')}</button><ErrorFields value={error}/>
 </DisclosureCard>
}
