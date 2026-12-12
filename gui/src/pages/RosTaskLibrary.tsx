import DataContractEditor from './DataContractEditor'
import DisclosureCard from '../components/DisclosureCard'
import TaskResults from './TaskResults'
import TaskProvider from './TaskProvider'
import {focusWhenVisible,restoreTaskAnchor,taskAnchor,fieldPath,taskControl,type TaskPanel,type TaskViewAnchor} from './task-view'
import {locateStudio,peekStudioLocation,takeStudioLocation,taskReturnKey,type StudioLocation} from '../studio-links'
import {readTaskSeed,clearTaskSeed} from './task-seed'
import {fieldContract,schemaPaths} from '../data-contracts'
import type {FieldNote} from './FieldNoteEditor'
import type {OfflineEndpoint} from './OfflineCommunications'
import RosCommunicationField from './RosCommunicationField'
import RosSelect from '../components/StudioSelect'
import InterfaceIssues from './InterfaceIssues'
import {confirmDialog, nameDialog, unsavedDialog, deferNavigation} from '../components/StudioDialogs'
import {AnimatePresence,motion} from 'motion/react'
import {springs, fade, isComposingKey} from '../motion'
import {useLocale} from '../locale'
import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Field} from '../components/Foundation'
import {AnchoredPopover} from '../components/AnchoredPopover'
import {Icon} from '../components/Icon'
import {TaskIcon, TaskIconPicker} from '../components/TaskIconPicker'
import {ApiError} from '../api'
import {ErrorFields,type PageProps} from './shared'
import InterfaceWorkspacePicker, {type InterfaceWorkspace, type WorkspaceResolution, type WorkspaceInterface, type InterfaceIssue} from './InterfaceWorkspacePicker'
import SchemaMessageForm, {MessageFieldIssues, fallbackFields, reconcileFields, invalidMessageFields, schemaFieldAt, type MessageSchema} from './SchemaMessageForm'
import type {Workspace} from '../types'

type Contract={type:string;unit?:string;[key:string]:unknown}
type PortRow={key:string;name:string;path:string;contract:Contract}
type ExtraPortField={path:string;contract:Contract}
export type RosTask={
 id?:string;name:string;icon?:string;icon_mode?:'workspace'|'manual';kind:'service'|'action'|'publish_once'|'publish_periodic'|'subscribe_wait'|'compute'
 execution_policy?:Record<string,boolean>;compute_entrypoint?:string;path_fields?:string[];
 operation?:string;execution_workspace_id?:string;module_ids?:string[];startup_policy?:'managed'|'external';stop_observation?:Record<string,unknown>
 resource_labels?:Record<string,string>;interface:string;ros_type:string;schema_id?:string;workspace_ids?:string[];payload:Record<string,unknown>;stop_payload?:Record<string,unknown>
 condition?:{field?:string;operator?:string;value?:unknown};success_condition?:{field?:string;operator?:string;value?:unknown};rate_hz:number;timeout_s:number
 stop_confirmation_field?:string;error_message_field?:string;stop_recovery_service?:string
 qos_reliability?:'reliable'|'best_effort';inputs?:Record<string,Contract>;outputs?:Record<string,Contract>
 input_bindings?:Record<string,string>;output_bindings?:Record<string,string>;resources?:{name:string;access:'exclusive'|'shared'}[]
}
type Props=PageProps&{
 entry?:'system'|'editor'
 owner?:Pick<StudioLocation,'machineId'|'stateId'|'stateLabel'|'phase'>
 returnLocation?:StudioLocation|null
 robotId?:string;onNavigate?:(page:Workspace)=>void;requestedTask?:string;requestKey?:number;contextLabel?:string;onBound?:(reference:string)=>void;onBack?:()=>void;onCancelOpen?:()=>void;requestedSection?:string;requestedField?:string}
const kinds:RosTask['kind'][]=['action','service','publish_once','publish_periodic','subscribe_wait','compute']
const names:Record<RosTask['kind'],string>={compute:'数据处理',action:'执行 Action 目标',service:'调用 Service 服务',publish_once:'发布一次话题消息',publish_periodic:'持续发布话题消息',subscribe_wait:'等待话题消息'}
const fresh=(translate=(value:string)=>value):RosTask=>({icon:'generic',icon_mode:'workspace',name:translate('未命名任务'),kind:'action',interface:'',ros_type:'',payload:{},condition:{operator:'any'},rate_hz:5,timeout_s:15,inputs:{},outputs:{},input_bindings:{},output_bindings:{},resources:[]})
const pretty=(value:unknown)=>JSON.stringify(value??{},null,2)
const isRecord=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)
function leafFields(value:Record<string,unknown>,prefix:string[]=[]):{path:string[];value:unknown}[]{return Object.entries(value).flatMap(([name,content])=>isRecord(content)&&Object.keys(content).length?leafFields(content,[...prefix,name]):[{path:[...prefix,name],value:content}])}
const portRows=(task:RosTask,direction:'inputs'|'outputs'):PortRow[]=>direction==='inputs'?Object.entries(task.inputs||{}).flatMap(([name,contract])=>{const paths=Object.entries(task.input_bindings||{}).filter(([,input])=>input===name).map(([path])=>path);return (paths.length?paths:['']).map(path=>({key:crypto.randomUUID(),name,path,contract}))}):Object.entries(task.outputs||{}).map(([name,contract])=>({key:crypto.randomUUID(),name,path:task.output_bindings?.[name]||'',contract}))



function Ports({title,rows,onChange,input,validFields,extraFields=[],open,onOpenChange}:{title:string;rows:PortRow[];onChange:(rows:PortRow[])=>void;input:boolean;validFields?:MessageSchema['field_schemas'];extraFields?:ExtraPortField[];open?:boolean;onOpenChange?:(open:boolean)=>void}){
 const {t}=useLocale()

 const update=(key:string,patch:Partial<PortRow>)=>onChange(rows.map(row=>row.key===key?{...row,...patch}:row))
 return <DisclosureCard open={open} onOpenChange={onOpenChange} title={title} count={rows.length} summary={rows.length?rows.map(row=>row.name||t("参数名")).join(' · '):input?t("使用消息中的固定值"):t("暂未声明输出")} status={rows.some(row=>!row.name.trim()||!row.path)?<span style={{color:'var(--red)'}}>{t("配置待核对")}</span>:undefined}><div className="ros-section-title"><p>{input?t("将任务输入写入消息字段"):t("将响应或结果字段提供给后续任务")}</p><button title={t("添加")+title} aria-label={t("添加")+title} onClick={()=>onChange([...rows,{key:crypto.randomUUID(),name:'',path:'',contract:{type:'string'}}])}><Icon name="plus"/></button></div>
 {!rows.length?<div className="ros-port-empty">{input?t("使用消息中的固定值"):t("暂未声明输出")}</div>:<div className="ros-ports">{rows.map((row,index)=><div className="ros-port-row" key={row.key} data-studio-field={(input?'inputs.':'outputs.')+row.name}>
 <input aria-label={t("{0} {1} 名称", {0: title, 1: index+1})} placeholder={t("参数名")} value={row.name} onChange={e=>update(row.key,{name:e.target.value})}/>
 {extraFields.some(field=>field.path===row.path)?<span className="ros-port-type" title={t('数据类型')}>{extraFields.find(field=>field.path===row.path)!.contract.type}</span>:row.contract.extensions?<span className="ros-port-type" title={t('类型由接口字段自动确定')}>{String((row.contract.extensions as any).ros_type)}</span>:<RosSelect value={row.contract.type} label={t("数据类型")} options={["json","string","boolean","number","integer"].map(value=>({value,label:value}))} onChange={type=>update(row.key,{contract:{type,...(["number","integer"].includes(type)?{unit:"unspecified"}:{})}})}/>}
 {!validFields&&!extraFields.length?<input data-studio-field={(input?'input_bindings.':'output_bindings.')+index} aria-label={t("字段路径")} value={row.path} onChange={e=>update(row.key,{path:e.target.value})}/>:<RosSelect field={(input?'input_bindings.':'output_bindings.')+index} searchable label={t("{0} {1} 字段路径",{0:title,1:index+1})} value={row.path} options={[{value:'',label:t('选择接口字段')},...(validFields?schemaPaths(validFields).map(({path,schema})=>({value:path,label:path,hint:schema.type})):[]),...extraFields.map(field=>({value:field.path,label:field.path==='$'?'$ · '+t('完整响应'):field.path,hint:field.contract.type}))]} onChange={path=>{const extra=extraFields.find(field=>field.path===path),schema=validFields&&schemaFieldAt(validFields,path);update(row.key,{path,...(extra?{contract:{...extra.contract}}:schema?{contract:fieldContract(schema)}:{})})}}/>}

 {!row.contract.choices&&['number','integer','stamped_pose','target_list'].includes(row.contract.type)&&<input className="ros-unit" aria-label={t("{0} {1} 单位", {0: title, 1: index+1})} placeholder={t("单位")} value={row.contract.unit==='unspecified'?'':row.contract.unit||''} onChange={e=>update(row.key,{contract:{...row.contract,unit:e.target.value||'unspecified'}})}/>}
 {['stamped_pose','target_list'].includes(row.contract.type)&&<div className="ros-pose-contract"><input aria-label={t("{0} {1} 坐标系", {0: title, 1: index+1})} placeholder={t("坐标系")} value={String(row.contract.frame_id||'')} onChange={e=>update(row.key,{contract:{...row.contract,frame_id:e.target.value}})}/><input aria-label={t("{0} {1} 时间域", {0: title, 1: index+1})} placeholder={t("时间域")} value={String(row.contract.clock_domain||'')} onChange={e=>update(row.key,{contract:{...row.contract,clock_domain:e.target.value}})}/><input type="number" min="0.001" step="0.1" aria-label={t("{0} {1} 有效期秒", {0: title, 1: index+1})} value={Number(row.contract.max_age_s||1)} onChange={e=>update(row.key,{contract:{...row.contract,max_age_s:Number(e.target.value)}})}/></div>}
 <DataContractEditor value={row.contract} onChange={contract=>update(row.key,{contract})}/>
 <button aria-label={t("移除{0} {1}", {0: title, 1: index+1})} title={t("移除字段")} onClick={()=>onChange(rows.filter(item=>item.key!==row.key))}><Icon name="x"/></button></div>)}</div>}</DisclosureCard>
}

export default function RosTaskLibrary({client,entry='system',owner,returnLocation,requestedTask,requestKey,contextLabel,onBound,onBack,onCancelOpen,robotId,onNavigate,requestedSection,requestedField}:Props){
 const {t}=useLocale()

 const panelId=useId()
 const [panel,setPanel]=useState<TaskPanel>('editor')
 const [width,setWidth]=useState(0)
 const [moduleSummary,setModuleSummary]=useState('')
 const compact=width>0&&width<920, narrow=width>0&&width<670
 const showList=!compact||panel==='browser'
 const showInspector=!narrow||panel==='inspector'
 const showEditor=!(compact&&panel==='browser'||narrow&&panel==='inspector')
 const [uses,setUses]=useState<Record<string,{kind:string;name:string;detail:string}[]>>({}),[resources,setResources]=useState<{name:string;label:string}[]>([]),[menu,setMenu]=useState<{item:RosTask;anchor:HTMLButtonElement}|null>(null)
 const root=useRef<HTMLDivElement>(null),generation=useRef(0),locked=useRef(false),saveRef=useRef<()=>Promise<RosTask|undefined>>(async()=>undefined),alive=useRef(true)
 const lastFocused=useRef<HTMLElement|null>(null)
 const focusPanel=useRef(false),selection=useRef(0)
 useLayoutEffect(()=>{
  const element=root.current!
  const sync=()=>setWidth(element.clientWidth)
  sync()
  const observer=new ResizeObserver(sync)
  observer.observe(element)
  return()=>observer.disconnect()
 },[])
 useLayoutEffect(()=>{
  if(!focusPanel.current)return
  const content=root.current?.querySelector<HTMLElement>(panel==='browser'?'.ros-search input':panel==='inspector'?'.ros-inspector button':'.ros-editor button')
  const previous=lastFocused.current
  const target=panel==='editor'&&previous?.isConnected&&previous.getClientRects().length?previous:content
  target?.focus({preventScroll:true})
  focusPanel.current=false
 },[panel])
 function togglePanel(next:'browser'|'inspector'){
  cancelFocus.current();focusPanel.current=true
  setPanel(panel===next?'editor':next)
 }
 const [items,setItems]=useState<RosTask[]>([]),[current,setCurrent]=useState<RosTask>(()=>fresh(t))
 const [payload,setPayload]=useState('{}'),[stopPayload,setStopPayload]=useState('{}'),[conditionValue,setConditionValue]=useState('')
 const [inputRows,setInputRows]=useState<PortRow[]>([]),[outputRows,setOutputRows]=useState<PortRow[]>([])
 const [portSections,setPortSections]=useState({inputs:false,outputs:false}),[messageOpen,setMessageOpen]=useState(false),[concurrencyOpen,setConcurrencyOpen]=useState(false),[settingsOpen,setSettingsOpen]=useState(true),[providerOpen,setProviderOpen]=useState(false)
 const [dirty,setDirty]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState<unknown>(null),[busy,setBusy]=useState(false),[query,setQuery]=useState('')
 const [schemaEpoch,setSchemaEpoch]=useState(0),[resolvedKey,setResolvedKey]=useState('')
 const [previousInterface,setPreviousInterface]=useState('')
 const bindingSchema=useRef<string|undefined>(undefined),workspaceChanged=useRef(false),endpointEdited=useRef(false)
 const [offlineEndpoints,setOfflineEndpoints]=useState<OfflineEndpoint[]>([])
 const [foundationTypes,setFoundationTypes]=useState<string[]>([])
 const [interfaceTypes,setInterfaceTypes]=useState<WorkspaceInterface[]>([]),[schemaSource,setSchemaSource]=useState('')
 const [workspaces,setWorkspaces]=useState<InterfaceWorkspace[]>([]),[defaultIds,setDefaultIds]=useState<string[]>([])
 const [interfaceIssues,setInterfaceIssues]=useState<InterfaceIssue[]>([]),[resolving,setResolving]=useState(false),[schemaLoading,setSchemaLoading]=useState(false)
 const [schemaFields,setSchemaFields]=useState<MessageSchema|null>(null)
 const [fields,setFields]=useState<Record<string,string>|null>(null),[formMode,setFormMode]=useState(true),[detail,setDetail]=useState<'message'|'ports'>('message')
 const payloadRef=useRef(payload),currentRef=useRef(current),providerWorkspace=useRef<string|undefined>(undefined);payloadRef.current=payload;currentRef.current=current
 const leavingForConfig=useRef(false),restoredDraft=useRef(false)
 const [draftReady,setDraftReady]=useState(false)
 const [pendingSeed,setPendingSeed]=useState<ReturnType<typeof readTaskSeed>>(null)
 const seededRequest=useRef<number|undefined>(undefined)
 const draftId=useRef(crypto.randomUUID())
 const [origin]=useState(()=>entry==='editor'?returnLocation:peekStudioLocation(robotId,'system'))
 const draftKey=origin?.page===entry&&origin.robotId===robotId?taskReturnKey(origin):null
 const [restoring,setRestoring]=useState<TaskViewAnchor|null>(null)
 const [loaded,setLoaded]=useState(false)
 const [issueText,setIssueText]=useState('')
 const [expanded,setExpanded]=useState<Record<string,boolean>>({})
 const disclosure=(key:string)=>({open:!!expanded[key],onOpenChange:(open:boolean)=>setExpanded(old=>({...old,[key]:open}))})
 const cancelFocus=useRef<()=>void>(()=>{})
 useEffect(()=>()=>cancelFocus.current(),[])
 const selectedWorkspaceIds=current.workspace_ids??defaultIds
 const workspaceKey=JSON.stringify([selectedWorkspaceIds,current.ros_type])
 const load=async()=>{const [result,usage,available]=await Promise.all([client.request<{tasks:RosTask[]}>('/ros/tasks'),client.request<{uses:typeof uses}>('/ros/task-uses'),client.request<{resources:typeof resources}>('/ros/resources')]);if(alive.current){setItems(result.tasks);setUses(usage.uses);setResources(available.resources);setCurrent(previous=>{const saved=result.tasks.find(item=>item.id===previous.id);return saved&&!endpointEdited.current?{...previous,interface:saved.interface}:previous})}return result.tasks}
 const loadTypes=async()=>{const result=await client.request<{workspaces:InterfaceWorkspace[];default_workspace_ids:string[]}>('/ros/interface-workspaces');if(alive.current){setWorkspaces(result.workspaces);setDefaultIds(result.default_workspace_ids)}}
 useEffect(()=>{alive.current=true;void Promise.all([load(),loadTypes()]).then(()=>{if(alive.current)setLoaded(true)}).catch(setError);const refresh=()=>{void loadTypes().catch(setError)};const refreshTasks=()=>{void load().catch(setError)};window.addEventListener('agro:ros:refresh',refreshTasks);window.addEventListener('agro:interfaces:changed',refresh);return()=>{alive.current=false;generation.current++;window.removeEventListener('agro:ros:refresh',refreshTasks);window.removeEventListener('agro:interfaces:changed',refresh)}},[client])
 useEffect(()=>{
   setFoundationTypes([]);setInterfaceTypes([]);setOfflineEndpoints([]);setInterfaceIssues([]);setResolvedKey('')
   if(!selectedWorkspaceIds.length||selectedWorkspaceIds.some(id=>!workspaces.some(item=>item.id===id))){setResolving(false);return}
   const controller=new AbortController();setResolving(true)
   void client.request<WorkspaceResolution>('/ros/interface-workspaces/resolve','POST',{workspace_ids:selectedWorkspaceIds,foundation_types:current.ros_type?[current.ros_type]:[]},controller.signal).then(result=>{if(controller.signal.aborted)return;setFoundationTypes(result.foundation_types||[]);setInterfaceTypes(result.types);setOfflineEndpoints(result.communications||[]);setResolvedKey(workspaceKey);if(workspaceChanged.current&&current.ros_type&&!result.types.some(item=>item.ros_type===current.ros_type&&item.available!==false))invalidateCommunication();workspaceChanged.current=false;setInterfaceIssues([...result.diagnostics,...result.conflicts.map(issue=>({code:'workspace_conflict',reason:t('工作区定义冲突，请调整选择'),ros_type:issue.ros_type}))])}).catch(cause=>{if(!controller.signal.aborted)setError(cause)}).finally(()=>{if(!controller.signal.aborted)setResolving(false)})
   return()=>controller.abort()
 },[client,workspaceKey,workspaces])
 function apply(item:RosTask){
  const configured=item.kind==='compute'||!!(item.ros_type&&item.interface)
  cancelFocus.current();setIssueText('');setExpanded({});setRestoring(null);draftId.current=crypto.randomUUID()
  lastFocused.current=null;setPanel('editor');setDetail('message')
  providerWorkspace.current=undefined;setSettingsOpen(!configured);setProviderOpen(false);setPortSections({inputs:false,outputs:false});setMessageOpen(configured);setConcurrencyOpen(false);generation.current++;workspaceChanged.current=false;endpointEdited.current=false;bindingSchema.current=item.schema_id;setPreviousInterface('');setSchemaEpoch(epoch=>epoch+1);setCurrent(structuredClone(item));setPayload(pretty(item.payload));setStopPayload(pretty(item.stop_payload));setConditionValue(item.condition?.value===undefined?'':typeof item.condition.value==='string'?item.condition.value:JSON.stringify(item.condition.value));setInputRows(portRows(item,'inputs'));setOutputRows(portRows(item,'outputs'));setDirty(false);setFields(null);setSchemaFields(null);setSchemaSource('');setNotice('');setError(null);setFormMode(true)}
 useLayoutEffect(()=>{
  const raw=draftKey?sessionStorage.getItem(draftKey):null
  if(raw&&origin){
   try{
    const saved=JSON.parse(raw)
    if(saved.current.id!==origin.taskId||saved.draftId!==origin.draftId)throw Error()
    apply(saved.current)
    if(saved.draftId)draftId.current=saved.draftId
    setPayload(saved.payload);setStopPayload(saved.stopPayload);setConditionValue(saved.conditionValue)
    setInputRows(saved.inputRows);setOutputRows(saved.outputRows);setDirty(saved.dirty)
    endpointEdited.current=true
    setQuery(saved.query);setPanel(saved.panel);setDetail(saved.detail);setFormMode(saved.formMode)
    setSettingsOpen(saved.settingsOpen);setProviderOpen(saved.providerOpen);setExpanded(saved.expanded)
    setMessageOpen(saved.messageOpen);setConcurrencyOpen(saved.concurrencyOpen);setPortSections(saved.portSections)
    setPreviousInterface(saved.previousInterface);restoredDraft.current=true;setRestoring(saved.anchor)
   }catch{setNotice(t('无法恢复原任务，请重新选择'))}
  }
  setDraftReady(true)
 },[draftKey])
 useEffect(()=>{
  if(!restoring||!loaded||!draftKey||!root.current)return
  const missing=current.id&&!items.some(item=>item.id===current.id)
  const sourceMissing=selectedWorkspaceIds.some(id=>!workspaces.some(item=>item.id===id))
  if(missing||sourceMissing){
   if(missing)setCurrent(item=>({...item,id:undefined}))
   setDirty(true);setPanel('editor');setSettingsOpen(true);setRestoring(null)
   revealTaskSection('interfaces',sourceMissing?'workspace_ids':'name')
   setNotice(t('原任务或工作区已不存在，已保留草稿，请重新选择'))
   return
  }
  if(resolving||schemaLoading||selectedWorkspaceIds.length&&resolvedKey!==workspaceKey)return
  return restoreTaskAnchor(root.current,restoring,()=>{
   sessionStorage.removeItem(draftKey)
   const key='atil.robot.return.'+robotId
   const raw=sessionStorage.getItem(key)
   if(raw?.startsWith('{')&&JSON.parse(raw).returnKey===origin?.returnKey)sessionStorage.removeItem(key)
   setRestoring(null)
  })
 },[loaded,restoring,items,workspaces,resolving,schemaLoading,resolvedKey,workspaceKey])
 function collectTaskSeed(){
  if(root.current?.closest('[hidden],[inert]'))return
  const seed=readTaskSeed(robotId,root.current?.closest('.studio-workspace')?'editor':'system')
  if(seed)setPendingSeed(previous=>previous?.raw===seed.raw?previous:seed)
 }
 useEffect(()=>{
  collectTaskSeed()
  const located=(event:Event)=>{const location=(event as CustomEvent<StudioLocation>).detail;if(location.page===(root.current?.closest('.studio-workspace')?'editor':'system')&&(!location.robotId||location.robotId===robotId))collectTaskSeed()}
  window.addEventListener('agro:studio:located',located)
  return()=>window.removeEventListener('agro:studio:located',located)
 },[robotId,requestKey])
 const selectedInterface=resolvedKey===workspaceKey?interfaceTypes.find(item=>item.ros_type===current.ros_type):undefined
 const executionCandidates=workspaces.filter(workspace=>selectedWorkspaceIds.includes(workspace.id)&&(!selectedInterface?.workspace_ids.length||selectedInterface.workspace_ids.includes(workspace.id)))
 const executionWorkspace=workspaces.find(workspace=>workspace.id===current.execution_workspace_id&&selectedWorkspaceIds.includes(workspace.id))||(executionCandidates.length===1?executionCandidates[0]:undefined)
 const effectiveSchemaId=current.schema_id||selectedInterface?.schema_id
 useEffect(()=>{
  setSchemaFields(null);setFields(null);setSchemaSource('')
  if(current.kind==='compute'||!current.ros_type||!effectiveSchemaId){setSchemaLoading(false);return}
  const revision=generation.current,controller=new AbortController();setSchemaLoading(true)
  void client.request<MessageSchema>(`/ros/schema?kind=${current.kind}&ros_type=${encodeURIComponent(current.ros_type)}&schema_id=${encodeURIComponent(effectiveSchemaId)}`,'GET',undefined,controller.signal).then(result=>{
    if(controller.signal.aborted||revision!==generation.current||!alive.current)return
    if(bindingSchema.current&&bindingSchema.current!==result.schema_id)invalidateCommunication();bindingSchema.current=result.schema_id
    setFields(result.field_types);setSchemaFields(result);setSchemaSource(result.source||'workspace')
    setCurrent(previous=>({...previous,schema_id:result.schema_id}))
    {
      let old:unknown;try{old=JSON.parse(payloadRef.current)}catch{return}
      if(!isRecord(old))return
      const reconciled=reconcileFields(result.field_schemas||fallbackFields(result.fields,result.field_types),old)
      const next=pretty(reconciled.value)
      if(next!==pretty(old)){setPayload(next);setDirty(true)}
      if(reconciled.changed.length)setNotice(t('原参数已保留，请处理不兼容字段 {0}',{0:reconciled.changed.join(' · ')}))
      if(current.kind==='publish_periodic')setStopPayload(previous=>{try{const value=JSON.parse(previous);return isRecord(value)?pretty(reconcileFields(result.field_schemas||fallbackFields(result.fields,result.field_types),value).value):previous}catch{return previous}})
    }
  }).catch(cause=>{if(!controller.signal.aborted)setError(cause)}).finally(()=>{if(!controller.signal.aborted)setSchemaLoading(false)})
  return()=>controller.abort()
 },[current.kind,current.ros_type,current.id,effectiveSchemaId,robotId,schemaEpoch])
 const discard=async()=>!dirty||await unsavedDialog(current.name,async()=>Boolean(await saveRef.current()),()=>apply(items.find(item=>item.id===current.id)||fresh(t)))
 const discardRef=useRef(discard);discardRef.current=discard
 useEffect(()=>{
  if(!pendingSeed)return
  let stopped=false
  void (async()=>{
   if(!await discard()){clearTaskSeed(pendingSeed.raw);if(!stopped)setPendingSeed(null);return}
   if(stopped)return
   const seed=readTaskSeed(robotId,root.current?.closest('.studio-workspace')?'editor':'system')
   if(!seed||seed.raw!==pendingSeed.raw){setPendingSeed(seed);return}
   const task=seed.task
   clearTaskSeed(seed.raw);restoredDraft.current=false;seededRequest.current=requestKey
   apply({...fresh(t),name:task.name,kind:task.kind,interface:task.interface,ros_type:task.ros_type,...(task.workspace_ids?{workspace_ids:task.workspace_ids}:{}),...(task.execution_workspace_id?{execution_workspace_id:task.execution_workspace_id}:{}),...(task.module_ids?{module_ids:task.module_ids}:{}),...(task.schema_id?{schema_id:task.schema_id}:{})})
   setDirty(true);setDetail('message');setMessageOpen(true);setPendingSeed(null)
  })().catch(cause=>{if(!stopped){setError(cause);setPendingSeed(null)}})
  return()=>{stopped=true}
 },[pendingSeed,client,robotId])
 async function choose(item:RosTask){
  const request=++selection.current
  if(item.id===current.id){if(compact)focusPanel.current=true;setPanel('editor');return}
  if(busy||!await discard()||request!==selection.current)return
  apply(item);root.current?.querySelector('.ros-editor')?.scrollTo(0,0)
  if(item.kind!=='compute'&&(!item.ros_type||!item.interface))revealTaskSection('interfaces',item.ros_type?'interface':'ros_type')
  else if(compact)revealTaskSection('message')
 }
 async function reset(){
  const request=++selection.current
  if(busy||!await discard()||request!==selection.current)return
  apply(fresh(t));setDirty(true);revealTaskSection('interfaces','name')
 }
 useEffect(()=>{if(!draftReady||restoring||requestKey===undefined||seededRequest.current===requestKey||pendingSeed||readTaskSeed(robotId,root.current?.closest('.studio-workspace')?'editor':'system'))return;if(restoredDraft.current){restoredDraft.current=false;seededRequest.current=requestKey;return}const sameTask=requestedTask&&current.id===requestedTask.replace(/^ros:/,'');if(sameTask){revealTaskSection(requestedSection,requestedField);return}let stopped=false;void (async()=>{if(!await discard()){onCancelOpen?.();return}const all=await load();if(stopped)return;const found=requestedTask?all.find(item=>item.id===requestedTask.replace(/^ros:/,'')):undefined;if(requestedTask&&!found){setError(new ApiError('response',[{path:'$.task',code:'not_found',reason:t("绑定的任务已不存在，请重新选择")}]));return}apply(found||{...fresh(t),name:contextLabel?.slice(0,80)||fresh(t).name});revealTaskSection(requestedSection,requestedField)})().catch(setError);return()=>{stopped=true}},[draftReady,requestKey,client,pendingSeed?.raw,restoring])
 useEffect(()=>{
 const visible=()=>Boolean(root.current&&!root.current.closest('[hidden],[inert]'))
 const leave=(event:Event)=>{if(leavingForConfig.current&&event.type==='agro:navigate')return;if(dirty&&(event.type==='agro:navigate'||visible()))deferNavigation(event,discard)}
 const unload=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue=''}}
 const key=(event:KeyboardEvent)=>{if(event.defaultPrevented||isComposingKey(event)||!visible()||!event.ctrlKey&&!event.metaKey||event.key.toLowerCase()!=='s')return;event.preventDefault();saveRef.current()}
 window.addEventListener('agro:navigate',leave);window.addEventListener('agro:studio:leave-task',leave);window.addEventListener('beforeunload',unload);window.addEventListener('keydown',key)
 return()=>{window.removeEventListener('agro:navigate',leave);window.removeEventListener('agro:studio:leave-task',leave);window.removeEventListener('beforeunload',unload);window.removeEventListener('keydown',key)}
 },[dirty,current.name,items])
 const update=(changes:Partial<RosTask>)=>{if('interface' in changes)endpointEdited.current=true;setCurrent(p=>({...p,...changes}));setDirty(true);setNotice('')}
 function invalidateCommunication(){endpointEdited.current=true;setCurrent(previous=>{if(previous.interface)setPreviousInterface(previous.interface);return {...previous,interface:''}});setDirty(true)}
 const taskIcon=(current.icon_mode==='workspace'?workspaces.find(item=>item.id===selectedWorkspaceIds[0])?.icon:current.icon)||'generic'
 const typeGroup=current.kind==='action'?'action':current.kind==='service'?'srv':'msg'
 const matchingTypes=interfaceTypes.filter(item=>!item.dependency&&item.ros_type.split('/')[1]===typeGroup)
 const typeOptions=[
  ...matchingTypes.filter(item=>!item.foundation).map(item=>({
   value:item.ros_type,label:item.ros_type,
   hint:(item.available===false?t('定义待补充')+' · ':'')+item.workspace_ids.map(id=>workspaces.find(workspace=>workspace.id===id)?.name).filter(Boolean).join(' · ')
  })),
  ...foundationTypes.filter(name=>name.split('/')[1]===typeGroup).map(name=>({value:name,label:name,hint:t('基础库 · 仅提供类型定义')}))
 ]
 const incomplete=current.kind!=='compute'&&(!current.ros_type||!current.interface)
 const sourceText=[
  workspaces.filter(workspace=>selectedWorkspaceIds.includes(workspace.id)).map(workspace=>workspace.name).join(' + ')||t('尚未选择接口来源'),
  current.kind==='compute'?current.operation:current.interface||t('尚未配置通信名称'),moduleSummary,
 ].filter(Boolean).join(' · ')
 const filtered=items.filter(task=>(task.name+' '+task.interface+' '+task.ros_type).toLowerCase().includes(query.toLowerCase()))
 const parsedStop=useMemo(()=>{try{const value=JSON.parse(stopPayload);return isRecord(value)?value:null}catch{return null}},[stopPayload])
 const parsedPayload=useMemo(()=>{try{const value=JSON.parse(payload);return isRecord(value)?value:null}catch{return null}},[payload])
 const messageFields=useMemo(()=>schemaFields?(schemaFields.field_schemas||fallbackFields(schemaFields.fields,schemaFields.field_types)):null,[schemaFields])
 const extraOutputFields=useMemo<ExtraPortField[]>(()=>{
  const fields:ExtraPortField[]=current.kind==='compute'?[]:[{path:'$',contract:{type:'json'}}]
  const observation=current.stop_observation
  if(current.kind!=='action'||!observation||!Object.keys(observation).length)return fields
  return [...fields,{path:'$stop_observation.after_ns',contract:{type:'integer',unit:'unspecified'}},
   ...(typeof observation.base_frame==='string'&&observation.base_frame.trim()&&typeof observation.tcp_frame==='string'&&observation.tcp_frame.trim()?[{path:'$stop_observation.pose',contract:{type:'json'}}]:[])]
 },[current.kind,current.stop_observation])
 function expose(path:string[],value:unknown,input:boolean){const field=path.join('.'),extra=!input&&extraOutputFields.find(item=>item.path===field),name=extra?field==='$'?'response':path[path.length-1]:path.join('_'),type=typeof value==='number'?'number':typeof value==='boolean'?'boolean':typeof value==='string'?'string':'json',row:PortRow={key:crypto.randomUUID(),name,path:field,contract:(()=>{if(extra)return {...extra.contract};const source=input?messageFields:schemaFields?.output_field_schemas;const schema=source&&schemaFieldAt(source,field);return schema?fieldContract(schema):{type,...(type==='number'?{unit:'unspecified'}:{})}})()};if(input)setInputRows(old=>old.some(item=>item.path===field)?old:[...old,row]);else setOutputRows(old=>old.some(item=>item.path===field)?old:[...old,row]);setPortSections(old=>({...old,[input?'inputs':'outputs']:true}));setDirty(true);setNotice(t("已添加任务{0} {1}", {0: input?t("输入"):t("输出"), 1: name}))}
 async function annotate(path:string[],note:FieldNote):Promise<boolean>{
  const owner=selectedInterface?.workspace_ids.find(id=>selectedWorkspaceIds.includes(id));if(!owner)return false
  const fields={...schemaFields?.field_notes,['input.'+path.map(part=>/^\d+$/.test(part)?'*':part).join('.')]:note}
  const result=await run(async()=>{const resolution=await client.request<WorkspaceResolution>('/ros/interface-workspaces/'+owner+'/field-notes','PUT',{ros_type:current.ros_type,fields});const updated=resolution.types.find(item=>item.ros_type===current.ros_type);if(updated?.schema_id){bindingSchema.current=updated.schema_id;setCurrent(old=>({...old,schema_id:updated.schema_id!}));setSchemaEpoch(value=>value+1);setDirty(true)}window.dispatchEvent(new Event('agro:interfaces:changed'));return true});return result===true
 }
 function revealIssue(cause:unknown){
  if(!(cause instanceof ApiError)||!root.current)return false
  const issue=cause.details[0]
  if(!issue?.path)return false
  let field=issue.path.replace(/^\$\.?/,'').replace(/\[(\d+)\]/g,'.$1')
  const [key,position]=field.split('.')
  let section:string
  switch(key){
   case 'interface':section='communication';break
   case 'name':case 'kind':case 'ros_type':case 'workspace_ids':case 'schema_id':
    if(key==='schema_id')field='ros_type'
    section='interfaces';break
   case 'execution_workspace_id':case 'module_ids':case 'startup_policy':
    section='provider';break
   case 'inputs':case 'outputs':case 'ports':case 'input_bindings':case 'output_bindings':
    section='ports';break
   case 'stop_payload':case 'payload':case 'condition':case 'operation':case 'compute_entrypoint':
    if(key==='stop_payload')setExpanded(old=>({...old,stopPayload:true}))
    section='message';break
   case 'success_condition':
    if(!position&&current.success_condition?.field)field='success_condition.field'
    setExpanded(old=>({...old,completion:true}));section='completion';break
   case 'stop_confirmation_field':case 'error_message_field':case 'stop_recovery_service':case 'stop_observation':
    setExpanded(old=>({...old,stop:true}));section='stop';break
   case 'resources':
    field='resources.'+(position||'0');setConcurrencyOpen(true);section='inspector';break
   case 'path_fields':case 'timeout_s':case 'rate_hz':case 'qos_reliability':
    setExpanded(old=>({...old,[key==='path_fields'?'paths':'timing']:true}));section='inspector';break
   default:return false
  }
  setIssueText(t(issue.reason))
  revealTaskSection(section,field)
  return true
 }
 async function run<T,>(work:()=>Promise<T>):Promise<T|undefined>{if(locked.current)return;locked.current=true;setBusy(true);setError(null);setIssueText('');setNotice('');try{return await work()}catch(cause){if(alive.current&&!revealIssue(cause))setError(cause)}finally{locked.current=false;if(alive.current)setBusy(false)}}
 const canSave=!resolving&&!schemaLoading&&(!selectedWorkspaceIds.length||resolvedKey===workspaceKey)
 async function save(bind=false){if(!canSave){setNotice(t('请先完成必填配置'));return}return await run(async()=>{
 const revision=generation.current
 const invalidField=root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
 if(invalidField)throw new ApiError('response',[{path:'$.'+(fieldPath(invalidField)||'payload'),code:'invalid_field',reason:t("请先修正标记的字段")}])
 let parsed:unknown,stop:unknown
 try{parsed=JSON.parse(payload);stop=JSON.parse(stopPayload);if(current.kind==='publish_periodic'&&messageFields&&isRecord(stop))stop=reconcileFields(messageFields,stop).value}catch{throw new ApiError('response',[{path:'$.payload',code:'invalid_json',reason:t("消息内容必须是有效的 JSON 对象")}])}
 if(!isRecord(parsed)||!isRecord(stop))throw new ApiError('response',[{path:'$.payload',code:'invalid_json',reason:t("消息内容必须是 JSON 对象")}])
 if(messageFields){
   const invalid=[...invalidMessageFields(messageFields,parsed,'payload'),...(current.kind==='publish_periodic'?invalidMessageFields(messageFields,stop,'stop_payload'):[])]
   if(invalid.length)throw new ApiError('response',invalid.map(path=>({path,code:'invalid_field',reason:t('字段值不符合接口类型或范围')})))
   const outputFields=schemaFields?.output_field_schemas||fallbackFields(schemaFields?.output_fields||schemaFields?.fields||{})
   const missing=[...inputRows.filter(row=>!schemaFieldAt(messageFields,row.path)),...outputRows.filter(row=>!extraOutputFields.some(field=>field.path===row.path)&&!schemaFieldAt(outputFields,row.path))]
   if(missing.length)throw new ApiError('response',missing.map(row=>({path:inputRows.includes(row)?'$.input_bindings.'+inputRows.indexOf(row):'$.output_bindings.'+outputRows.indexOf(row),code:'missing_field',reason:t('绑定字段不在当前接口中，请重新选择')})))
 }

 const inputs:Record<string,Contract>={},outputs:Record<string,Contract>={},input_bindings:Record<string,string>={},output_bindings:Record<string,string>={}
 for(const row of inputRows){inputs[row.name]=row.contract;input_bindings[row.path]=row.name}for(const row of outputRows){outputs[row.name]=row.contract;output_bindings[row.name]=row.path}
 if(new Set(outputRows.map(row=>row.name)).size!==outputRows.length||new Set(inputRows.map(row=>row.path)).size!==inputRows.length)throw new ApiError('response',[{path:'$.ports',code:'duplicate_binding',reason:t("输出名称或输入字段路径重复")}])
 let value:unknown=conditionValue;try{value=JSON.parse(conditionValue)}catch{}
 const missingResource=current.resources?.findIndex(item=>!item.name)??-1
 if(missingResource>=0)throw new ApiError('response',[{path:'$.resources.'+missingResource,code:'missing_resource',reason:t('选择设备或互斥对象')}])
 const editable={...current} as RosTask&{robot_system_id?:string;revision?:number};delete editable.robot_system_id;delete editable.revision
 const result=await client.request<RosTask>('/ros/tasks','POST',{...editable,execution_workspace_id:selectedWorkspaceIds.includes(current.execution_workspace_id||'')?current.execution_workspace_id:providerWorkspace.current||executionWorkspace?.id,workspace_ids:selectedWorkspaceIds,icon:taskIcon,interface:editable.interface.trim(),payload:parsed,stop_payload:current.kind==='publish_periodic'?stop:undefined,condition:current.kind==='subscribe_wait'?{...current.condition,value:conditionValue===''?undefined:value}:undefined,inputs,outputs,input_bindings,output_bindings,qos_reliability:current.qos_reliability||(current.kind==='subscribe_wait'?'best_effort':'reliable')})
 if(generation.current!==revision||!alive.current)return;endpointEdited.current=false;setCurrent(result);setDirty(false);setNotice(t("已保存"));await load();window.dispatchEvent(new Event('agro:ros:refresh'));window.dispatchEvent(new Event('agro:trees:refresh'));if(bind&&result.id)onBound?.('ros:'+result.id);return result
 })}
 saveRef.current=()=>save()
 function selectInterface(ros_type:string){if(ros_type===current.ros_type)return;invalidateCommunication();bindingSchema.current=undefined;generation.current++;setSchemaEpoch(epoch=>epoch+1);setError(null);setFields(null);setSchemaFields(null);setSchemaSource('');setFormMode(true);update({ros_type,schema_id:interfaceTypes.find(item=>item.ros_type===ros_type)?.schema_id||undefined})}
 function revealTaskSection(section?:string,field?:string){
  if(section==='provider'){setSettingsOpen(true);setProviderOpen(true)}
  else if(section==='communication'||section==='interfaces')setSettingsOpen(true)
  else if(section==='ports'){setDetail('ports');setPortSections({inputs:true,outputs:true})}
  else if(section==='message'){setDetail('message');setMessageOpen(true)}
  if(!section&&!field)return
  const element=root.current
  if(!element)return
  setPanel(section==='inspector'?'inspector':'editor')
  cancelFocus.current()
  cancelFocus.current=focusWhenVisible(element,()=>taskControl(element,section||'interfaces',field))
 }
 useEffect(()=>{if(requestedSection&&!restoring&&!draftKey)revealTaskSection(requestedSection,requestedField)},[requestedSection,requestedField])
 useEffect(()=>{
  if(!draftReady||root.current?.closest('.studio-workspace'))return
  let active=true
  const consume=()=>{const location=takeStudioLocation(robotId,'system');if(!location||location.returnKey&&draftKey&&location.returnKey===origin?.returnKey)return;if(readTaskSeed(robotId,'system')){collectTaskSeed();return}void (async()=>{
   if(location.taskId&&currentRef.current.id!==location.taskId.replace(/^ros:/,'')){
    if(!await discardRef.current()||!active)return
    const all=await load();if(!active)return
    const found=all.find(item=>item.id===location.taskId!.replace(/^ros:/,''))
    if(!found){setError(new ApiError('response',[{path:'$.task',code:'not_found',reason:t('绑定的任务已不存在，请重新选择')}]));return}
    apply(found)
   }
   if(active)revealTaskSection(location.section,location.field)
  })().catch(setError)}
  const receive=(event:Event)=>{const location=(event as CustomEvent<StudioLocation>).detail;if(location?.page==='system'&&(!location.robotId||location.robotId===robotId))consume()}
  consume();window.addEventListener('agro:studio:located',receive)
  return()=>{active=false;window.removeEventListener('agro:studio:located',receive)}
 },[draftReady,client,robotId])
 async function configureWorkspace(workspaceId?:string,section='interfaces'){
  if(!onNavigate||!robotId||!root.current||leavingForConfig.current)return
  const anchor=taskAnchor(root.current,section)
  const returnTo:StudioLocation={
   page:entry,robotId,taskId:current.id,draftId:current.id?undefined:draftId.current,returnKey:crypto.randomUUID(),
   machineId:owner?.machineId,stateId:owner?.stateId,stateLabel:owner?.stateLabel,phase:owner?.phase,
   section:section==='interfaces'?'interfaces':'provider',field:anchor.field
  }
  const key=taskReturnKey(returnTo)!
  let accepted=false
  try{
   sessionStorage.setItem(key,JSON.stringify({
    current:{...current,workspace_ids:selectedWorkspaceIds},draftId:returnTo.draftId,
    payload,stopPayload,conditionValue,inputRows,outputRows,dirty,detail,previousInterface,
    panel,query,settingsOpen,providerOpen,messageOpen,concurrencyOpen,portSections,expanded,formMode,anchor
   }))
   leavingForConfig.current=true
   accepted=await locateStudio({page:'overview',robotId,workspaceId,section,returnTo})
  }catch(cause){setError(cause)}finally{
   leavingForConfig.current=false
   if(!accepted)sessionStorage.removeItem(key)
  }
 }
 function manageWorkspaces(){const sources=selectedInterface?.workspace_ids.length?selectedInterface.workspace_ids:selectedWorkspaceIds;void configureWorkspace(sources.length===1?sources[0]:undefined,'interfaces')}
 function selectWorkspaces(ids:string[]){setResolving(ids.length>0);if(!ids.length)invalidateCommunication();workspaceChanged.current=true;generation.current++;setSchemaEpoch(epoch=>epoch+1);setError(null);setSchemaFields(null);setFields(null);update({workspace_ids:ids,schema_id:undefined,...(current.execution_workspace_id&&!ids.includes(current.execution_workspace_id)?{execution_workspace_id:undefined}:{})})}
 async function remove(item=current){setMenu(null);if(!item.id||!await confirmDialog(t('删除任务「{0}」',{0:item.name}),'删除任务',true))return;await client.request('/ros/tasks/'+item.id,'DELETE');if(item.id===current.id)apply(fresh(t));await load();setNotice(t('已删除'));window.dispatchEvent(new Event('agro:ros:refresh'));window.dispatchEvent(new Event('agro:trees:refresh'))}

 async function duplicate(item:RosTask){
   setMenu(null);if(busy||!item.id)return
   if(dirty){if(!await confirmDialog(t('保存当前修改后创建任务副本'),'保存并创建副本'))return;if(!await save())return}
   let suggested=item.name+t(' 副本'),suffix=2;while(items.some(task=>task.name===suggested))suggested=item.name+t(' 副本')+' '+suffix++;const name=await nameDialog('创建副本',suggested);if(!name)return
   await run(async()=>{const copy=await client.request<RosTask>('/ros/tasks/'+item.id+'/copy','POST',{name});apply(copy);await load();setNotice(t('副本已创建'));window.dispatchEvent(new Event('agro:ros:refresh'))})
 }
 async function addResource(){const name=await nameDialog('添加设备或互斥对象','','添加');if(!name)return;await run(async()=>{const resource=await client.request<{name:string;label:string}>('/ros/resources','POST',{name});setResources(old=>[...old.filter(item=>item.name!==resource.name),resource]);if(!current.resources?.some(item=>item.name===resource.name))update({resources:[...(current.resources||[]),{name:resource.name,access:'exclusive'}],resource_labels:{...current.resource_labels,[resource.name]:resource.label}})})}

 return <div className="ros-workbench" ref={root} data-compact={compact||undefined} data-narrow={narrow||undefined}
  onInputCapture={()=>{if(issueText)setIssueText('')}}
  onFocusCapture={event=>{if(event.target.closest('.ros-editor'))lastFocused.current=event.target}}
  onKeyDown={event=>{if(!event.defaultPrevented&&!isComposingKey(event)&&event.key==='Escape'&&!showEditor){event.preventDefault();focusPanel.current=true;setPanel('editor')}}}>
 <header className="ros-toolbar"><div className="ros-document-title"><Icon name="boxes"/><strong title={current.name}>{current.name}</strong><span className={'ros-save-state'+(dirty?' unsaved':'')}>{busy?t("处理中"):dirty?t("未保存"):current.id?t("已保存"):t("新任务")}</span></div><div className="ros-toolbar-actions">
  {compact&&<button aria-controls={panelId+'-list'} aria-expanded={panel==='browser'} onClick={()=>togglePanel('browser')}><Icon name={panel==='browser'?'arrow-left':'boxes'}/>{t(panel==='browser'?'返回任务参数':'任务列表')}</button>}
  {narrow&&<button aria-controls={panelId+'-inspector'} aria-expanded={panel==='inspector'} onClick={()=>togglePanel('inspector')}><Icon name={panel==='inspector'?'arrow-left':'settings'}/>{t(panel==='inspector'?'返回任务参数':'执行设置')}</button>}
  {onBound&&current.id&&!dirty&&<button className="primary" disabled={busy} onClick={()=>onBound('ros:'+current.id)}>{t("使用此任务")}</button>}<button className={!onBound?'primary':undefined} disabled={busy||!canSave} title={t("保存任务 ⌘S / Ctrl+S")} onClick={()=>void save()}><Icon name="save"/>{t("保存")}</button>{onBound&&(!current.id||dirty)&&<button className="primary" disabled={busy||!canSave} onClick={()=>void save(true)}>{t("用于 {0} 阶段",{0:contextLabel?.split(' / ').at(-1)})}</button>}</div></header>
 {issueText&&<div className="ros-validation" role="alert">{issueText}</div>}
 <div className="ros-workbench-body"><aside id={panelId+'-list'} hidden={!showList} className="ros-browser"><div className="ros-browser-title"><strong>{t("任务库")}</strong><span>{items.length}</span><button title={t("新建任务")} aria-label={t("新建任务")} disabled={busy} onClick={reset}><Icon name="plus"/></button></div><div className="ros-search"><Icon name="search"/><input aria-label={t("搜索任务")} placeholder={t("搜索名称或接口")} value={query} onChange={e=>setQuery(e.target.value)}/></div><motion.div className="ros-browser-items" layoutScroll>{filtered.map(item=><div className={'ros-task-row list-card'+(current.id===item.id?' selected':'')} key={item.id}>{current.id===item.id&&<motion.i aria-hidden="true" className="catalog-cursor" layoutId={panelId+'-selection'} transition={springs.quick}/>}<button className="ros-task-select" aria-current={current.id===item.id?'true':undefined} title={item.name} disabled={busy} onClick={()=>void choose(item)}><TaskIcon value={item.icon}/><span><strong>{item.name}</strong></span></button><button className="ros-task-menu" disabled={busy} aria-label={t('任务操作 {0}',{0:item.name})} aria-haspopup="menu" onClick={event=>setMenu({item,anchor:event.currentTarget})}><Icon name="more"/></button></div>)}{!filtered.length&&<div className="ros-browser-empty">{query?t("没有匹配的能力"):t("还没有任务")}<small>{query?t("尝试其他名称或接口"):t("点击上方加号开始创建")}</small></div>}</motion.div></aside>
 <main className="ros-editor" hidden={!showEditor}><div className="ros-editor-inner">
 <fieldset disabled={busy} className="ros-form-fields">
 <div data-task-section="interfaces"><DisclosureCard className="ros-sources" title={t('定义与执行来源')}
   summary={<span title={sourceText}>{sourceText}</span>} open={settingsOpen} onOpenChange={setSettingsOpen}
   status={incomplete?<span className="ros-invalid">{t("配置待核对")}</span>:undefined}>
 <div className="ros-task-name"><TaskIconPicker value={taskIcon} onChange={icon=>update({icon,icon_mode:'manual'})}/><Field label={t("任务名称")}><input data-studio-field="name" required maxLength={80} aria-invalid={!current.name.trim()} aria-label={t("任务名称")} value={current.name} onChange={e=>update({name:e.target.value})}/>{!current.name.trim()&&<small className="ros-invalid">{t("填写任务名称")}</small>}</Field></div>
 <div className="ros-icon-mode"><span>{t(current.icon_mode==='workspace'?'图标跟随首个工作区':'使用自选图标')}</span>{current.icon_mode!=='workspace'&&<button type="button" onClick={()=>update({icon_mode:'workspace'})}>{t('跟随工作区图标')}</button>}</div>
 <InterfaceWorkspacePicker label={t('接口定义来源，可多选')} manageLabel={t('管理接口来源')} workspaces={workspaces} value={selectedWorkspaceIds} onChange={selectWorkspaces} onManage={onNavigate?manageWorkspaces:undefined} disabled={busy}/>
 <div className="ros-form-grid"><Field label={t("通信方式")}><RosSelect field="kind" label={t("通信方式")} value={current.kind} options={kinds.map(kind=>({value:kind,label:t(names[kind])}))} onChange={value=>{generation.current++;const kind=value as RosTask['kind'],group=kind==='action'?'action':kind==='service'?'srv':'msg';invalidateCommunication();bindingSchema.current=undefined;update({kind,success_condition:{},execution_policy:{},...(kind==='compute'?{operation:'copy_fields'}:{}),...(kind!=='action'?{stop_confirmation_field:'',error_message_field:'',stop_observation:{}}:{}),...(!['action','service'].includes(kind)?{stop_recovery_service:''}:{}),ros_type:kind!=='compute'&&current.ros_type.split('/')[1]===group?current.ros_type:'',schema_id:undefined,qos_reliability:kind==='subscribe_wait'?'best_effort':'reliable'});setFields(null);setSchemaFields(null);setSchemaSource('');setNotice(t('原参数与字段绑定已保留，请确认新的通信配置'))}}/></Field>{current.kind!=='compute'&&<Field label={t("接口类型")}><RosSelect field="ros_type" searchable label={t("接口类型")} value={current.ros_type} options={[{value:'',label:t(resolving?'正在读取接口':'选择接口类型')},...typeOptions]} onChange={selectInterface}/></Field>}</div>
 {!!interfaceIssues.length&&<InterfaceIssues issues={interfaceIssues}/> }
 {current.schema_id&&selectedInterface?.available&&selectedInterface.schema_id!==current.schema_id&&<div className="ros-definition-update"><span>{t('工作区定义已变化，当前任务保留原定义')}</span><button type="button" onClick={()=>{generation.current++;invalidateCommunication();update({schema_id:selectedInterface.schema_id||undefined});setFormMode(true)}}>{t('更新接口定义')}</button></div>}
 {current.kind!=='compute'&&<RosCommunicationField offline={offlineEndpoints} autoSelect={!previousInterface&&!schemaLoading&&!resolving} client={client} robotId={robotId} kind={current.kind} rosType={current.ros_type} value={current.interface} onChange={interfaceName=>{update({interface:interfaceName});setPreviousInterface('')}} disabled={busy||resolving||schemaLoading}/>}
 {previousInterface&&!current.interface&&<div className="ros-binding-review"><span>{t('原通信名称需要重新确认')}</span><code>{previousInterface}</code><button type="button" disabled={!current.ros_type||!selectedInterface?.available} onClick={()=>{update({interface:previousInterface});setPreviousInterface('')}}>{t('确认继续使用此名称')}</button></div>}
 <p className="ros-field-hint">{t(selectedInterface?.foundation?'已选择基础库类型，需单独确认通信名称与提供端':schemaFields?'接口定义已加载，可离线配置参数':current.ros_type?'接口定义尚未就绪':'尚未选择接口类型')}</p>
 <TaskProvider client={client} task={{...current,workspace_ids:selectedWorkspaceIds}} workspaces={workspaces} interfaceWorkspaceIds={selectedInterface?.workspace_ids} onChange={update} disabled={busy} onResolved={(workspaceId,summary)=>{providerWorkspace.current=workspaceId;setModuleSummary(summary)}} onConfigure={onNavigate?(workspaceId,section)=>void configureWorkspace(workspaceId,section):undefined} open={providerOpen} onOpenChange={setProviderOpen}/>
 </DisclosureCard></div>
 <div className="ros-detail-tabs" role="tablist" aria-label={t("任务配置")}><button role="tab" aria-selected={detail==='message'} onClick={()=>setDetail('message')}>{detail==='message'&&<motion.span layoutId="task-detail-tab" className="workspace-selection" transition={springs.quick}/>}<b className="ros-tab-label">{t("消息配置")}</b></button><button role="tab" aria-selected={detail==='ports'} onClick={()=>setDetail('ports')}>{detail==='ports'&&<motion.span layoutId="task-detail-tab" className="workspace-selection" transition={springs.quick}/>}<b className="ros-tab-label">{t("输入与输出")}</b><span>{inputRows.length+outputRows.length||''}</span></button></div>
 <div data-task-section={detail==='message'?'message':'ports'}>{detail==='message'?<DisclosureCard open={messageOpen} onOpenChange={setMessageOpen} title={current.kind==='subscribe_wait'?t("等待条件"):current.kind==='action'?t("目标参数"):current.kind==='service'?t("请求参数"):t("消息内容")} summary={<span className="ros-schema-source">{current.kind==='compute'?t("处理操作")+' · '+(current.operation||'copy_fields'):current.ros_type||t("尚未选择接口类型")}</span>} count={messageFields?Object.keys(messageFields).length:0}
   actions={schemaFields&&current.kind!=='subscribe_wait'&&<button type="button" title={schemaSource?t('接口定义已加载'):undefined} onClick={()=>{setMessageOpen(true);setFormMode(!formMode)}}>{formMode?t('编辑 JSON'):t('返回表单')}</button>}
   status={!parsedPayload?<span style={{color:'var(--red)'}}>{t("配置待核对")}</span>:undefined}>
 {current.kind==='compute'?<><Field label={t('处理操作')}><RosSelect field="operation" value={current.operation||'copy_fields'} label={t('处理操作')} onChange={operation=>update({operation,execution_policy:{}})} options={[{value:'wait_stationary',label:t('等待关节稳定')},{value:'copy_fields',label:t('整理数据字段')},{value:'extension',label:t('工作区计算扩展')}]}/></Field><p>{t('固定参数在这里配置，需要上游数据的字段在输入与输出中绑定')}</p>{parsedPayload&&Object.keys(parsedPayload).length>0&&<SchemaMessageForm saved={current.id?items.find(item=>item.id===current.id)?.payload:undefined} fields={fallbackFields(parsedPayload)} value={parsedPayload} onChange={value=>{setPayload(pretty(value));setDirty(true)}}/>}{current.operation==='extension'&&<><Field label={t('计算入口')}><input data-studio-field="compute_entrypoint" value={current.compute_entrypoint||''} placeholder="package.module:function" onChange={e=>update({compute_entrypoint:e.target.value})}/></Field><p className="ros-field-hint">{t('函数接收 payload 与 stop 并返回 JSON 对象；可选 context 提供当前 ROS 时钟与 TF 查询，仅在所选子系统环境执行')}</p></>}<DisclosureCard title={t('参数结构')}><textarea className="ros-code" rows={8} data-studio-field="payload" aria-invalid={!parsedPayload} value={payload} onChange={e=>{setPayload(e.target.value);setDirty(true)}}/></DisclosureCard></>:!current.ros_type?<div className="ros-parameter-empty"><Icon name="boxes"/><p>{t('选择工作区和接口后，参数字段会自动显示')}</p></div>:schemaLoading?<div className="ros-parameter-empty" role="status">{t('正在读取参数字段')}</div>:!schemaFields?<div className="ros-parameter-empty"><p>{t('此接口已识别，补齐依赖后会自动加载参数')}</p>{selectedInterface?.issues&&<InterfaceIssues issues={selectedInterface.issues} expanded/>}{onNavigate&&<button onClick={manageWorkspaces}>{t('补充接口定义')}</button>}</div>:current.kind==='subscribe_wait'?<><Field label={t("触发条件")}><RosSelect field="condition" label={t("触发条件")} value={current.condition?.operator||'any'} onChange={value=>update({condition:{...current.condition,operator:value}})} options={[{value:'any',label:t("收到任意消息")},{value:'equals',label:t("字段等于")},{value:'not_equals',label:t("字段不等于")},{value:'greater',label:t("字段大于")},{value:'less',label:t("字段小于")}]}/></Field>{(current.condition?.operator||'any')!=='any'&&<div className="ros-form-grid"><Field label={t("消息字段路径")}><input data-studio-field="condition.field" aria-invalid={!!messageFields&&!!current.condition?.field&&!schemaFieldAt(messageFields,current.condition.field)} list="ros-wait-field-options" value={current.condition?.field||''} placeholder={t("data 或 pose.position.x")} onChange={e=>update({condition:{...current.condition,field:e.target.value}})}/></Field><Field label={t("期望值")}><input data-studio-field="condition.value" value={conditionValue} onChange={e=>{setConditionValue(e.target.value);setDirty(true)}} placeholder="true / 1 / ready"/></Field><datalist id="ros-wait-field-options">{schemaFields&&leafFields(schemaFields.fields).map(({path})=><option key={path.join('.')} value={path.join('.')}/>)}</datalist></div>}</>:formMode&&messageFields&&parsedPayload?<><MessageFieldIssues fields={messageFields} value={parsedPayload} onChange={value=>{setPayload(pretty(value));setDirty(true)}}/><SchemaMessageForm saved={current.id?items.find(item=>item.id===current.id)?.payload:undefined} onAnnotate={selectedInterface&&!selectedInterface.foundation?annotate:undefined} fields={messageFields} value={parsedPayload} onChange={value=>{setPayload(pretty(value));setDirty(true)}} onExpose={(path,value)=>expose(path,value,true)}/></>:<><textarea data-studio-field="payload" rows={8} aria-label={t('请求消息 JSON')} aria-invalid={!parsedPayload} spellCheck={false} className="ros-code" value={payload} onChange={event=>{setPayload(event.target.value);setDirty(true)}}/>{!parsedPayload&&<small className="ros-invalid">{t('消息必须是有效的 JSON 对象')}</small>}</>}

 {schemaFields&&['action','service','subscribe_wait'].includes(current.kind)&&<DisclosureCard {...disclosure('outputs')} title={t("选择需要输出到任务的字段")} count={leafFields(schemaFields.output_fields||schemaFields.fields).length+extraOutputFields.length} summary={t("输出 {0}",{0:outputRows.length})}>{leafFields(schemaFields.output_fields||schemaFields.fields).map(({path,value})=><div key={path.join('.')}><code>{path.join('.')}</code><button disabled={outputRows.some(row=>row.path===path.join('.'))} onClick={()=>expose(path,value,false)}>{outputRows.some(row=>row.path===path.join('.'))?t("已添加"):t("设为任务输出")}</button></div>)}{extraOutputFields.map(field=><div key={field.path}><code>{field.path}</code><button disabled={outputRows.some(row=>row.path===field.path)} onClick={()=>expose(field.path.split('.'),field.contract.type==='integer'?0:{},false)}>{outputRows.some(row=>row.path===field.path)?t("已添加"):t("设为任务输出")}</button></div>)}</DisclosureCard>}
 {current.kind==='subscribe_wait'&&messageFields&&parsedPayload&&<MessageFieldIssues fields={messageFields} value={parsedPayload} onChange={value=>{setPayload(pretty(value));setDirty(true)}}/>}
 {current.kind==='publish_periodic'&&<DisclosureCard {...disclosure('stopPayload')} title={t("停止消息")} summary={t("任务停止时发送，用于撤销持续输出")} status={!parsedStop?<span style={{color:'var(--red)'}}>{t("配置待核对")}</span>:undefined}><div data-schema-root="stop_payload"><p>{t("任务停止时发送，用于撤销持续输出")}</p>{messageFields&&formMode&&parsedStop?<><MessageFieldIssues fields={messageFields} value={parsedStop} onChange={value=>{setStopPayload(pretty(value));setDirty(true)}}/><SchemaMessageForm onAnnotate={selectedInterface&&!selectedInterface.foundation?annotate:undefined} fields={messageFields} value={parsedStop} onChange={value=>{setStopPayload(pretty(value));setDirty(true)}}/></>:<textarea data-studio-field="stop_payload" aria-invalid={!parsedStop} rows={5} aria-label={t("停止消息 JSON")} className="ros-code" value={stopPayload} onChange={e=>{setStopPayload(e.target.value);setDirty(true)}} spellCheck={false}/>}</div></DisclosureCard>}</DisclosureCard>:<><Ports open={portSections.inputs} onOpenChange={open=>setPortSections(old=>({...old,inputs:open}))} title={t("输入")} rows={inputRows} input validFields={messageFields||undefined} onChange={rows=>{setInputRows(rows);setDirty(true)}}/><Ports open={portSections.outputs} onOpenChange={open=>setPortSections(old=>({...old,outputs:open}))} title={t("输出")} rows={outputRows} input={false} extraFields={extraOutputFields} validFields={schemaFields?.output_field_schemas||messageFields||undefined} onChange={rows=>{setOutputRows(rows);setDirty(true)}}/></>}</div>
 <TaskResults disclosure={disclosure} key={current.id||'draft'} task={current} schema={schemaFields} update={update}/>
 </fieldset><ErrorFields value={error}/></div></main>
 <aside className="ros-inspector" data-task-section="inspector" id={panelId+'-inspector'} hidden={!showInspector}><fieldset disabled={busy} className="ros-form-fields"><DisclosureCard {...disclosure('timing')} title={t("执行设置")} summary={t(current.kind==='action'?"任务总时限 · 秒":"等待超时 · 秒")+' · '+current.timeout_s}><Field label={t(current.kind==='action'?"任务总时限 · 秒":"等待超时 · 秒")}><input type="number" min="0.2" max="3600" step="0.5" data-studio-field="timeout_s" value={current.timeout_s} onChange={e=>update({timeout_s:Number(e.target.value)})}/></Field>{current.kind==='publish_periodic'&&<Field label={t("发布频率 · Hz")}><input type="number" min="0.2" max="100" step="0.5" data-studio-field="rate_hz" value={current.rate_hz} onChange={e=>update({rate_hz:Number(e.target.value)})}/></Field>}{!['action','service'].includes(current.kind)&&<Field label={t("消息传输")}><select data-studio-field="qos_reliability" value={current.qos_reliability||(current.kind==='subscribe_wait'?'best_effort':'reliable')} onChange={e=>update({qos_reliability:e.target.value as 'reliable'|'best_effort'})}><option value="reliable">Reliable</option><option value="best_effort">Best Effort</option></select></Field>}
 {current.kind==='action'&&<p className="ros-field-hint">{t("总时限涵盖整个任务，超时会请求停止；子系统中的单步运动时限单独生效")}</p>}
 </DisclosureCard><DisclosureCard open={concurrencyOpen} onOpenChange={setConcurrencyOpen} title={t('并发与互斥')} count={current.resources?.length||0} summary={current.resources?.length?current.resources.map(resource=>(current.resource_labels?.[resource.name]||resource.name||t('选择对象'))+' · '+t(resource.access==='shared'?'允许共享':'独占使用')).join(' / '):t('未设置额外的并发限制')} status={current.resources?.some(resource=>!resource.name)?<span style={{color:'var(--red)'}}>{t("配置待核对")}</span>:undefined}><p className="ros-field-hint">{t('独占使用会阻止其他任务同时使用同一对象，共享使用允许并行')}</p>
 {(current.resources||[]).map((resource,index)=><div className="ros-resource-fields" key={index}><RosSelect field={'resources.'+index} label={t('设备或互斥对象')} value={resource.name} options={[{value:'',label:t('选择设备或互斥对象')},...resources.filter(item=>item.name===resource.name||!current.resources?.some(selected=>selected.name===item.name)).map(item=>({value:item.name,label:item.label})),...(!resources.some(item=>item.name===resource.name)&&resource.name?[{value:resource.name,label:current.resource_labels?.[resource.name]||resource.name}]:[])]} onChange={name=>update({resources:current.resources?.map((item,i)=>i===index?{...item,name}:item),resource_labels:{...current.resource_labels,[name]:resources.find(item=>item.name===name)?.label||name}})}/><RosSelect label={t('使用方式')} value={resource.access} options={[{value:'exclusive',label:t('独占使用')},{value:'shared',label:t('允许共享')}]} onChange={value=>update({resources:current.resources?.map((item,i)=>i===index?{...item,access:value as 'exclusive'|'shared'}:item)})}/><button aria-label={t('移除对象')} onClick={()=>update({resources:current.resources?.filter((_,i)=>i!==index)})}><Icon name="x"/></button></div>)}
 {!current.resources?.length&&<p className="ros-field-hint">{t('未设置额外的并发限制')}</p>}<div className="buttons"><button onClick={()=>update({resources:[...(current.resources||[]),{name:'',access:'exclusive'}]})}>{t('选择对象')}</button><button onClick={()=>void addResource()}>{t('新增对象')}</button></div><p className="ros-field-hint">{t('仅协调 Studio 调度的任务，外部 ROS2 程序不受此规则约束')}</p></DisclosureCard>
 {current.id&&<DisclosureCard {...disclosure('uses')} title={t('使用位置')} count={(uses[current.id]||[]).length} summary={[...new Set((uses[current.id]||[]).map(use=>use.name))].join(' · ')||t('尚未被状态或行为树使用')}>{(uses[current.id]||[]).length?(uses[current.id]||[]).map((use,index)=><div key={index}><strong>{use.name}</strong><small>{use.detail.split(' / ').map(part=>t(part)).join(' / ')}</small></div>):<p className="ros-field-hint">{t('尚未被状态或行为树使用')}</p>}</DisclosureCard>}
 <DisclosureCard {...disclosure('policy')} title={t('执行语义')} summary={t('声明重复、取消与并发能力，资源冲突仍会阻止执行')}>
  {(['readonly','repeatable','cancelable','concurrent'] as const).map((key,index)=>{const readonly=current.kind==='subscribe_wait'||current.kind==='compute'&&current.operation!=='extension';return <label className="toggle" key={key}><input type="checkbox" disabled={key==='readonly'&&['action','publish_once','publish_periodic'].includes(current.kind)} checked={current.execution_policy?.[key]??readonly} onChange={e=>update({execution_policy:{...current.execution_policy,[key]:e.target.checked}})}/>{t(['只读任务','允许重复执行','可确认取消','允许并发'][index])}</label>})}
 </DisclosureCard>
 <DisclosureCard {...disclosure('paths')} title={t('工程文件引用')} summary={t('只重定位明确声明的文件字段')}><label className="field"><span>{t('文件字段路径，每行一项')}</span><textarea data-studio-field="path_fields" rows={3} value={(current.path_fields||[]).join('\n')} placeholder="payload.config_file" onChange={e=>update({path_fields:e.target.value.split('\n').filter(Boolean)})}/></label></DisclosureCard>
 <div className="ros-execution-note"><Icon name="info"/><p>{current.kind==='action'?t("完成目标后返回结果，退出状态时取消目标并等待停止确认"):current.kind==='service'?t("服务响应代表请求完成，设备运动应使用 Action 跟踪"):current.kind==='publish_once'?t("发送完成后结束任务，不代表设备已完成执行"):current.kind==='publish_periodic'?t("停止周期发布后发送停止消息，设备端应配置心跳保护"):t("收到匹配消息后完成，消息字段可映射为任务输出")}</p></div>
 {current.id&&<button className="ros-delete" disabled={busy||!!uses[current.id]?.length} title={uses[current.id]?.length?t('任务正在使用，请先解除关联'):undefined} onClick={()=>void run(()=>remove())}><Icon name="trash"/>{t("删除任务")}</button>}</fieldset>{onBack&&<button className="ros-back" disabled={busy} onClick={onBack}><Icon name="arrow-left"/>{t("返回状态")}</button>}</aside>
 </div><footer className="ros-status" role="status"><span title={notice||current.ros_type}>{t(notice)||current.ros_type||t('选择通信方式，配置接口与消息')}</span><span>{current.id&&<>{t('引用位置 {0}',{0:uses[current.id]?.length||0})}<span className="ros-status-divider"/></>}{t("输入 {0}",{0:inputRows.length})}<span className="ros-status-divider"/>{t("输出 {0}",{0:outputRows.length})}</span></footer>
 <AnimatePresence>{menu&&<AnchoredPopover anchor={menu.anchor} role="menu" label={t('任务操作')} onClose={()=>setMenu(null)} className="ros-task-actions"><button role="menuitem" onClick={()=>void duplicate(menu.item)}><Icon name="copy"/>{t('创建副本')}</button><button role="menuitem" disabled={!!uses[menu.item.id!]?.length} onClick={()=>{const item=menu.item;setMenu(null);void run(()=>remove(item))}}><Icon name="trash"/>{t('删除任务')}</button>{!!uses[menu.item.id!]?.length&&<small>{t('任务正在使用，请先解除关联')}</small>}</AnchoredPopover>}</AnimatePresence>
 </div>
}
