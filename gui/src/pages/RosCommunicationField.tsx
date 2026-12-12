import {providerRole} from './task-seed'
import type {OfflineEndpoint} from './OfflineCommunications'
import type {WorkspaceResolution} from './InterfaceWorkspacePicker'
import {useEffect, useRef, useState} from 'react'
import {AnimatePresence} from 'motion/react'
import type {ApiClient} from '../api'
import {AnchoredPopover} from '../components/AnchoredPopover'
import {Icon} from '../components/Icon'
import {useLocale} from '../locale'

import {endpointsOf,publishObservation,withinScope,type Endpoint as RosEndpoint,type Connection,type Graph} from './ros-discovery'
export type {RosEndpoint}
export default function RosCommunicationField({client,robotId,kind,rosType,value,onChange,disabled=false,available,online=false,offline,workspaceIds,autoSelect=false}:{client:ApiClient;robotId?:string;kind:string;rosType:string;value:string;onChange:(value:string)=>void;disabled?:boolean;available?:RosEndpoint[];online?:boolean;offline?:OfflineEndpoint[];workspaceIds?:string[];autoSelect?:boolean}){
  const {t}=useLocale(),alive=useRef(true)
  const [anchor,setAnchor]=useState<HTMLButtonElement|null>(null),[query,setQuery]=useState('')
  const [endpoints,setEndpoints]=useState<RosEndpoint[]>([]),[discovered,setDiscovered]=useState(false),[attempted,setAttempted]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('')
  const [scanned,setScanned]=useState<OfflineEndpoint[]>([])
  const selectionKey=(workspaceIds||[]).join('|')
  useEffect(()=>{if(offline!==undefined){setScanned(offline);return}setScanned([]);if(!workspaceIds?.length)return;const controller=new AbortController();void client.request<WorkspaceResolution>('/ros/interface-workspaces/resolve','POST',{workspace_ids:workspaceIds},controller.signal).then(result=>{if(!controller.signal.aborted)setScanned(result.communications||[])}).catch(()=>{});return()=>controller.abort()},[client,offline,selectionKey])
  const key='atil.graph.'+(robotId||'current')
  const group=kind==='action'?'action':kind==='service'?'service':'topic'
  const label=t(group==='action'?'Action 通信名称':group==='service'?'服务通信名称':'话题通信名称')
  useEffect(()=>{
    alive.current=true;setDiscovered(false);setAttempted(false);setEndpoints([]);setNotice('')
    try{const cached=JSON.parse(localStorage.getItem(key)||'null');if(cached)setEndpoints(endpointsOf(cached))}catch{}
    const receive=(event:Event)=>{const result=(event as CustomEvent<{key:string;graph:Graph}>).detail;if(result.key===key){setEndpoints(endpointsOf(result.graph));setAttempted(true);setDiscovered(result.graph.connected)}}
    window.addEventListener('agro:ros:discovered',receive)
    return()=>{alive.current=false;window.removeEventListener('agro:ros:discovered',receive)}
  },[client,key])
  const source=discovered?endpoints:available||endpoints
  const matches=source.filter(item=>item.kind===group&&item.types.includes(rosType))
  const candidates=scanned.filter(item=>item.kind===group&&item.ros_type===rosType)
  const ready=candidates.filter(item=>item.status==='resolved')
  const unique=[...new Set(ready.map(item=>item.name))]
  const filled=useRef(''),candidateKey=group+'|'+rosType+'|'+selectionKey+'|'+unique.join('|')
  useEffect(()=>{if(autoSelect&&!disabled&&unique.length===1&&filled.current!==candidateKey){filled.current=candidateKey;if(!value.trim())onChange(unique[0])}},[autoSelect,disabled,value,candidateKey])
  const declarations=ready.filter(item=>item.name===value.trim())
  const hasProvider=declarations.some(item=>item.role===providerRole(kind))
  const offlineStatus=hasProvider?'已匹配离线提供端':!declarations.length?'通信名称已配置':group!=='topic'?'仅客户端，需确认服务端':kind==='subscribe_wait'?'需确认发布端':'需确认订阅端'
  const found=!!value.trim()&&matches.some(item=>item.name===value.trim())
  const isOnline=attempted?discovered:online
  async function discover(){
    if(busy)return
    setBusy(true);setAttempted(true);setDiscovered(false);setNotice('')
    try{
      const graph=await client.request<Graph>('/ros/interfaces')
      if(!alive.current)return
      const saved=await client.request<Connection>('/ros/connection')
      if(!alive.current)return
      if(!graph.connected){setNotice(t('当前无法发现在线接口，仍可离线填写通信名称'));return}
      if(!withinScope(saved,graph.connection)){setNotice(t('扫描范围已变化，请重新扫描'));return}
      publishObservation(key,{...graph,observedAt:Date.now()})
      setNotice(t('观测于 {0}',{0:new Date().toLocaleTimeString()})+' · Domain '+saved.domain_id+' · '+saved.namespace)
    }catch{if(alive.current){setDiscovered(false);setNotice(t('当前无法发现在线接口，仍可离线填写通信名称'))}}
    finally{if(alive.current)setBusy(false)}
  }
  const invalid=!!value.trim()&&(!value.trim().startsWith('/')||/\s/.test(value.trim())||value.trim().length>240)
  return <div className="ros-communication-field" data-task-section="communication"><label className="field"><span>{label}</span><div className="ros-communication-input"><input data-studio-field="interface" title={t('接口类型决定参数格式，通信名称指定实际使用的话题、服务或 Action')} aria-label={label} aria-invalid={invalid} disabled={disabled} value={value} placeholder={t('填写实际通信名称，以 / 开头')} onChange={event=>onChange(event.target.value)}/><button type="button" disabled={disabled||!rosType} aria-label={t('选择离线扫描的通信名称')} aria-haspopup="dialog" aria-expanded={!!anchor} onClick={event=>setAnchor(anchor?null:event.currentTarget)}><Icon name="chevron-down"/></button></div></label>
    <div className="ros-communication-status"><span>{t(!value.trim()?unique.length>1?'存在多个离线通信名称，请选择':'选择扫描结果或填写通信名称':invalid?'通信名称格式待修正':offlineStatus)}</span><button type="button" title={t('在线对照只检查名称与类型，执行前还需确认提供端就绪')} disabled={disabled||busy} onClick={()=>void discover()}><Icon name="refresh"/>{t(busy?'正在观测':'在线对照')}</button></div>
    {(isOnline||attempted)&&<p className="ros-field-hint">{t('在线对照只检查名称与类型，执行前还需确认提供端就绪')}</p>}
    {invalid&&<small className="ros-invalid">{t('填写以 / 开头且不含空格的通信名称')}</small>}
    {value.trim()&&isOnline&&<p className="ros-field-hint">{t(found?'本次观测已匹配名称与类型':'本次观测未匹配名称与类型')}</p>}
    {notice&&<p className="ros-field-hint" role="status">{notice}</p>}
    <AnimatePresence>{anchor&&<AnchoredPopover anchor={anchor} role="dialog" label={t('选择通信名称')} align="end" className="ros-communication-options" onClose={()=>setAnchor(null)}><div className="ros-search"><Icon name="search"/><input autoFocus aria-label={t('搜索通信名称')} placeholder={t('搜索通信名称')} value={query} onChange={event=>setQuery(event.target.value)}/></div><small>{t('工作区离线扫描')}</small><div className="ros-select-scroll">{candidates.filter(item=>(item.name+' '+item.node).includes(query)).map(item=><button type="button" key={item.workspace_id+':'+item.id} disabled={item.status!=='resolved'} title={item.reason} onClick={()=>{onChange(item.name);setAnchor(null)}}><span><code>{item.name||item.expression}</code><small>{t(item.role==='publisher'?'发布端':item.role==='subscriber'?'订阅端':item.role==='server'?'服务端':'客户端')} · {item.workspace_name} · {item.node}<br/>{item.source}:{item.line}{item.status!=='resolved'?' · '+item.reason:''}</small></span>{value===item.name&&<span>✓</span>}</button>)}{!candidates.length&&<p>{t('此类型暂无离线通信声明，请在子系统工作区重新扫描或补充启动参数')}</p>}{!!matches.length&&<><small>{t(isOnline?'在线对照结果':'此前观测记录')}</small>{matches.filter(item=>item.name.includes(query)&&!unique.includes(item.name)).map(item=><button type="button" key={item.name} onClick={()=>{onChange(item.name);setAnchor(null)}}><code>{item.name}</code></button>)}</>}</div></AnchoredPopover>}</AnimatePresence>
  </div>
}
