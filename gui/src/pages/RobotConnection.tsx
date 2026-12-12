import DisclosureCard from '../components/DisclosureCard'
import {reportError, requestNavigation} from '../components/StudioDialogs'
import {AnimatePresence, motion} from 'motion/react'
import {springs, fade} from '../motion'
import {useLocale} from '../locale'
import {useEffect,useMemo,useRef,useState} from 'react'
import {Icon} from '../components/Icon'
import {ApiError} from '../api'
import RobotBindings from './RobotBindings'
import type {OfflineEndpoint} from './OfflineCommunications'
import InterfaceResources from './InterfaceResources'
import type {PageProps} from './shared'
import type {Workspace} from '../types'
import {locateStudio,takeStudioLocation,type StudioLocation} from '../studio-links'
import {endpointsOf,publishObservation,withinScope,type Endpoint,type Connection,type Graph} from './ros-discovery'
function matches(item:Endpoint,target:OfflineEndpoint){
 return item.kind===target.kind&&item.name===target.name&&item.types.includes(target.ros_type)
}
const resourcesSections=['interfaces','environment','modules','communications','uses']
function locationTab(location:StudioLocation|null){return location?.section==='bindings'?'bindings':location?.section==='observe'?'observe':location?.workspaceId||resourcesSections.includes(location?.section||'')?'resources':null}
function savedReturn(robotId:string):StudioLocation|null{const raw=sessionStorage.getItem('atil.robot.return.'+robotId);if(raw==='editor'||raw==='system')return {page:raw};try{const value=raw?JSON.parse(raw):null;return ['system','editor','runtime'].includes(value?.page)?value:null}catch{return null}}
export default function RobotConnection({client,robotId,onNavigate}:PageProps&{robotId:string;onNavigate:(page:Workspace)=>void}){
 const {t}=useLocale()
 const [location,setLocation]=useState<StudioLocation|null>(()=>takeStudioLocation(robotId,'overview'))
 const [tab,setTab]=useState<'resources'|'bindings'|'observe'>(()=>{const located=locationTab(location);if(located)return located;const requested=sessionStorage.getItem('atil.robot.tab.'+robotId);sessionStorage.removeItem('atil.robot.tab.'+robotId);return requested==='bindings'||requested==='observe'?requested:'resources'})

 const [returnTo,setReturnTo]=useState<StudioLocation|null>(()=>location?.returnTo||savedReturn(robotId))
 useEffect(()=>{
  if(location?.returnTo){setReturnTo(location.returnTo);sessionStorage.setItem('atil.robot.return.'+robotId,JSON.stringify(location.returnTo))}
 },[location,robotId])
 useEffect(()=>{const located=(event:Event)=>{const detail=(event as CustomEvent<StudioLocation>).detail;if(detail?.page!=='overview'||detail.robotId&&detail.robotId!==robotId)return;const next=takeStudioLocation(robotId,'overview')||detail;setLocation(next);const nextTab=locationTab(next);if(nextTab)setTab(nextTab)};window.addEventListener('agro:studio:located',located);return()=>window.removeEventListener('agro:studio:located',located)},[robotId])
 const key='atil.graph.'+robotId
 const [graph,setGraph]=useState<Graph|null>(()=>{try{return JSON.parse(localStorage.getItem(key)||'null')}catch{return null}})
 const [scope,setScope]=useState<Connection|null>(null)
 const [scan,setScan]=useState<'idle'|'reading'|'found'|'failed'|'stale'>('idle')
 const [target,setTarget]=useState<OfflineEndpoint|null>(null)
 const comparison=useRef<HTMLDivElement>(null)
 const selectedFrom=useRef<HTMLElement|null>(null),compare=useRef<OfflineEndpoint|null>(null)
 const changing=useRef(0),scanEpoch=useRef(0)
 const connected=scan==='found'&&withinScope(scope,graph?.connection)
 const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[query,setQuery]=useState(''),[filter,setFilter]=useState('all')
 const [selected,setSelected]=useState<Endpoint|null>(null),[type,setType]=useState(''),[schema,setSchema]=useState<Record<string,unknown>|null>(null),[sample,setSample]=useState<Record<string,unknown>|null>(null),[reading,setReading]=useState(false)
 const [sampleOpen,setSampleOpen]=useState(false)
 const [simTime,setSimTime]=useState(false)
 const [domain,setDomain]=useState(0),[namespace,setNamespace]=useState('/'),[settings,setSettings]=useState(false),[mode,setMode]=useState('subscribe_wait')
 const generation=useRef(0),alive=useRef(true)
 const error=(cause:unknown)=>{reportError(cause);return cause instanceof ApiError?cause.details.map(item=>t(item.reason)).join(' · ')||t("连接暂时不可用"):String(cause)}
 function showScope(value:Connection){
  setScope(value);setDomain(value.domain_id);setNamespace(value.namespace);setSimTime(value.use_sim_time===true)
 }
 async function discover(declaration=target){
  const epoch=++scanEpoch.current
  setBusy(true);setScan('reading');setMessage('');setSelected(null);setType('')
  try{
   const result=await client.request<Graph>('/ros/interfaces')
   if(epoch!==scanEpoch.current)return
   const saved=await client.request<Connection>('/ros/connection')
   if(epoch!==scanEpoch.current)return
   if(settings)setScope(saved)
   else showScope(saved)
   if(!result.connected){setScan('failed');return}
   if(!withinScope(saved,result.connection)){setScan('stale');return}
   const sample={...result,observedAt:Date.now()}
   setGraph(sample);setScan('found')
   publishObservation(key,sample)
   if(declaration&&compare.current===declaration){
    const candidates=endpointsOf(sample).filter(item=>matches(item,declaration))
    if(candidates.length===1){setSelected(candidates[0]);setType(declaration.ros_type)}
   }
  }catch(cause){
   if(epoch===scanEpoch.current){
    setScan('failed')
    setMessage(cause instanceof ApiError?cause.details.map(item=>t(item.reason)).join(' · '):t('连接暂时不可用'))
   }
  }finally{if(epoch===scanEpoch.current)setBusy(false)}
 }
 useEffect(()=>{
  alive.current=true
  const epoch=scanEpoch.current
  void client.request<Connection>('/ros/connection').then(value=>{if(epoch===scanEpoch.current)showScope(value)})
   .catch(cause=>{if(epoch===scanEpoch.current)setMessage(error(cause))})
  return()=>{alive.current=false;generation.current++;scanEpoch.current++;changing.current++}
 },[client,robotId])
 useEffect(()=>{setSchema(null);setSample(null);setSampleOpen(false);if(!selected||!type)return;const revision=++generation.current;void client.request<Record<string,unknown>>(`/ros/schema?kind=${selected.kind==='topic'?'subscribe_wait':selected.kind}&ros_type=${encodeURIComponent(type)}`).then(value=>{if(revision===generation.current&&alive.current)setSchema(value)}).catch(cause=>{if(revision===generation.current&&alive.current)setMessage(error(cause))});return()=>{generation.current++}},[selected?.name,selected?.kind,type])
 const endpoints=useMemo(()=>endpointsOf(graph),[graph])
 const outside=target&&scope&&scope.namespace!=='/'&&target.name!==scope.namespace&&!target.name.startsWith(scope.namespace+'/')
 const candidates=target&&connected&&!outside?endpoints.filter(item=>matches(item,target)):[]
 const shown=(candidates.length>1?candidates:endpoints).filter(item=>(filter==='all'||item.kind===filter)&&
  (item.name+' '+item.types.join(' ')).toLowerCase().includes(query.toLowerCase()))
 const scanState=scan==='reading'?'正在发现':scan==='failed'?'本次扫描失败':scan==='stale'?'扫描范围已变化，请重新扫描':
  !connected?graph?'上次扫描结果':'尚未扫描':!target?'已完成在线观测':outside?'声明不在已保存的命名空间':candidates.length===1?'名称与类型匹配':
  candidates.length?'多个候选，请选择':'当前范围无匹配'
 const role=target&&t(target.role==='publisher'?'发布端':target.role==='subscriber'?'订阅端':target.role==='server'?'服务端':'客户端')
 async function saveConnection(){
  setBusy(true)
  try{
   const saved=await client.request<Connection>('/ros/connection','PUT',{domain_id:domain,namespace,use_sim_time:simTime})
   if(!alive.current)return
   showScope(saved);setSettings(false);setGraph(null);setSelected(null);localStorage.removeItem(key)
   await discover(compare.current)
  }catch(cause){if(alive.current)setMessage(error(cause))}finally{if(alive.current)setBusy(false)}
 }
 async function read(){if(!selected)return;const revision=generation.current;setReading(true);try{const result=await client.request<Record<string,unknown>>(`/ros/message?interface=${encodeURIComponent(selected.name)}&ros_type=${encodeURIComponent(type)}`);if(revision===generation.current){setSample(result);setSampleOpen(true)}}catch(cause){if(revision===generation.current)setMessage(error(cause))}finally{setReading(false)}}
 async function changeTab(next:'resources'|'bindings'|'observe',endpoint?:OfflineEndpoint){
  if(next===tab)return
  const request=++changing.current
  const trigger=document.activeElement
  if(!await requestNavigation(tab==='bindings'?'agro:robot:leave-bindings':'agro:workspace:leave')||request!==changing.current)return
  setTab(next)
  if(next==='observe'&&endpoint){
   selectedFrom.current=trigger instanceof HTMLElement?trigger:null
   compare.current=endpoint;setTarget(endpoint);setFilter(endpoint.kind);setQuery(endpoint.name)
   requestAnimationFrame(()=>{if(changing.current===request)comparison.current?.focus({preventScroll:true})})
   void discover(endpoint)
  }else if(next==='observe'&&target){
   compare.current=null;setTarget(null);setFilter('all');setQuery('')
  }else if(next==='resources'&&selectedFrom.current){
   const previous=selectedFrom.current
   selectedFrom.current=null
   requestAnimationFrame(()=>{if(changing.current===request&&previous.isConnected)previous.focus({preventScroll:true})})
  }
 }
 function create(){if(!selected||!type)return;sessionStorage.setItem('atil.task.seed',JSON.stringify({robotId,kind:selected.kind==='topic'?mode:selected.kind,interface:selected.name,ros_type:type,name:selected.name.split('/').filter(Boolean).at(-1)||t("新任务")}));onNavigate('system')}
 return <div className="robot-connection">
 {tab==='observe'&&<>
  <header className="connection-header">
   <div><span className={'connection-indicator '+(connected?'online':'')}/><strong role="status">{t(scanState)}</strong>
    {scope&&<small>Domain {scope.domain_id} · {scope.namespace}</small>}
   </div>
   <div className="buttons">
    <button disabled={busy||!scope} onClick={()=>setSettings(!settings)}><Icon name="settings"/>{t('连接设置')}</button>
    <button disabled={busy} onClick={()=>void discover()}><Icon name="refresh"/>{t(busy?'正在发现':'刷新接口')}</button>
   </div>
  </header>
  {(target||graph)&&<div className="iw-discovery-scope" role="region" aria-label={t("在线对照")} ref={comparison} tabIndex={-1}>
   {target&&<div><strong>{role} · {target.kind}</strong><code>{target.name}</code><code>{target.ros_type}</code>
    <button onClick={()=>{compare.current=null;setTarget(null);setFilter('all');setQuery('')}}>{t('清除对照')}</button>
   </div>}
   {graph&&<small>{t(connected?'本次扫描':'上次扫描结果')} · {graph.connection?'Domain '+graph.connection.domain_id+' · '+graph.connection.namespace:t('未记录范围')}
    {graph.observedAt&&' · '+new Date(graph.observedAt).toLocaleString()}
    {connected&&' · '+t('运行前仍需检查提供端就绪状态')}
   </small>}
  </div>}
 </>}
 <AnimatePresence initial={false}>{settings&&tab==='observe'&&<motion.div className="connection-settings-region" initial={{height:0,opacity:0}} animate={{height:'auto',opacity:1}} exit={{height:0,opacity:0}} transition={{...springs.spatial,opacity:fade}}><section className="connection-settings"><label className="field"><span>{t("ROS 域")}</span><input type="number" min={0} max={232} value={domain} onChange={e=>setDomain(Number(e.target.value))}/></label><label className="field"><span>{t("命名空间筛选")}</span><input value={namespace} onChange={e=>setNamespace(e.target.value)} placeholder="/robot"/></label><label><input type="checkbox" checked={simTime} onChange={e=>setSimTime(e.target.checked)}/>{t("使用仿真时钟 /clock")}</label><button disabled={busy} className="primary" onClick={()=>void saveConnection()}>{t("连接此环境")}</button><p>{t("在运行 ROS 的主机启动 Studio 服务，选择相同的 ROS 域即可发现接口")}</p></section></motion.div>}</AnimatePresence>
 <nav className="robot-connection-tabs" role="tablist" aria-label={t("机器人配置")}><button role="tab" aria-selected={tab==='resources'} onClick={()=>void changeTab('resources')}>{tab==='resources'&&<motion.span className="workspace-selection" layoutId="connection-tab" transition={springs.quick}/>}{t("子系统 ROS2 工作区")}</button><button role="tab" aria-selected={tab==='bindings'} onClick={()=>void changeTab('bindings')}>{tab==='bindings'&&<motion.span className="workspace-selection" layoutId="connection-tab" transition={springs.quick}/>}{t("任务通信配置")}</button><button role="tab" aria-selected={tab==='observe'} onClick={()=>void changeTab('observe')}>{tab==='observe'&&<motion.span className="workspace-selection" layoutId="connection-tab" transition={springs.quick}/>}{t("在线接口查看")}</button>{returnTo&&<button onClick={async()=>{if(await locateStudio(returnTo)){sessionStorage.removeItem('atil.robot.return.'+robotId);setReturnTo(null)}}}><Icon name="arrow-left"/>{t(returnTo.page==='runtime'?'返回运行台':'返回任务')}</button>}</nav>
 <div className="iw-resource-pane" hidden={tab!=='resources'} inert={tab!=='resources'}>
  <InterfaceResources onObserve={endpoint=>void changeTab('observe',endpoint)} client={client} robotId={robotId} location={location}/>
 </div>
 {tab==='resources'?null:tab==='bindings'?<RobotBindings client={client} robotId={robotId} available={withinScope(scope,graph?.connection)?endpoints:[]} online={connected}/>:<div className="interface-workspace"><aside className="interface-browser"><div className="interface-search"><Icon name="search"/><input aria-label={t("搜索 ROS 接口")} value={query} onChange={e=>setQuery(e.target.value)} placeholder={t("搜索名称或消息类型")}/></div><nav aria-label={t("接口类型")} className="interface-filters">{[['all',t("全部")],['action','Action'],['service',t("服务")],['topic',t("话题")]].map(([id,label])=><button key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}</nav><div className="interface-list">{shown.map((item,index)=><button className="list-card" key={item.kind+item.name+index} aria-current={selected===item||target&&candidates.length===1&&matches(item,target)&&selected?.name===item.name&&selected.kind===item.kind?'true':undefined} onClick={()=>{setSelected(item);setType(target&&matches(item,target)?target.ros_type:item.types[0]||'');setMessage('')}}><span className={'transport-icon '+item.kind}>{item.kind==='action'?'A':item.kind==='service'?'S':'T'}</span><span><strong>{item.name}</strong><small>{item.types.join(' · ')}</small></span></button>)}{!shown.length&&<div className="interface-empty"><Icon name="association" size="xl"/><strong>{endpoints.length?t("没有匹配的接口"):busy?t("正在发现机器人"):t("尚未发现接口")}</strong><p>{endpoints.length?t("试试其他名称或类型"):t("检查 ROS 环境是否已启动，也可以先手动定义任务")}</p>{!endpoints.length&&<button onClick={()=>onNavigate('system')}>{t("手动创建任务 →")}</button>}</div>}</div><footer>{t("接口 {0}",{0:shown.length})}{graph&&!connected?t(" · 离线缓存"):''}</footer></aside>
 <section className="interface-detail">{selected?<><header><span className={'transport-icon '+selected.kind}>{selected.kind==='action'?'A':selected.kind==='service'?'S':'T'}</span><div><h2>{selected.name}</h2><p>{selected.kind==='action'?t("有目标、反馈与结果的异步任务"):selected.kind==='service'?t("请求与响应"):t("消息数据流")}</p></div></header><label className="field"><span>{t("消息类型")}</span><select value={type} onChange={e=>setType(e.target.value)}>{selected.types.map(name=><option key={name}>{name}</option>)}</select></label><div className="interface-schema"><h3>{selected.kind==='action'?t("目标与反馈"):selected.kind==='service'?t("请求与响应"):t("消息结构")}</h3>{schema?<>{[['fields',selected.kind==='topic'?t("消息"):t("请求")],['output_fields',t("结果")],['feedback_fields',t("反馈")]].filter(([id])=>schema[id]&&(id==='fields'||id==='output_fields'&&selected.kind!=='topic'||id==='feedback_fields'&&selected.kind==='action')).map(([id,label])=><DisclosureCard key={selected.kind+selected.name+id} title={label} summary={type} count={schema[id]&&typeof schema[id]==='object'?Object.keys(schema[id] as object).length:0}><pre>{JSON.stringify(schema[id],null,2)}</pre></DisclosureCard>)}</>:<p>{t("消息结构不可用时，可先定义任务，安装对应的 ROS 消息类型后再读取字段")}</p>}</div>{selected.kind==='topic'&&<DisclosureCard title={t("最近消息")} open={sampleOpen} onOpenChange={setSampleOpen} summary={sample?sample.received?t("已收到消息"):t("等待期间没有收到消息"):t("读取一条消息")} actions={<button disabled={reading||!connected} onClick={()=>void read()}>{reading?t("等待消息"):t("读取一条消息")}</button>}>{sample&&<pre>{sample.received?JSON.stringify(sample.message,null,2):t("等待期间没有收到消息")}</pre>}</DisclosureCard>}<footer className="interface-create">{selected.kind==='topic'&&<select aria-label={t("话题任务方式")} value={mode} onChange={e=>setMode(e.target.value)}><option value="subscribe_wait">{t("等待话题消息")}</option><option value="publish_once">{t("发布一次话题消息")}</option><option value="publish_periodic">{t("持续发布话题消息")}</option></select>}<button className="primary" onClick={create}><Icon name="plus"/>{t("从此接口创建任务")}</button></footer></>:<div className="interface-welcome"><img src="/ui/brand/association.png" alt={t("ATIL 协会标志")}/><h2>{t("观察机器人接口")}</h2><p>{t("在左侧选择话题、服务或 Action")}<br/>{t("查看数据结构，将它变成可以复用的任务")}</p><button onClick={()=>onNavigate('system')}>{t("打开任务库 →")}</button></div>}</section></div>}
 {message&&<div className="connection-message" role="status">{t(message)}</div>}</div>
}
