import {contractReason,type DataContract} from '../data-contracts'
import {TaskIcon} from '../components/TaskIconPicker'
import StudioSelect from '../components/StudioSelect'
import DisclosureCard from '../components/DisclosureCard'
import {arrangeHsmPositions} from './hsm-layout'
import {confirmDialog, nameDialog, unsavedDialog, deferNavigation, reportError} from '../components/StudioDialogs'
import {AnimatePresence, motion} from 'motion/react'
import {springs, fade, isComposingKey, preferredScrollBehavior} from '../motion'
import ComposerPane from './ComposerPane'
import {useLocale} from '../locale'
import {useCallback,useEffect,useMemo,useRef,useState,type CSSProperties,type DragEvent,type ReactNode} from 'react'
import HsmCanvas,{automaticHsmLayout,type ConnectionIntent} from './HsmCanvas'
import type {RosTask} from './RosTaskLibrary'
import {ApiError} from '../api'
import WorkflowPreparation,{useWorkflowPreparation} from './WorkflowPreparation'
import type {Json,PageProps} from './shared'
import type {Workspace} from '../types'
import DataContractEditor from './DataContractEditor'
import DataBindingField,{BindingSummary,type BindingChoice,type BindingDataPath,type BindingPathStep} from './DataBindingField'
import type {StudioLocation} from '../studio-links'
import {activeStatus,blankMachine,canReparent,descendants,diagnoseMachine,eventBranches,fingerprint,isFallback,isIdentifier,normalizeInitials,reorderState,snapshotOf,statePath,transitionPlan,type Diagnostic,type MachineSnapshot,type MachineState,type SavedMachine,type Scalar,type Transition} from './hsm-model'
import {guardSummary} from './hsm-routing'
import {BranchPreview,ConnectionComposer,ScalarInput,guardDefault} from './HsmConnectionComposer'
import './hsm-workbench.css'

type Phase='entry'|'do'|'exit'
function mappedMessageFields(task:Json|undefined,direction:'inputs'|'outputs',port:string):string[]{
 if(direction==='inputs')return Object.entries(task?.input_bindings||{}).filter(([path,name])=>name===port&&!!path).map(([path])=>path)
 const path=task?.output_bindings?.[port]
 return typeof path==='string'&&path?[path]:[]
}
type StateDrop={target:string;placement:'before'|'inside'|'after';parent:string}
type CheckIssue=Diagnostic&{taskId?:string;path?:string;phase?:Phase}
type CheckResult={key:string;status:'checking'|'passed'|'failed';message:string;issues:CheckIssue[]}
export type OpenStateTask={kind:'ros'|'tree';reference?:string;stateId:string;stateLabel:string;phase:Phase;machineId?:string}
type Props=PageProps & {onNavigate:(page:Workspace)=>void;onOpenRos:()=>void;onOpenTask?:(request:OpenStateTask)=>void;studioLocation?:StudioLocation}
const locationKey=(robot:string,machine:string,scope?:string)=>'atil.hsm.position.'+JSON.stringify([robot,machine,scope])
const portKey=(robot:string,machine:string,state:string,phase:Phase,reference?:string)=>'atil.hsm.binding.'+JSON.stringify([robot,machine,state,phase,reference])
function readPosition(robot:string,machine:string,scope?:string):{scope?:string;selected?:string;sections?:Record<string,boolean>}{
 try{return JSON.parse(sessionStorage.getItem(locationKey(robot,machine,scope))||'{}')||{}}catch{return {}}
}
const phaseLabels={entry:'进入时',do:'状态期间',exit:'离开时'}
const newMachineId=()=>'machine_'+crypto.randomUUID().replaceAll('-','')
const statusLabels:Record<string,string>={ENTERING:'进入状态',RUNNING:'运行中',TRANSITIONING:'切换状态',STOPPING:'正在停止',STOPPED:'已停止',SUCCEEDED:'已完成',FAILED:'执行失败',UNKNOWN:'状态待确认',CANCELED:'已取消'}
const errorMessage=(error:unknown,translate:(text:string)=>string=text=>text)=>{reportError(error);return error instanceof ApiError?error.kind==='offline'?'无法连接后台，修改仍保留在当前草稿':error.kind==='unauthorized'?'后台连接已失效，请重新连接':error.details.map(detail=>translate(detail.reason)).join(' · '):error instanceof Error?error.message:'操作未完成，请重试'}
const setting=(key:string,fallback:boolean)=>{try{return localStorage.getItem(key)==='true'||localStorage.getItem(key)===null&&fallback}catch{return fallback}}
const tinyIcon=(kind:'outline'|'inspect'|'undo'|'redo'|'play'|'stop'|'plus'|'chevron'|'close'|'state'|'branch'|'check'|'focus')=><svg viewBox="0 0 20 20" aria-hidden="true">{kind==='outline'?<><rect x="3" y="3" width="14" height="14" rx="3"/><path d="M8 3 V17"/></>:kind==='inspect'?<><rect x="3" y="3" width="14" height="14" rx="3"/><path d="M12 3 V17"/></>:kind==='undo'?<><path d="M7 5 L3 9 L7 13"/><path d="M3 9 H11 Q16 9 16 14"/></>:kind==='redo'?<><path d="M13 5 L17 9 L13 13"/><path d="M17 9 H9 Q4 9 4 14"/></>:kind==='play'?<path d="M6 4 L16 10 L6 16 Z"/>:kind==='stop'?<rect x="5" y="5" width="10" height="10" rx="2"/>:kind==='plus'?<path d="M10 4 V16 M4 10 H16"/>:kind==='chevron'?<path d="M8 5 L13 10 L8 15"/>:kind==='close'?<path d="M5 5 L15 15 M15 5 L5 15"/>:kind==='branch'?<><rect x="2" y="3" width="6" height="5" rx="1.5"/><rect x="12" y="12" width="6" height="5" rx="1.5"/><path d="M5 8 V14 H12"/></>:kind==='check'?<path d="M4 10 L8 14 L16 5"/>:kind==='focus'?<><path d="M3 7 V3 H7 M13 3 H17 V7 M17 13 V17 H13 M7 17 H3 V13"/></>:<rect x="4" y="4" width="12" height="12" rx="4"/>}</svg>

function Property({label,children}:{label:string;children:ReactNode}){return <label className="wb-property"><span>{label}</span>{children}</label>}
export default function StateMachineEditor({client,onNavigate,onOpenRos,onOpenTask,studioLocation}:Props){
 const [connection,setConnection]=useState<ConnectionIntent|null>(null)
 const [historyEvent,setHistoryEvent]=useState<Json|null>(null)
 const studioSeen=useRef<StudioLocation|null>(null)
 const [phaseQuery,setPhaseQuery]=useState('')
 const [treeUses,setTreeUses]=useState<Record<string,number>|null>(null)
 const [width,setWidth]=useState(0),[preferredPane,setPreferredPane]=useState<'outline'|'inspector'>('inspector')
 const compact=width>0&&width<888,narrow=width>0&&width<640
 const {t}=useLocale()

 const [loadAttempt,setLoadAttempt]=useState(0),[checkResult,setCheckResult]=useState<CheckResult|null>(null)
 const [machines,setMachines]=useState<SavedMachine[]>([]),[definitions,setDefinitions]=useState<Json[]>([]),[rosTasks,setRosTasks]=useState<RosTask[]>([])
 const [current,setCurrent]=useState<SavedMachine|null>(null),[snapshot,setSnapshot]=useState<MachineSnapshot>(()=>blankMachine(t)),snapshotRef=useRef(snapshot)
 const [draftId,setDraftId]=useState(newMachineId),[robotKey,setRobotKey]=useState(''),[reveal,setReveal]=useState<{id:string;nonce:number}>()
 const [savedFingerprint,setSavedFingerprint]=useState(()=>fingerprint(blankMachine(t))),[loaded,setLoaded]=useState(false)
 const [selected,setSelected]=useState('workflow'),[edgeIndex,setEdgeIndex]=useState<number|null>(null),[scope,setScope]=useState('workflow')
 const [outlineOpen,setOutlineOpen]=useState(true),[inspectorOpen,showInspector]=useState(false)
 function setInspectorOpen(open:boolean){if(open)setPreferredPane('inspector');else if(narrow)setOutlineOpen(false);showInspector(open)}
 const [sectionOpen,setSectionOpen]=useState<Record<string,boolean>>({})
 const [bindingFocus,setBindingFocus]=useState<{id:string;phase:Phase;field?:string}|null>(null)
 const sectionProps=(name:string)=>({open:!!sectionOpen[selected+':'+name],onOpenChange:(open:boolean)=>setSectionOpen(previous=>({...previous,[selected+':'+name]:open}))})
 const [collapsed,setCollapsed]=useState<Set<string>>(new Set(['workflow'])),[filter,setFilter]=useState(''),[dropTarget,setDropTarget]=useState<StateDrop|null>(null)
 const draggedState=useRef('')
 const [bottom,setBottom]=useState<'runtime'|'variables'|'diagnostics'|null>(null),[session,setSession]=useState<Json|null>(null),[statusConnected,setStatusConnected]=useState(true)
 const [notice,setNotice]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState<'save'|'run'|'delete'|'copy'|'check'|null>(null),busyRef=useRef(false)
 const [variableName,setVariableName]=useState(''),[variableType,setVariableType]=useState('boolean'),[addMenu,setAddMenu]=useState(false),[phaseMenu,setPhaseMenu]=useState<Phase|null>(null)
 const [invalidFields,setInvalidFields]=useState<Record<string,boolean>>({})
 const [saveFailedAt,setSaveFailedAt]=useState(''),[historyCount,setHistoryCount]=useState({past:0,future:0})
 const history=useRef<{past:MachineSnapshot[];future:MachineSnapshot[];key:string;at:number}>({past:[],future:[],key:'',at:0})
 const editor=useRef<HTMLDivElement>(null),nameInput=useRef<HTMLInputElement>(null),alive=useRef(true),epoch=useRef(0)
 const preparation=useWorkflowPreparation(client,current?.id||draftId)
 const {document,layout,title}=snapshot,currentFingerprint=fingerprint(snapshot),dirty=currentFingerprint!==savedFingerprint
 const checkKey=(current?.id||draftId)+'|'+currentFingerprint+'|'+JSON.stringify([rosTasks,definitions])
 const state=document.states.find(s=>s.id===selected),transition=edgeIndex===null?undefined:document.transitions[edgeIndex]
 const currentRunning=activeStatus(session?.status)&&session?.machine_id===current?.id
 const children=(id:string)=>document.states.filter(s=>s.parent===id)
 const selectedSiblings=state?.parent?children(state.parent):[],selectedOrder=selectedSiblings.findIndex(item=>item.id===selected)
 const references=useMemo(()=>new Set([...rosTasks.map(task=>'ros:'+task.id),...definitions.map(item=>String(item.id))]),[rosTasks,definitions])
 const diagnostics=useMemo<Diagnostic[]>(()=>[...diagnoseMachine(snapshot,references,t),...Object.keys(invalidFields).filter(key=>invalidFields[key]&&(key.startsWith('variable:')?key.slice(9) in document.variables:key==='guard:'+edgeIndex)).map(key=>({message:key.startsWith('variable:')?t("变量 {0} 的格式需要修正", {0: key.slice(9)}):t("转换条件值的格式需要修正")}))],[snapshot,references,invalidFields,edgeIndex])
 const fieldValidity=(key:string,valid:boolean)=>setInvalidFields(previous=>Boolean(previous[key])===!valid?previous:{...previous,[key]:!valid})
 const taskLabels=useMemo(()=>Object.fromEntries([...rosTasks.map(task=>['ros:'+task.id,task.name]),...definitions.map(item=>[item.id,item.name||item.layout?.labels?.[item.document?.trees?.[item.document?.main_tree_id]?.root_id]||item.document?.main_tree_id||t("行为树")])]),[rosTasks,definitions])
 const setEditor=useCallback((next:MachineSnapshot)=>{setConnection(null);snapshotRef.current=next;setSnapshot(next)},[])
 const resetHistory=()=>{history.current={past:[],future:[],key:'',at:0};setHistoryCount({past:0,future:0});setInvalidFields({})}
 const edit=useCallback((transform:(draft:MachineSnapshot)=>void,key='')=>{
  const before=snapshotRef.current,next=structuredClone(before);transform(next)
  if(fingerprint(before)===fingerprint(next))return
  const h=history.current,now=Date.now()
  if(!key||h.key!==key||now-h.at>650){h.past=[...h.past.slice(-79),before]}
  h.future=[];h.key=key;h.at=now;setHistoryCount({past:h.past.length,future:0});setEditor(next);const changed=before.document.states.filter(state=>state.initial&&next.document.states.some(item=>item.id===state.id&&item.initial!==state.initial));setNotice(changed.length?t('初始子状态已调整：{0}',{0:changed.map(state=>{const nextParent=next.document.states.find(item=>item.id===state.id);return state.label+' → '+(next.document.states.find(item=>item.id===nextParent?.initial)?.label||t('无'))}).join(' · ')}):'');setSaveFailedAt('')
 },[setEditor,t])
 const selectState=(id:string,locate=false)=>{if(document.states.find(item=>item.id===id)?.do||inspectorOpen||locate)setInspectorOpen(true);if(locate)setCollapsed(previous=>{const next=new Set(previous);for(const parent of statePath(document,id))next.delete(parent);return next});setSelected(id);setEdgeIndex(null);setPhaseMenu(null);if(locate){const item=document.states.find(s=>s.id===id);if(item){setScope(item.parent||document.initial);setReveal(previous=>({id,nonce:(previous?.nonce||0)+1}))}}}
 const selectEdge=(index:number)=>{setEdgeIndex(index);setPhaseMenu(null);setInspectorOpen(true)}
 const openScope=(id:string)=>{
  const saved=readPosition(robotKey,current?.id||draftId,id)
  setScope(id);setSelected(saved.selected&&descendants(document,id).has(saved.selected)?saved.selected:id)
  setEdgeIndex(null);setPhaseMenu(null);setReveal(undefined)
 }
 const undo=useCallback((redo=false)=>{
  const h=history.current,source=redo?h.future:h.past;if(!source.length)return
  const next=source.pop()!;if(redo)h.past.push(snapshotRef.current);else h.future.push(snapshotRef.current)
  const previousParent=snapshotRef.current.document.states.find(item=>item.id===selected)?.parent,nextParent=next.document.states.find(item=>item.id===selected)?.parent
  if(previousParent!==nextParent)setScope(nextParent||next.document.initial)
  h.key='';setEditor(next);setEdgeIndex(null);setNotice('');setSaveFailedAt('');setHistoryCount({past:h.past.length,future:h.future.length})
 },[setEditor,selected])
 function changeState(id:string,updates:Partial<MachineState>){edit(draft=>{draft.document.states=draft.document.states.map(s=>s.id===id?{...s,...updates}:s)},'state:'+id+':'+Object.keys(updates).join(','))}
 function changeTransition(updates:Partial<Transition>){
  if(edgeIndex===null||!transition)return
  const next={...transition,...updates}
  if(isFallback(next)&&eventBranches(document,next).some(item=>item.index!==edgeIndex&&isFallback(item.edge))){
   setNotice(t('{0} 只能设置一个其他情况分支',{0:next.event}));return
  }
  edit(draft=>{draft.document.transitions[edgeIndex]=next},'edge:'+edgeIndex+':'+Object.keys(updates).join(','))
 }
 function moveBranch(index:number,direction:-1|1){
  const edge=document.transitions[index],branches=eventBranches(document,edge).filter(item=>!isFallback(item.edge)),position=branches.findIndex(item=>item.index===index),other=branches[position+direction]
  if(!other)return
  edit(draft=>{[draft.document.transitions[index],draft.document.transitions[other.index]]=[draft.document.transitions[other.index],draft.document.transitions[index]]});setEdgeIndex(other.index)
 }
 function freezePositions(draft:MachineSnapshot){draft.layout.positions={...automaticHsmLayout(draft.document.states,draft.layout.positions,draft.document.transitions).positions,...draft.layout.positions}}
 function removeSelection(stateId=selected,transitionIndex=edgeIndex){
  if(transitionIndex!==null){edit(draft=>{draft.document.transitions.splice(transitionIndex,1)});setEdgeIndex(null);return}
  const state=document.states.find(item=>item.id===stateId)
  if(!state||state.id===document.initial)return
  const doomed=descendants(document,state.id),parent=state.parent||document.initial
  edit(draft=>{freezePositions(draft);draft.document=normalizeInitials({...draft.document,states:draft.document.states.filter(s=>!doomed.has(s.id)),transitions:draft.document.transitions.filter(t=>!doomed.has(t.source)&&!doomed.has(t.target))});draft.layout.positions=Object.fromEntries(Object.entries(draft.layout.positions).filter(([id])=>!doomed.has(id)))})
  setSelected(parent);if(doomed.has(scope))setScope(parent)
 }
 function addState(parent=scope,x?:number,y?:number){
  if(document.states.find(state=>state.id===parent)?.outcome){setNotice(t('终态不能添加子状态'));return}
  if(document.states.length>=48){setNotice(t("最多可添加 48 个状态"));return}
  const id='state_'+crypto.randomUUID().slice(0,8)
  edit(draft=>{freezePositions(draft);draft.document.states.push({id,label:t("新状态"),parent});draft.document=normalizeInitials(draft.document);if(x!==undefined&&y!==undefined)draft.layout.positions[id]=[x,y];else draft.layout.positions[id]=automaticHsmLayout(draft.document.states,draft.layout.positions,draft.document.transitions).positions[id]||[36,64]})
  setSelected(id);setEdgeIndex(null);setInspectorOpen(true);setAddMenu(false);setCollapsed(previous=>{const next=new Set(previous);next.delete(parent);return next});requestAnimationFrame(()=>{nameInput.current?.focus();nameInput.current?.select()})
 }
 function confirmConnection(edge:Transition,newState?:MachineState){
  const point=connection?.point,source=newState?.id===edge.source?newState:document.states.find(item=>item.id===edge.source)
  if(!source||source.outcome||newState?.id!==edge.target&&!document.states.some(item=>item.id===edge.target))return
  if(newState&&(!point||document.states.length>=48||!document.states.some(item=>item.id===point.parent&&!item.outcome)))return
  if(document.transitions.length>=160||!isIdentifier(edge.event)||isFallback(edge)&&eventBranches(document,edge).some(item=>isFallback(item.edge)))return
  edit(draft=>{
   if(newState&&point){
    freezePositions(draft)
    draft.document.states.push(newState)
    draft.document=normalizeInitials(draft.document)
    draft.layout.positions[newState.id]=[point.x,point.y]
   }
   draft.document.transitions.push(edge)
  })
  setInspectorOpen(true);setSelected(newState?.id||edge.source)
  setEdgeIndex(newState?null:document.transitions.length)
  if(newState&&point){
   setCollapsed(previous=>{const next=new Set(previous);for(const parent of statePath(document,point.parent))next.delete(parent);return next})
   requestAnimationFrame(()=>{nameInput.current?.focus();nameInput.current?.select()})
  }
 }
 function connect(intent:ConnectionIntent){
  if(document.transitions.length>=160){setNotice(t('最多可添加 160 条转换'));return false}
  if(document.states.find(item=>item.id===intent.source)?.outcome){setNotice(t('终态不能创建出边'));return false}
  if(intent.source&&intent.target&&!document.transitions.some(item=>item.source===intent.source)){
   confirmConnection({source:intent.source,target:intent.target,event:'completed',guard:{operator:'always'}})
   return false
  }
  setConnection(intent);return true
 }
 function reparent(child:string,parent:string){
  if(!canReparent(document,child,parent)){setNotice(t("无法移动到自身或下级状态"));return}
  if(document.states.find(item=>item.id===child)?.parent===parent)return
  edit(draft=>{freezePositions(draft);draft.document=normalizeInitials({...draft.document,states:draft.document.states.map(s=>s.id===child?{...s,parent}:s)});delete draft.layout.positions[child]})
  setScope(parent);setSelected(child);setEdgeIndex(null)
 }
 function endStateDrag(){draggedState.current='';setDropTarget(null)}
 function stateDrop(event:DragEvent<HTMLDivElement>,target:string,child=draggedState.current):StateDrop|null{
  const moving=document.states.find(item=>item.id===child),item=document.states.find(item=>item.id===target)
  if(!moving||!item||child===target||child===document.initial)return null
  const bounds=event.currentTarget.getBoundingClientRect(),offset=(event.clientY-bounds.top)/bounds.height
  const placement=!item.parent?'inside':offset<.25?'before':offset>.75?'after':'inside',parent=placement==='inside'?target:item.parent
  if(!parent||!canReparent(document,child,parent)||placement==='inside'&&moving.parent===parent)return null
  return {target,placement,parent}
 }
 function overState(event:DragEvent<HTMLDivElement>,id:string){
  if(!event.dataTransfer.types.includes('application/x-hsm-state'))return
  event.preventDefault();event.stopPropagation()
  const next=stateDrop(event,id);event.dataTransfer.dropEffect=next?'move':'none'
  setDropTarget(previous=>previous?.target===next?.target&&previous?.placement===next?.placement?previous:next)
 }
 function leaveState(event:DragEvent<HTMLDivElement>,id:string){
  const related=event.relatedTarget
  if(related instanceof Node&&event.currentTarget.contains(related))return
  const bounds=event.currentTarget.getBoundingClientRect()
  if(event.clientX>=bounds.left&&event.clientX<bounds.right&&event.clientY>=bounds.top&&event.clientY<bounds.bottom)return
  setDropTarget(previous=>previous?.target===id?null:previous)
 }
 function dropState(event:DragEvent<HTMLDivElement>,id:string){
  event.preventDefault();event.stopPropagation()
  const child=event.dataTransfer.getData('application/x-hsm-state'),target=stateDrop(event,id,child)
  endStateDrag();if(!target)return
  const changedParent=document.states.find(item=>item.id===child)?.parent!==target.parent
  edit(draft=>{
   if(changedParent){freezePositions(draft);draft.document=normalizeInitials({...draft.document,states:draft.document.states.map(item=>item.id===child?{...item,parent:target.parent}:item)});delete draft.layout.positions[child]}
   if(target.placement!=='inside')draft.document.states=reorderState(draft.document.states,child,target.target,target.placement)
  })
  setCollapsed(previous=>{const next=new Set(previous);for(const parent of statePath(snapshotRef.current.document,target.parent))next.delete(parent);return next})
  setSelected(child);setEdgeIndex(null);if(changedParent)setScope(target.parent)
 }
 function moveState(id:string,direction:-1|1){
  const item=document.states.find(item=>item.id===id);if(!item?.parent)return
  const siblings=children(item.parent),index=siblings.findIndex(item=>item.id===id),other=siblings[index+direction]
  if(!other)return
  edit(draft=>{draft.document.states=reorderState(draft.document.states,id,other.id,direction===-1?'before':'after')});setSelected(id);setEdgeIndex(null)
 }
 function bindPhase(stateId:string,phase:Phase,reference:string){changeState(stateId,{[phase]:reference||undefined});setPhaseMenu(null);setPhaseQuery('')}
 function openTask(phase:Phase,kind?:'ros'|'tree',stateId=selected){
  const item=document.states.find(s=>s.id===stateId);if(!item)return
  const reference=item[phase];setSelected(stateId);setEdgeIndex(null);setPhaseMenu(null)
  if(onOpenTask){onOpenTask({kind:kind||(reference?.startsWith('ros:')?'ros':'tree'),reference:kind?undefined:reference,stateId:item.id,stateLabel:item.label,phase,machineId:current?.id||draftId})}
  else if(kind==='ros'||reference?.startsWith('ros:'))onOpenRos()
  else{setInspectorOpen(true);setPhaseMenu(phase)}
 }
 async function loadMachine(machine:SavedMachine,restore=true){
  if(dirty&&loaded&&!await unsavedDialog(title,()=>save()))return false
  if(dirty&&loaded){try{localStorage.removeItem(current?'agro.hsm.draft.'+current.id:'agro.hsm.unsaved.'+robotKey)}catch{}}
  let next=snapshotOf(machine);const base=fingerprint(next);let recovered=false
  if(restore){try{const cached=JSON.parse(localStorage.getItem('agro.hsm.draft.'+machine.id)||'null');if(cached?.base===base&&cached?.snapshot){next=cached.snapshot;recovered=true}}catch{}}
  const position=readPosition(robotKey,machine.id),root=next.document.initial
  const layer=position.scope&&next.document.states.some(s=>s.id===position.scope)?position.scope:root
  setCurrent(machine);setEditor(next);setSavedFingerprint(base);setReveal(undefined);setScope(layer)
  setSelected(position.selected&&next.document.states.some(s=>s.id===position.selected)?position.selected:next.document.states.find(s=>s.parent===layer)?.id||layer)
  setEdgeIndex(null);setError('');setSaveFailedAt('');setNotice(recovered?t("已恢复本地未保存草稿"):'');resetHistory()
  return true
 }
 async function create(){
  if(dirty&&!await unsavedDialog(title,()=>save()))return
  const name=await nameDialog(t('新建状态机'),t('未命名状态机'),'创建状态机');if(!name?.trim())return
  if(dirty){try{localStorage.removeItem(current?'agro.hsm.draft.'+current.id:'agro.hsm.unsaved.'+robotKey)}catch{}}
  setDraftId(newMachineId())
  const next={...blankMachine(t),title:name.trim()};setCurrent(null);setEditor(next);setSavedFingerprint('');setSelected(next.document.initial);setScope('workflow');setEdgeIndex(null);setError('');setNotice(t('状态机已创建，尚未保存'));setSaveFailedAt('');resetHistory()
 }
 async function refreshTreeUses(){
  // State references use the open draft below, tree references come from the task catalog
  try{
   const {uses}=await client.request<{uses:Record<string,{kind:string}[]>}>('/ros/task-uses')
   if(alive.current)setTreeUses(Object.fromEntries(Object.entries(uses).map(([id,rows])=>[id,rows.filter(row=>row.kind==='tree').length])))
  }catch{if(alive.current)setTreeUses(null)}
 }
 async function refreshCatalog(){
  void refreshTreeUses()
  const [machineData,treeData,taskData]=await Promise.all([client.request<Json>('/state-machines'),client.request<Json>('/trees/behaviors'),client.request<Json>('/ros/tasks')])
  if(!alive.current)return
  setMachines(machineData.machines||[]);setDefinitions(treeData.definitions||[]);setRosTasks(taskData.tasks||[])
 }
 async function save(manual=true){
  if(busyRef.current)return false
  if(Object.entries(invalidFields).some(([key,value])=>value&&(key.startsWith('variable:')?key.slice(9) in document.variables:key==='guard:'+edgeIndex))){if(manual){setBottom('diagnostics');setNotice(t("字段格式尚未完成，已保留本地草稿"))}return false}
  const submitted=structuredClone(snapshotRef.current),submittedFingerprint=fingerprint(submitted),generation=epoch.current
  busyRef.current=true;setBusy('save');setError('')
  try{
   const saved=await client.request<SavedMachine>('/state-machines','POST',{id:current?.id||draftId,name:submitted.title,document:submitted.document,layout:submitted.layout})
   if(!alive.current||generation!==epoch.current)return false
   setCurrent(saved);setMachines(previous=>[...previous.filter(item=>item.id!==saved.id),saved]);setSavedFingerprint(submittedFingerprint);setSaveFailedAt('');setNotice(manual?t("已保存"):'')
   try{localStorage.removeItem('agro.hsm.draft.'+saved.id);localStorage.removeItem('agro.hsm.unsaved.'+robotKey)}catch{}
   return true
  }catch(cause){if(alive.current&&generation===epoch.current){setError(errorMessage(cause,t));setSaveFailedAt(submittedFingerprint)}return false}
  finally{busyRef.current=false;if(alive.current)setBusy(null)}
 }
 async function execute(action:'start'|'stop'){
  if(busyRef.current)return
  if(action==='start'&&(!current||dirty)){setNotice(t('先保存状态机，再运行'));return}
  busyRef.current=true;setBusy('run');setError('');setBottom('runtime')
  try{
   if(action==='start'){
    if(!await confirmDialog(t('运行将准备所需子系统并向设备发送命令，请确认设备环境安全'),'准备并运行'))return
    const completed=await preparation.run({kind:'flow',reference:current!.id,confirm_safety:true},workflow=>client.request(`/state-machines/${workflow.reference}/start`,'POST',{mode:'auto',confirm_safety:workflow.confirm_safety},undefined,120000))
    if(!completed)return
   }else{
    await client.request('/state-machines/stop','POST',{})
   }
   const status=await client.request<Json>('/state-machines/status');setSession(status.session);setNotice(action==='start'?t("启动请求已提交"):t("取消请求已提交，正在等待停止确认"))
  }catch(cause){setError(errorMessage(cause,t))}finally{busyRef.current=false;setBusy(null)}
 }
 async function check(){
  if(busyRef.current)return
  const key=checkKey,generation=epoch.current
  setBottom('diagnostics');setError('');setCheckResult({key,status:'checking',message:t('正在校验离线配置'),issues:[]})
  if(diagnostics.length){setCheckResult({key,status:'failed',message:t('运行前需补充配置'),issues:[]});setNotice(t('运行前需补充配置'));return}
  if((dirty||!current)&&!await save(false)){setCheckResult({key,status:'failed',message:t('状态机未能保存，校验尚未完成'),issues:[]});return}
  if(!alive.current||generation!==epoch.current)return
  busyRef.current=true;setBusy('check')
  try{
   const result=await client.request<Json>(`/state-machines/${current?.id||draftId}/check`,'POST',{})
   if(!alive.current||generation!==epoch.current)return
   const issues:CheckIssue[]=(result.diagnostics||[]).map((item:Json)=>({message:item.message||item.reason,taskId:item.task_id,path:item.path,stateId:item.state_id,phase:item.phase}))
   setCheckResult({key,status:result.valid?'passed':'failed',message:t(result.message||'运行前需补充配置'),issues});setNotice(t(result.message||'运行前需补充配置'))
  }catch(cause){
   if(!alive.current||generation!==epoch.current)return
   const message=errorMessage(cause,t)
   const issues:CheckIssue[]=cause instanceof ApiError?cause.details.map(item=>{
    const parts=item.path?.match(/\.states\.([^.]+)(?:\.(entry|do|exit))?/),edge=item.path?.match(/\.transitions\.(\d+)/)
    return {message:t(item.reason),path:item.path,stateId:parts?.[1],edgeIndex:edge?Number(edge[1]):undefined}
   }):[]
   setError(message);setCheckResult({key,status:'failed',message,issues})
  }finally{busyRef.current=false;if(alive.current)setBusy(null)}
 }
 function revealBinding(id:string,phase:Phase,field?:string){
  setInspectorOpen(true)
  setSectionOpen(previous=>({...previous,...(phase==='do'?{}:{[id+':behaviors']:true}),[id+':bindings:'+phase]:!!field||previous[id+':bindings:'+phase]}))
  setBindingFocus({id,phase,field})
 }
 function locateIssue(issue:CheckIssue){
  if(issue.stateId)selectState(issue.stateId,true)
  if(issue.edgeIndex!==undefined)selectEdge(issue.edgeIndex)
  if(issue.stateId&&issue.phase&&issue.path?.startsWith('bindings.')){revealBinding(issue.stateId,issue.phase,issue.path);return}
  if(issue.stateId&&issue.phase){openTask(issue.phase,undefined,issue.stateId);setInspectorOpen(true);return}
  if(issue.taskId){
   const owner=document.states.find(item=>(['entry','do','exit'] as Phase[]).some(phase=>item[phase]==='ros:'+issue.taskId))
   const phase=owner&&(['entry','do','exit'] as Phase[]).find(phase=>owner[phase]==='ros:'+issue.taskId)
   if(owner&&phase){selectState(owner.id,true);openTask(phase,undefined,owner.id)}else onOpenRos()
  }
  setInspectorOpen(true)
 }

 async function fire(event:string){
  if(busyRef.current)return;busyRef.current=true;setBusy('run');setError('')
  try{await client.request('/state-machines/event','POST',{event,variables:{}});const status=await client.request<Json>('/state-machines/status');setSession(status.session);setNotice(t("已提交事件 ")+event)}catch(cause){setError(errorMessage(cause,t))}finally{busyRef.current=false;setBusy(null)}
 }
 async function deleteMachine(){
  if(!current||busyRef.current||!await confirmDialog(t('删除状态机「{0}」及其保存定义',{0:title}),'删除状态机',true))return
  busyRef.current=true;setBusy('delete');setError('')
  try{await client.request(`/state-machines/${current.id}`,'DELETE');setMachines(previous=>previous.filter(item=>item.id!==current.id));const next=blankMachine(t);setCurrent(null);setEditor(next);setSavedFingerprint('');setSelected(next.document.initial);setScope('workflow');setEdgeIndex(null);setNotice(t("定义已删除"));setDraftId(newMachineId());resetHistory()}catch(cause){setError(errorMessage(cause,t))}finally{busyRef.current=false;setBusy(null)}
 }
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 useEffect(()=>{
  const observer=new ResizeObserver(([entry])=>{if(entry.contentRect.width)setWidth(entry.contentRect.width)})
  observer.observe(editor.current!)
  return()=>observer.disconnect()
 },[])
 useEffect(()=>{if(loaded)void refreshTreeUses()},[loaded,client])
 useEffect(()=>{setCollapsed(new Set(document.states.filter(state=>state.parent&&!statePath(document,selected).includes(state.id)&&document.states.some(child=>child.parent===state.id)).map(state=>state.id)));setSectionOpen(loaded?readPosition(robotKey,current?.id||draftId).sections||{}:{})},[current?.id,draftId,loaded])
 useEffect(()=>{
  let valid=true;const generation=++epoch.current;setLoaded(false)
  Promise.all([client.request<Json>('/state-machines'),client.request<Json>('/trees/behaviors'),client.request<Json>('/ros/tasks'),client.request<Json>('/robot-systems')]).then(([machineData,treeData,taskData,robots])=>{
   if(!valid||generation!==epoch.current)return
   setMachines(machineData.machines||[]);setDefinitions(treeData.definitions||[]);setRosTasks(taskData.tasks||[])
   const owner=String(robots.selected_id||'');setRobotKey(owner)
   let location:{machineId?:string;selected?:string;scope?:string;inspector?:boolean;outline?:boolean}|null=null
   try{location=JSON.parse(sessionStorage.getItem('atil.hsm.location.'+owner)||'null')}catch{}
   let unsaved:{id:string;snapshot:MachineSnapshot}|null=null
   try{const cached=JSON.parse(localStorage.getItem('agro.hsm.unsaved.'+owner)||'null');if(cached?.id&&cached?.snapshot?.document?.states?.length&&!machineData.machines?.some((item:SavedMachine)=>item.id===cached.id))unsaved=cached}catch{}
   const available=machineData.machines as SavedMachine[]
   const latest=available?.find(item=>item.id===location?.machineId)||available?.at(-1)
   if(unsaved){setCurrent(null);setDraftId(unsaved.id);setEditor(unsaved.snapshot);setSavedFingerprint('');setSelected(unsaved.snapshot.document.initial);setScope(unsaved.snapshot.document.initial);setNotice(t('已恢复 {0} 的未保存修改',{0:unsaved.snapshot.title}))}
   else if(latest){let next=snapshotOf(latest);const base=fingerprint(next);try{const cached=JSON.parse(localStorage.getItem('agro.hsm.draft.'+latest.id)||'null');if(cached?.base===base&&cached?.snapshot){next=cached.snapshot;setNotice(t('已恢复 {0} 的未保存修改',{0:next.title}))}}catch{}setCurrent(latest);setEditor(next);setSavedFingerprint(base);setSelected(next.document.states.find(s=>s.parent)?.id||next.document.initial);setScope(next.document.initial)}
   else{const next=blankMachine(t);setCurrent(null);setEditor(next);setSavedFingerprint('');setSelected(next.document.initial);setScope(next.document.initial)}
   const recovered=snapshotRef.current.document,recoveredId=unsaved?.id||latest?.id
   if(recovered&&location&&location.machineId===recoveredId){
    if(recovered.states.some(item=>item.id===location?.selected))setSelected(location.selected!)
    if(recovered.states.some(item=>item.id===location?.scope))setScope(location.scope!)
    if(typeof location.inspector==='boolean')setInspectorOpen(location.inspector)
    if(typeof location.outline==='boolean')setOutlineOpen(location.outline)
   }
   resetHistory();setLoaded(true);setError('')
  }).catch(cause=>{if(valid)setError(errorMessage(cause,t))})
  return()=>{valid=false}
 },[client,loadAttempt,setEditor])
 useEffect(()=>{
  if(!loaded||!studioLocation||studioLocation.taskId||studioLocation.draftId||studioLocation.treeId||studioSeen.current===studioLocation||(!studioLocation.machineId&&!studioLocation.stateId))return
  const target=studioLocation.machineId?machines.find(item=>item.id===studioLocation.machineId):current
  if(studioLocation.machineId&&!target&&studioLocation.machineId!==draftId)return
  studioSeen.current=studioLocation
  void (async()=>{
   if(target&&target.id!==current?.id&&!await loadMachine(target))return
   const spec=snapshotRef.current.document,id=studioLocation.stateId||spec.initial,item=spec.states.find(candidate=>candidate.id===id)
   if(!item)return
   const sameState=selected===id&&(!target||current?.id===target.id)
   setSelected(id);setEdgeIndex(null);setInspectorOpen(true);setHistoryEvent(null)
   if(!sameState){setScope(item.parent||spec.initial);setReveal(previous=>({id,nonce:(previous?.nonce||0)+1}))}
   setCollapsed(previous=>{const next=new Set(previous);for(const identity of statePath(spec,id))next.delete(identity);return next})
   if(studioLocation.section==='diagnostics')setBottom('diagnostics')
   const phase=studioLocation.phase||studioLocation.field?.match(/(?:^|\.)(entry|do|exit)(?:\.|$)/)?.[1] as Phase|undefined
   let field=studioLocation.field
   if(!field&&phase&&sectionOpen[id+':bindings:'+phase]){
    try{field=sessionStorage.getItem(portKey(robotKey,current?.id||draftId,id,phase,item[phase]))||undefined}catch{}
   }
   if(phase||field)revealBinding(id,phase||'do',field)
  })().catch(cause=>setError(errorMessage(cause,t)))
 },[loaded,studioLocation,machines,current?.id])
 useEffect(()=>{
  let valid=true,timer=0
  const refresh=async()=>{try{const result=await client.request<Json>('/state-machines/status');if(valid){setSession(result.session);setStatusConnected(true)}}catch{if(valid)setStatusConnected(false)}finally{if(valid)timer=window.setTimeout(refresh,1200)}}
  void refresh();return()=>{valid=false;clearTimeout(timer)}
 },[client])
 useEffect(()=>{
  const refresh=()=>{void refreshCatalog().catch(cause=>setError(errorMessage(cause,t)))}
  const bind=(event:Event)=>{const detail=(event as CustomEvent<{stateId:string;phase:Phase;reference:string;machineId?:string}>).detail;if(!detail||!['entry','do','exit'].includes(detail.phase)||!snapshotRef.current.document.states.some(s=>s.id===detail.stateId)||detail.machineId&&detail.machineId!==(current?.id||draftId))return;edit(draft=>{draft.document.states=draft.document.states.map(s=>s.id===detail.stateId?{...s,[detail.phase]:detail.reference}:s)});setSelected(detail.stateId);setEdgeIndex(null);setNotice(t("已关联状态行为"));refresh()}
  window.addEventListener('agro:hsm:refresh',refresh);window.addEventListener('agro:ros:refresh',refresh);window.addEventListener('agro:studio:bind',bind)
  return()=>{window.removeEventListener('agro:hsm:refresh',refresh);window.removeEventListener('agro:ros:refresh',refresh);window.removeEventListener('agro:studio:bind',bind)}
 },[client,current?.id,draftId,edit])
 useEffect(()=>{
  if(!loaded||!robotKey)return
  const key=current?'agro.hsm.draft.'+current.id:'agro.hsm.unsaved.'+robotKey
  try{if(dirty)localStorage.setItem(key,JSON.stringify({id:current?.id||draftId,base:savedFingerprint,snapshot}));else localStorage.removeItem(key)}catch{}
 },[current?.id,draftId,robotKey,currentFingerprint,savedFingerprint,dirty,loaded])
 useEffect(()=>{
  if(!loaded||!robotKey)return
  const machineId=current?.id||draftId
  try{
   sessionStorage.setItem('atil.hsm.location.'+robotKey,JSON.stringify({machineId,selected,scope,inspector:inspectorOpen,outline:outlineOpen}))
   sessionStorage.setItem(locationKey(robotKey,machineId),JSON.stringify({selected,scope,sections:sectionOpen}))
   sessionStorage.setItem(locationKey(robotKey,machineId,scope),JSON.stringify({selected}))
  }catch{}
 },[loaded,robotKey,current?.id,draftId,selected,scope,inspectorOpen,outlineOpen,sectionOpen])
 useEffect(()=>{
  if(!loaded||!current||!dirty||Object.entries(invalidFields).some(([key,value])=>value&&(key.startsWith('variable:')?key.slice(9) in document.variables:key==='guard:'+edgeIndex))||saveFailedAt===currentFingerprint||busy)return
  const timer=window.setTimeout(()=>{void save(false)},1100);return()=>clearTimeout(timer)
 },[loaded,current?.id,currentFingerprint,dirty,currentRunning,diagnostics.length,saveFailedAt,busy])
 useEffect(()=>{const beforeUnload=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue=''}};const navigate=(event:Event)=>{if(dirty)deferNavigation(event,()=>unsavedDialog(title,()=>save(),()=>{const restored=current?snapshotOf(current):blankMachine(t);setEditor(restored);setSavedFingerprint(fingerprint(restored));try{localStorage.removeItem(current?'agro.hsm.draft.'+current.id:'agro.hsm.unsaved.'+robotKey)}catch{}}))};window.addEventListener('beforeunload',beforeUnload);window.addEventListener('agro:navigate',navigate);return()=>{window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('agro:navigate',navigate)}},[dirty,currentFingerprint,title])
 useEffect(()=>{
  if(!document.states.some(s=>s.id===selected)){setSelected(document.initial);setEdgeIndex(null)}
  if(!document.states.some(s=>s.id===scope))setScope(document.initial)
  if(edgeIndex!==null&&!document.transitions[edgeIndex])setEdgeIndex(null)
 },[document,scope,selected,edgeIndex])
 useEffect(()=>{
  const keydown=(event:KeyboardEvent)=>{
   if(!editor.current||!editor.current.getClientRects().length||editor.current.closest('[hidden],[inert],[aria-hidden=true]')||isComposingKey(event))return
   if(event.defaultPrevented)return
   if(connection){if(event.key==='Escape')setConnection(null);return}
   const target=event.target as HTMLElement,input=target.closest('input,textarea,select,[contenteditable="true"]')
   if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();void save();return}
   if(input)return
   if(event.key==='Escape'&&narrow&&!phaseMenu&&!addMenu&&(hasOutline||hasInspector)){
    setInspectorOpen(false);setOutlineOpen(false);editor.current.querySelector<HTMLElement>('.wb-canvas-surface')?.focus();return
   }
   if(event.altKey&&!event.ctrlKey&&!event.metaKey&&edgeIndex===null&&(event.key==='ArrowUp'||event.key==='ArrowDown')&&editor.current.contains(target)){event.preventDefault();moveState(selected,event.key==='ArrowUp'?-1:1);return}
   if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){event.preventDefault();undo(event.shiftKey);return}
   if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='y'){event.preventDefault();undo(true);return}
   if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();removeSelection()}
   if(event.key==='Escape'){setAddMenu(false);setPhaseMenu(null);setEdgeIndex(null);endStateDrag()}
   if(event.key==='F2'){setInspectorOpen(true);requestAnimationFrame(()=>{nameInput.current?.focus();nameInput.current?.select()})}
  };window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown)
 })
 useEffect(()=>{
  if(!machines.length)return
  const raw=sessionStorage.getItem('atil.flow.reveal');if(!raw)return
  void (async()=>{try{const target=JSON.parse(raw),machine=machines.find(item=>item.id===target.machineId);if(!machine)return;sessionStorage.removeItem('atil.flow.reveal');if(!await loadMachine(machine))return;const state=machine.document.states.find(item=>item.id===target.stateId);if(state){setSelected(state.id);setScope(state.parent||machine.document.initial);setReveal(previous=>({id:state.id,nonce:(previous?.nonce||0)+1}))}setInspectorOpen(true)}catch{sessionStorage.removeItem('atil.flow.reveal')}})()
 },[machines.length])
 const ancestors:MachineState[]=[];let cursor=document.states.find(s=>s.id===scope);while(cursor&&ancestors.length<49){ancestors.unshift(cursor);cursor=document.states.find(s=>s.id===cursor?.parent)}
 const selectedPath=statePath(document,selected)
 const stateTransitions=document.transitions.map((edge,index)=>({edge,index})).filter(({edge})=>selectedPath.includes(edge.source)).sort((left,right)=>selectedPath.indexOf(right.edge.source)-selectedPath.indexOf(left.edge.source))
 const preview=transition?transitionPlan(document,transition,historyEvent?(historyEvent.retained&&historyEvent.entered?[...historyEvent.retained,...historyEvent.entered]:statePath(document,historyEvent.target)):session?.machine_id===current?.id?session?.path:undefined):null
 const branches=transition?eventBranches(document,transition):[]
 const branchOrder=transition&&<DisclosureCard key={edgeIndex+':branches'} className="wb-branches" title={t('事件分支')} defaultOpen={branches.length>1} summary={transition.event} count={branches.length} actions={<button className="wb-icon-button" aria-label={t('添加条件分支')} disabled={document.transitions.length>=160} onClick={event=>connect({source:transition.source,target:'',event:transition.event,anchor:event.currentTarget})}>{tinyIcon('plus')}</button>}>
  <p className="wb-subtle-text">{t('按顺序检查条件，其他情况最后处理；全部不满足时交给父状态')}</p>
  {branches.map(({edge,index},position)=><div className={'wb-branch-item'+(edgeIndex===index?' is-current':'')} key={index}><button onClick={()=>setEdgeIndex(index)}><span>{isFallback(edge)?t('其他情况'):guardSummary(edge)}</span><small>{document.states.find(item=>item.id===edge.target)?.label}</small></button>{!isFallback(edge)&&<div><button aria-label={t('提高分支优先级')} disabled={position===0} onClick={()=>moveBranch(index,-1)}>↑</button><button aria-label={t('降低分支优先级')} disabled={!branches[position+1]||isFallback(branches[position+1].edge)} onClick={()=>moveBranch(index,1)}>↓</button></div>}</div>)}
  <BranchPreview key={transition.source+transition.event} document={document} edge={transition}/>
 </DisclosureCard>
 const stateNames=(identities:string[])=>identities.map(identity=>document.states.find(item=>item.id===identity)?.label||identity).join(' → ')||t('无')
 function sharedTask(phase:Phase,reference:string){
  const counts=[...machines.filter(machine=>machine.id!==current?.id).map(machine=>machine.document),document].map(spec=>
   spec.states.reduce((count,item)=>count+(['entry','do','exit'] as const).filter(key=>item[key]===reference).length,0)
  )
  const flows=counts.filter(Boolean).length,refs=counts.reduce((a,b)=>a+b,0),trees=reference.startsWith('ros:')?treeUses?.[reference.slice(4)]||0:0
  return <div className="wb-shared-behavior">
   <button className="wb-open-shared" onClick={()=>openTask(phase)}>{t('编辑共享任务')}{tinyIcon('chevron')}</button>
   <span>{t('{0} 个流程 · {1} 处状态引用',{0:flows,1:refs})}{trees>0&&' · '+t('{0} 处行为树引用',{0:trees})}</span>
   {reference.startsWith('ros:')&&!treeUses&&<span>{t('行为树引用数待确认')}</span>}
   {refs+trees>1&&<button disabled={!!busy} onClick={()=>void copyPhase(phase)}>{t('复制为独立行为')}</button>}
  </div>
 }
 async function copyPhase(phase:Phase){
  const reference=state?.[phase]
  if(!reference||busyRef.current)return
  const owner=selected
  busyRef.current=true;setBusy('copy');setError('')
  try{
   const endpoint=reference.startsWith('ros:')?`/ros/tasks/${reference.slice(4)}/copy`:`/trees/behaviors/${reference}/copy`
   const copied=await client.request<Json>(endpoint,'POST',{name:(state!.label+' / '+t(phaseLabels[phase])).slice(0,80)})
   if(!alive.current)return
   await refreshCatalog()
   bindPhase(owner,phase,(reference.startsWith('ros:')?'ros:':'')+copied.id)
   setNotice(t('已创建独立副本，点击行为即可编辑'))
  }catch(cause){if(alive.current)setError(errorMessage(cause,t))}
  finally{busyRef.current=false;if(alive.current)setBusy(null)}
 }
 const runtime=session?.machine_id===current?.id?session:null
 useEffect(()=>setHistoryEvent(null),[current?.id,runtime?.id])
 const viewedPath=historyEvent?(historyEvent.retained&&historyEvent.entered?[...historyEvent.retained,...historyEvent.entered]:statePath(document,historyEvent.target||historyEvent.active)):runtime?.path||[]
 const historyPlan=historyEvent?.exited?{exited:historyEvent.exited,retained:historyEvent.retained,entered:historyEvent.entered}:null
 const lineage=(id:string,level=0):ReactNode=>{
  const item=document.states.find(s=>s.id===id);if(!item||level>48)return null
  const sub=children(id),matches=!filter||[...descendants(document,id)].some(key=>document.states.find(s=>s.id===key)?.label.toLowerCase().includes(filter.toLowerCase())),closed=collapsed.has(id)&&!filter
  if(!matches)return null
  const drop=dropTarget?.target===id?dropTarget:null
  return <div key={id} className="wb-outline-group"><div className={'wb-outline-row'+(selected===id&&edgeIndex===null?' is-current':'')+(drop?' is-drop-'+drop.placement:'')} style={{paddingLeft:8+level*14,'--wb-outline-indent':`${8+level*14}px`} as CSSProperties} onDragOver={event=>overState(event,id)} onDragEnter={event=>overState(event,id)} onDragLeave={event=>leaveState(event,id)} onDrop={event=>dropState(event,id)}>
   <button className={'wb-disclosure'+(closed?' is-closed':'')} aria-label={(closed?t("展开 "):t("折叠 "))+item.label} disabled={!sub.length} onClick={()=>setCollapsed(previous=>{const next=new Set(previous);next.has(id)?next.delete(id):next.add(id);return next})}>{tinyIcon('chevron')}</button>
   <button className="wb-outline-select" draggable={id!==document.initial} onDragStart={event=>{draggedState.current=id;setDropTarget(null);event.dataTransfer.setData('application/x-hsm-state',id);event.dataTransfer.effectAllowed='move'}} onDragEnd={endStateDrag} onClick={()=>selectState(id,true)} onDoubleClick={()=>openScope(id)} title={item.label}>{tinyIcon(sub.length?'branch':'state')}<span>{item.label}</span>{viewedPath.includes(id)&&<i className={'wb-live-dot'+(currentRunning&&!historyEvent?'':' is-idle')}/>}{drop?.placement==='inside'?<span className="wb-drop-label">{t('设为子状态')}</span>:document.states.find(s=>s.id===item.parent)?.initial===id&&<span className="wb-initial-badge" title={t("初始子状态")}>{t("初始子状态")}</span>}</button>
  </div><AnimatePresence initial={false}>{!closed&&<motion.div initial={{height:0,opacity:0}} animate={{height:'auto',opacity:1}} exit={{height:0,opacity:0}} transition={{...springs.spatial,opacity:fade}} style={{overflow:'hidden'}}>{sub.map(child=>lineage(child.id,level+1))}</motion.div>}</AnimatePresence></div>
 }
 const behaviorPorts=(reference:string|undefined)=>{
  const ros=reference?.startsWith('ros:'),task=(ros?rosTasks.find(item=>'ros:'+item.id===reference):definitions.find(item=>item.id===reference)) as Json|undefined
  const tree=task?.document?.trees?.[task?.document?.main_tree_id]
  return {inputs:(ros?task?.inputs:task?.manifest?.parameters||task?.document?.inputs)||{},outputs:(ros?task?.outputs:Object.fromEntries(Object.entries(tree?.ports||{}).filter(([,port])=>(port as Json).direction==='OUTPUT').map(([name,port])=>[name,(port as Json).type])))||{}}
 }
 const phaseBindings=(phase:Phase)=>{
  if(!state?.[phase])return null
  const ports=behaviorPorts(state[phase]),phases:Phase[]=['entry','do','exit']
  const ancestors=statePath(document,selected),predecessors=new Set(ancestors)
  let changed=true
  while(changed){changed=false;for(const edge of document.transitions)if(predecessors.has(edge.target)&&!predecessors.has(edge.source)){predecessors.add(edge.source);changed=true}}
  const sources=document.states.flatMap(source=>phases.flatMap(sourcePhase=>source.id===selected&&sourcePhase===phase?[]:Object.entries(behaviorPorts(source[sourcePhase]).outputs).map(([port,contract])=>({
   state:source.id,phase:sourcePhase,port,contract:contract as DataContract,
   label:source.label+' · '+t(phaseLabels[sourcePhase])+' · '+port,
   variable:source.bindings?.[sourcePhase]?.outputs?.[port]||(port in document.variables?port:undefined),
   previous:source.id===selected?phases.indexOf(sourcePhase)<phases.indexOf(phase):ancestors.includes(source.id)?sourcePhase==='entry':predecessors.has(source.id)
  }))))
  const connect=async(direction:'inputs'|'outputs',port:string,value:string)=>{
   const producer=value.startsWith('@source:')?sources[Number(value.slice(8))]:undefined
   if(producer){
    const before=snapshotRef.current
    const confirmed=await confirmDialog(t('同时关联「{0}」的输出并声明流程变量',{0:producer.label}),'关联来源输出')
    if(!confirmed||before!==snapshotRef.current)return
   }
   edit(draft=>{
   const item=draft.document.states.find(item=>item.id===selected)!;item.bindings??={};item.bindings[phase]??={};const mapping=item.bindings[phase]![direction]??={}
   if(!value){delete mapping[port];return}
   const source=producer
   if(source||value==='@new'){
    const base=((source?.port||port).replace(/[^a-z0-9_]/g,'_').replace(/^[^a-z]+/,'')||'data').slice(0,48)
    let variable=source?.variable
    if(!variable||!(variable in draft.document.variables)){variable=base;let n=2;while(variable in draft.document.variables)variable=base+'_'+n++;draft.document.variables[variable]=null}
    draft.document.variable_contracts??={}
    if(!draft.document.variable_contracts[variable])draft.document.variable_contracts[variable]=structuredClone(source?.contract||ports[direction][port])
    if(source){const producer=draft.document.states.find(item=>item.id===source.state)!;producer.bindings??={};producer.bindings[source.phase]??={};producer.bindings[source.phase]!.outputs??={};producer.bindings[source.phase]!.outputs![source.port]=variable}
    mapping[port]=variable
   }else mapping[port]=value
   })
  }
  type StatePort={state:string;phase:Phase;port:string;variable?:string}
  const declaredOutputs:StatePort[]=[...sources,...Object.keys(ports.outputs).map(port=>({state:selected,phase,port,variable:state.bindings?.[phase]?.outputs?.[port]||(port in document.variables?port:undefined)}))]
  const declaredInputs:StatePort[]=Object.keys(ports.outputs).length?document.states.flatMap(owner=>phases.flatMap(ownerPhase=>Object.keys(behaviorPorts(owner[ownerPhase]).inputs).map(port=>({state:owner.id,phase:ownerPhase,port,variable:owner.bindings?.[ownerPhase]?.inputs?.[port]||(port in document.variables?port:undefined)})))):[]
  const referenceAt=(owner:StatePort)=>document.states.find(item=>item.id===owner.state)?.[owner.phase]
  const ownerLabel=(owner:StatePort)=>(document.states.find(item=>item.id===owner.state)?.label||owner.state)+' · '+t(phaseLabels[owner.phase])
  const endpointStep=(reference:string|undefined,direction:'inputs'|'outputs',port:string):BindingPathStep=>{
   if(reference&&!reference.startsWith('ros:')){
    const behavior=definitions.find(item=>item.id===reference)
    return {label:direction==='inputs'?'行为树输入边界':'行为树输出边界',values:behavior?[behavior.document.main_tree_id+' / '+port]:[],pending:!behavior}
   }
   const task=rosTasks.find(item=>'ros:'+item.id===reference),fields=mappedMessageFields(task,direction,port)
   return {label:task?.kind==='compute'?(direction==='inputs'?'计算参数字段':'计算结果字段'):(direction==='inputs'?'目标消息字段':'来源消息字段'),values:fields,pending:!fields.length}
  }
  const behaviorStep=(reference:string|undefined,port:string,label:string):BindingPathStep=>({label,values:reference?[(taskLabels[reference]||reference)+' / '+port]:[],pending:!reference})
  const dataPaths=(direction:'inputs'|'outputs',port:string,variable:string):BindingDataPath[]=>{
   const variableStep:BindingPathStep={label:'流程变量',values:variable?[variable]:[],pending:!variable||!(variable in document.variables)}
   if(direction==='inputs'){
    const targetSteps=[variableStep,behaviorStep(state[phase],port,'当前任务输入'),endpointStep(state[phase],'inputs',port)]
    const routes:BindingDataPath[]=variable?declaredOutputs.filter(owner=>owner.variable===variable).map(owner=>({label:ownerLabel(owner),steps:[endpointStep(referenceAt(owner),'outputs',owner.port),behaviorStep(referenceAt(owner),owner.port,'来源任务输出'),...targetSteps]})):[]
    if(variable&&variable in document.variables&&document.variables[variable]!==null){
     const initial=JSON.stringify(document.variables[variable])
     routes.unshift({label:t('流程初始值'),steps:[{label:'流程初始值',values:[initial.length>160?initial.slice(0,160)+'…':initial]},...targetSteps]})
    }
    if(!variable&&state[phase]&&!state[phase]!.startsWith('ros:')){
     const behavior=definitions.find(item=>item.id===state[phase]),parameters=behavior?.parameters||{},descriptor=ports.inputs[port]
     const initial=Object.prototype.hasOwnProperty.call(parameters,port)?parameters[port]:descriptor?.default
     if(initial!==undefined)return [{label:t('任务默认值'),steps:[{label:'任务默认值',values:[JSON.stringify(initial)]},behaviorStep(state[phase],port,'当前任务输入'),endpointStep(state[phase],'inputs',port)]}]
    }
    return routes.length?routes:[{label:t('来源待映射'),steps:[{label:'来源消息字段',pending:true},{label:'来源任务输出',pending:true},...targetSteps]}]
   }
   const sourceSteps=[endpointStep(state[phase],'outputs',port),behaviorStep(state[phase],port,'来源任务输出'),variableStep]
   if(!variable)return [{label:t('不写入变量'),steps:[...sourceSteps.slice(0,2),{label:'流程变量',values:[t('不写入变量')]}]}]
   const destinations=variable?declaredInputs.filter(owner=>owner.variable===variable):[]
   return destinations.length?destinations.map(owner=>({label:ownerLabel(owner),steps:[...sourceSteps,behaviorStep(referenceAt(owner),owner.port,'后续任务输入'),endpointStep(referenceAt(owner),'inputs',owner.port)]})):[{label:t('后续输入待映射'),steps:[...sourceSteps,{label:'后续任务输入',pending:true},{label:'目标消息字段',pending:true}]}]
  }
  const directions=['inputs','outputs'] as const
  const removed=directions.flatMap(direction=>Object.keys(state.bindings?.[phase]?.[direction]||{}).filter(port=>!Object.hasOwn(ports[direction],port)).map(port=>({direction,port})))
  if(!Object.keys(ports.inputs).length&&!Object.keys(ports.outputs).length&&!removed.length)return null
  const saved=current?.document.states.find(item=>item.id===selected),recorded=runtime?.definition?.document?.states?.find((item:MachineState)=>item.id===selected)
  // Shared workflow variables may have been overwritten by a later state
  const invocation=runtime&&statusConnected&&!historyEvent&&recorded?.[phase]===state[phase]?
   [...(runtime.behaviors||[])].reverse().find((item:Json)=>item.state_id===selected&&item.phase===phase&&item.reference===state[phase]):undefined
  const operation=invocation?.operation_id?runtime?.operations?.find((item:Json)=>item.operation_id===invocation.operation_id):undefined
  const summary=directions.flatMap(direction=>Object.keys(ports[direction]).sort((a,b)=>Number(!!state.bindings?.[phase]?.[direction]?.[b])-Number(!!state.bindings?.[phase]?.[direction]?.[a])).map(port=>{
   const output=direction==='outputs'
   const effective=(item:MachineState|undefined,variables?:Record<string,Scalar>)=>item?.bindings?.[phase]?.[direction]?.[port]||(variables&&Object.hasOwn(variables,port)?port:'')
   const variable=effective(state,document.variables)
   const initial=document.variables[variable],contract=document.variable_contracts?.[variable]
   const pending=dirty&&(saved?.[phase]!==state[phase]||effective(saved,current?.document.variables)!==variable||JSON.stringify(current?.document.variables[variable])!==JSON.stringify(initial))
   const producerNames=sources.filter(source=>source.variable===variable).sort((a,b)=>Number(b.previous)-Number(a.previous)).map(source=>document.states.find(owner=>owner.id===source.state)?.label||source.state)
   const issue=variable&&!Object.hasOwn(document.variables,variable)?'已绑定来源不存在':contract?(output?contractReason(ports[direction][port],contract):contractReason(contract,ports[direction][port])):''
   const direct=state[phase]?.startsWith('ros:')
   const fields=direct?(output?operation?.result?.output:operation?.input):runtime?.variables
   const key=direct?port:variable
   const label=!direct?(currentRunning?'当前流程变量值':'上轮最终变量值'):
    output?(currentRunning?'本轮最近输出':'上轮最近输出'):(currentRunning?'本轮最近输入':'上轮最近输入')
   const observed=invocation&&variable&&effective(recorded,runtime?.definition?.document?.variables)===variable&&
    fields&&Object.hasOwn(fields,key)&&fields[key]!==undefined?{label,value:fields[key]}:undefined
   const task=!output&&!variable&&!state[phase]?.startsWith('ros:')?definitions.find(item=>item.id===state[phase]):undefined
   const defaultValue=task?(Object.hasOwn(task.parameters||{},port)?task.parameters[port]:ports.inputs[port]?.default):undefined
   return <BindingSummary key={direction+':'+port} port={port} variable={variable} output={output} initial={initial} sources={[...new Set(producerNames)]} draft={pending} observed={observed} issue={issue} defaultValue={defaultValue}/>
  }))
  return <><div className="wb-call-summary">{summary}</div>
  <DisclosureCard className="wb-phase-data" title={t("改本次绑定")} {...sectionProps('bindings:'+phase)} count={summary.length+removed.length}>
  {removed.map(({direction,port})=><div className="wb-data-binding-error" key={direction+port} data-binding-field={port} data-direction={direction}><code>{port}</code>{t('行为中已不存在此输入输出字段')}<button onClick={()=>void connect(direction,port,'')}>{t('解除关联')}</button></div>)}{!!Object.keys(ports.inputs).length&&<p className="wb-data-binding-note">{t('类型匹配后仍需校验执行路径，确认输入使用前已经产生')}</p>}{(['inputs','outputs'] as const).map(direction=>!!Object.keys(ports[direction]).length&&<div key={direction}><span className="wb-binding-direction">{t(direction==='inputs'?'输入':'输出')}</span>{Object.entries(ports[direction]).map(([port,raw])=>{
   const contract=raw as DataContract,binding=state.bindings?.[phase]?.[direction]?.[port]||(port in document.variables?port:'')
   const choices:BindingChoice[]=Object.keys(document.variables).map(name=>{
    const candidate=document.variable_contracts?.[name],producers=sources.filter(source=>source.variable===name)
    const reason=candidate?(direction==='inputs'?contractReason(candidate,contract):contractReason(contract,candidate)):''
    const hint=producers.length?producers.map(source=>source.label).join(' / '):document.variables[name]!==null?t('已有初始值'):t('尚未获得来源数据')
    return {value:name,label:t('流程变量')+' · '+name,contract:candidate,reason,hint:candidate?hint:t('类型待确认')+' · '+hint,priority:candidate?(producers.some(source=>source.previous)?0:1):3}
   })
   if(direction==='inputs')sources.forEach((source,index)=>{
    const variable=source.variable&&document.variable_contracts?.[source.variable]
    if(source.variable&&source.variable in document.variables&&variable)return
    const reason=contractReason(source.contract,contract)
    choices.push({value:'@source:'+index,label:t(source.previous?'前序任务输出':'其他任务输出')+' · '+source.label,contract:source.contract,reason,hint:t('选择后关联来源输出与流程变量'),priority:source.previous?0:2})
   })
   else choices.unshift({value:'@new',label:t('新建输出变量'),contract,priority:0})
   return <DataBindingField key={port} name={port} label={t(phaseLabels[phase])+' · '+t(direction==='inputs'?'输入':'输出')+' · '+port} contract={contract} value={binding} choices={choices} paths={dataPaths(direction,port,binding)} output={direction==='outputs'} fallback={port in document.variables?t('同名变量')+' · '+port:direction==='inputs'?(state[phase]?.startsWith('ros:')?t('选择数据来源'):t('任务默认值')):t('不写入变量')} onChange={value=>connect(direction,port,value)} onManage={()=>{setBottom('variables');if(narrow)setInspectorOpen(false)}}/>
  })}</div>)}<button className="wb-text-button" onClick={()=>{setBottom('variables');if(narrow)setInspectorOpen(false)}}>{t("管理状态变量 ")}{tinyIcon('chevron')}</button></DisclosureCard></>
 }
 const phaseDefinitions=(phase:Phase)=>definitions.filter(item=>item.id===state?.[phase]||!item.draft_id||!definitions.some(other=>other.id===item.draft_id))
 const phaseEditor=(phase:Phase)=>state&&<div className={'wb-phase'+(phase==='do'?' is-main':'')} key={phase} data-state-phase={phase} onFocusCapture={event=>{
  const row=event.target.closest<HTMLElement>('[data-binding-field]')
  if(!row||!robotKey)return
  try{sessionStorage.setItem(portKey(robotKey,current?.id||draftId,selected,phase,state[phase]),'bindings.'+row.dataset.direction+'.'+row.dataset.bindingField)}catch{}
 }}>
  <div className="wb-phase-heading"><span>{phase==='do'?t('本次调用')+' · '+t(phaseLabels[phase]):t(phaseLabels[phase])}</span></div>
  <div className="wb-phase-binding"><button className="wb-phase-choice" aria-expanded={phaseMenu===phase} onClick={()=>{setPhaseMenu(phaseMenu===phase?null:phase);setPhaseQuery('')}}><span>{state[phase]?taskLabels[state[phase]!]||t("原行为不可用"):t("添加行为")}</span>{tinyIcon(state[phase]?'chevron':'plus')}</button></div>
  {phaseMenu===phase&&<div className="wb-behavior-picker" role="dialog" aria-label={t("选择状态行为")}>
   <input autoFocus type="search" value={phaseQuery} placeholder={t("搜索任务或行为树")} onChange={event=>setPhaseQuery(event.target.value)}/>
   <p className="wb-picker-context">{state.label} · {t(phaseLabels[phase])}</p>
   <div className="wb-behavior-options">{[
    {label:t('任务'),items:rosTasks.map(task=>({id:'ros:'+task.id,name:task.name,icon:task.icon,detail:task.ros_type||t('尚未选择接口类型')}))},
    {label:t('行为树'),items:phaseDefinitions(phase).map(item=>({id:item.id,name:taskLabels[item.id],icon:undefined,detail:t('组合与调度任务')}))}
   ].map(group=>{const choices=group.items.filter(item=>item.name?.toLowerCase().includes(phaseQuery.toLowerCase()));return <DisclosureCard className="wb-behavior-group" key={group.label} title={group.label} count={choices.length} open={phaseQuery?true:undefined}>{choices.map(item=><button className="wb-behavior-card" key={item.id} aria-pressed={state[phase]===item.id} onClick={()=>bindPhase(selected,phase,item.id)}>{item.id.startsWith('ros:')?<TaskIcon value={item.icon}/>:tinyIcon('branch')}<span><strong>{item.name}</strong><small>{item.detail}</small></span>{state[phase]===item.id&&tinyIcon('check')}</button>)}{!choices.length&&<p>{t('没有匹配的条目')}</p>}</DisclosureCard>})}</div>
   <div className="wb-phase-create"><button onClick={()=>openTask(phase,'ros')}>{tinyIcon('plus')}{t("新建任务")}</button><button onClick={()=>openTask(phase,'tree')}>{tinyIcon('plus')}{t("新建行为树")}</button></div>
   {state[phase]&&<button className="wb-text-button" onClick={()=>bindPhase(selected,phase,'')}>{t("解除关联")}</button>}
  </div>}
  {phaseBindings(phase)}
  {state[phase]&&sharedTask(phase,state[phase]!)}
 </div>
 const startupPath:string[]=[];let startup=document.states.find(item=>item.id===document.initial);while(startup&&!startupPath.includes(startup.id)){startupPath.push(startup.id);startup=document.states.find(item=>item.id===startup?.initial)}
 const startupLabel=startupPath.map(id=>document.states.find(item=>item.id===id)?.label).join(' → ')
 const hasInspector=inspectorOpen&&(!compact||!outlineOpen||preferredPane==='inspector')
 const hasOutline=outlineOpen&&(!compact||!hasInspector)&&(!narrow||preferredPane==='outline')
 useEffect(()=>{
  if(!bindingFocus||bindingFocus.id!==selected||!hasInspector)return
  const phase=editor.current?.querySelector<HTMLElement>('[data-state-phase="'+bindingFocus.phase+'"]')
  if(!phase||phase.closest('[hidden],[inert]'))return
  const port=bindingFocus.field?.split('.').at(-1),direction=bindingFocus.field?.match(/(?:^|\.)(inputs|outputs)\./)?.[1]
  const row=Array.from(phase.querySelectorAll<HTMLElement>('[data-binding-field]')).find(item=>item.dataset.bindingField===port&&(!direction||item.dataset.direction===direction))
  const target=row?.querySelector<HTMLElement>('button')||phase.querySelector<HTMLElement>('.wb-open-shared')||phase.querySelector<HTMLElement>('.wb-phase-choice')
  if(!target)return
  target.focus({preventScroll:true})
  const scroll=()=>{if(!target.closest('[hidden],[inert]'))target.scrollIntoView({block:'nearest',behavior:preferredScrollBehavior()})}
  scroll()
  const observer=new ResizeObserver(scroll)
  for(let parent=target.parentElement;parent&&parent!==editor.current;parent=parent.parentElement)if(parent.classList.contains('disclosure-card-collapse'))observer.observe(parent)
  const done=()=>setBindingFocus(null)
  target.addEventListener('blur',done)
  return()=>{observer.disconnect();target.removeEventListener('blur',done)}
 },[bindingFocus,selected,hasInspector])
 return <div ref={editor} className={'hsm-editor hsm-workbench'+(hasOutline?' has-outline':'')+(hasInspector?' has-inspector':'')} >
  <header className="wb-toolbar">
   <div className="wb-toolbar-group"><button className="wb-icon-button" title={t("显示状态目录")} aria-label={t("显示状态目录")} aria-pressed={hasOutline} onClick={()=>{setPreferredPane('outline');setOutlineOpen(!hasOutline);if(narrow)showInspector(false)}}>{tinyIcon('outline')}</button><div className="wb-document-picker"><StudioSelect label={t('选择状态机')} value={current?.id||draftId} disabled={!!busy} options={[...(!current?[{value:draftId,label:title||t('未命名状态机'),hint:t('尚未保存')}]:[]),...machines.map(machine=>({value:machine.id,label:machine.id===current?.id?title||t('未命名状态机'):machine.name}))]} onChange={id=>{if(id===current?.id||id===draftId)return;const item=machines.find(machine=>machine.id===id);if(item)void loadMachine(item)}}/></div><button className="wb-icon-button" title={t("新建状态机")} aria-label={t("新建状态机")} disabled={!!busy} onClick={create}>{tinyIcon('plus')}</button></div>
   <div className="wb-toolbar-middle"><button title={t("撤销 ⌘Z / Ctrl+Z")} aria-label={t("撤销")} disabled={!historyCount.past} onClick={()=>undo()}>{tinyIcon('undo')}</button><button title={t("重做 ⇧⌘Z / Ctrl+Shift+Z")} aria-label={t("重做")} disabled={!historyCount.future} onClick={()=>undo(true)}>{tinyIcon('redo')}</button><span className="wb-toolbar-rule"/></div>
   <div className="wb-toolbar-group wb-toolbar-end"><span className={'wb-save-state'+(saveFailedAt?' is-error':'')} aria-live="polite">{busy==='save'?t("保存中"):saveFailedAt?t("尚未保存"):dirty?(currentRunning?t("草稿待保存"):t("有未保存修改")):current?t("已保存"):t('尚未保存')}</span><button className="wb-save-button" disabled={!!busy||!loaded||!dirty&&!!current} onClick={()=>void save()}>{t("保存")}</button><button className="wb-save-button" disabled={!!busy||!loaded} onClick={()=>void check()}>{t("校验")}</button><button className="wb-run-button" title={currentRunning?t("取消活动行为并等待停止确认，不执行状态退出任务"):t('启动路径：{0}',{0:startupLabel})} aria-label={currentRunning?t("取消运行"):t("运行状态机")} disabled={!!busy||preparation.canCancel||!loaded||(!currentRunning&&(!current||dirty||diagnostics.length>0||activeStatus(session?.status)))} onClick={()=>void execute(currentRunning?'stop':'start')}>{tinyIcon(currentRunning?'stop':'play')}<span>{currentRunning?t("取消运行"):t("运行")}</span></button><button className="wb-icon-button" title={t("显示检查器")} aria-label={t("显示检查器")} aria-pressed={hasInspector} onClick={()=>setInspectorOpen(!hasInspector)}>{tinyIcon('inspect')}</button></div>
  </header>
  {connection&&<ConnectionComposer intent={connection} document={document} onConfirm={confirmConnection} onCancel={()=>setConnection(null)}/>}
  <WorkflowPreparation preparation={preparation}/>
  <div className="wb-body">
   <AnimatePresence initial={false}>{hasOutline&&<ComposerPane left available={width} className="wb-navigator" label={t("状态目录")}><div className="wb-pane-title"><span>{t("状态目录")}</span><span>{document.states.filter(item=>item.parent).length}</span><button className="wb-icon-button" aria-label={t('收起状态目录')} onClick={()=>{setOutlineOpen(false);editor.current?.querySelector<HTMLElement>('.wb-toolbar button')?.focus()}}>{tinyIcon('close')}</button></div><div className="wb-project-name"><input aria-label={t("状态机名称")} value={title} maxLength={80} onChange={event=>edit(draft=>{draft.title=event.target.value},'title')}/></div><input className="wb-outline-search" type="search" aria-label={t("筛选状态")} placeholder={t("查找状态")} value={filter} onChange={event=>setFilter(event.target.value)}/><p className="wb-outline-hint">{t('拖动边缘排序，中间设为子状态')}</p><div className="wb-state-tree" onDragEnd={endStateDrag}>{lineage(document.initial)}</div><div className="wb-outline-footer"><button onClick={()=>addState()}>{tinyIcon('plus')}{t("添加状态")}</button><div className="wb-outline-order"><button className="wb-icon-button wb-order-up" aria-label={t('上移状态「{0}」',{0:state?.label||''})} title={t('上移')+' · Alt ↑'} disabled={!!busy||edgeIndex!==null||selectedOrder<=0} onClick={()=>moveState(selected,-1)}>{tinyIcon('chevron')}</button><button className="wb-icon-button wb-order-down" aria-label={t('下移状态「{0}」',{0:state?.label||''})} title={t('下移')+' · Alt ↓'} disabled={!!busy||edgeIndex!==null||selectedOrder<0||selectedOrder>=selectedSiblings.length-1} onClick={()=>moveState(selected,1)}>{tinyIcon('chevron')}</button></div><button className="wb-icon-button" aria-label={t("更多工程操作")} onClick={()=>setAddMenu(!addMenu)}>•••</button>{addMenu&&<div className="wb-outline-menu"><button onClick={()=>{addState(selected);setAddMenu(false)}}>{t("在选中状态内添加")}</button><button onClick={()=>{setBottom('variables');setAddMenu(false)}}>{t("编辑状态变量")}</button><button className="wb-danger" disabled={!current||currentRunning||!!busy} onClick={()=>{setAddMenu(false);void deleteMachine()}}>{t("删除状态机")}</button></div>}</div></ComposerPane>}</AnimatePresence>
   <main className={"wb-main"+(historyEvent?" is-history":"")}><div className="wb-document-bar"><nav aria-label={t("画布层级")} className="wb-breadcrumb">{ancestors.map((item,index)=><span key={item.id}>{index>0&&tinyIcon('chevron')}<button aria-current={index===ancestors.length-1?'location':undefined} onClick={()=>openScope(item.id)}>{item.label}</button></span>)}</nav><button className="wb-icon-button" title={t("添加状态")} aria-label={t("添加状态")} onClick={()=>addState()}>{tinyIcon('plus')}</button></div>
    {historyEvent&&<div className="wb-history-banner"><span>{t('正在查看历史转换')} · {historyEvent.event} · {stateNames([historyEvent.source,historyEvent.target].filter(Boolean))}</span><button onClick={()=>setHistoryEvent(null)}>{t('返回实时状态')}</button></div>}
    <HsmCanvas key={current?.id||draftId} viewKey={loaded?JSON.stringify([robotKey,current?.id||draftId]):undefined} states={document.states} transitions={document.transitions} layout={layout} selected={selected} scope={scope} reveal={reveal} selectedTransition={edgeIndex} onSelect={id=>selectState(id)} onSelectTransition={selectEdge} onEnter={openScope} onReparent={reparent} onCreateIn={(parent,x,y)=>addState(parent,x,y)} onDelete={id=>removeSelection(id,null)} onDeleteTransition={index=>removeSelection(selected,index)} onMakeInitial={id=>{const child=document.states.find(item=>item.id===id);if(child?.parent)changeState(child.parent,{initial:id})}} onMove={(id,x,y)=>edit(draft=>{draft.layout.positions[id]=[x,y]})} onReset={(all,collapsed)=>edit(draft=>{draft.layout.positions=arrangeHsmPositions(draft.document.states,draft.document.transitions,draft.layout.positions,all?draft.document.initial:scope,!!all,collapsed)})} onConnect={connect} pending={!!connection} onCreate={(x,y)=>addState(scope,x,y)} onRename={(id,label)=>changeState(id,{label})} onOpenPhase={(id,phase)=>{const item=document.states.find(s=>s.id===id);if(item?.[phase])openTask(phase,undefined,id);else{setSelected(id);setEdgeIndex(null);setInspectorOpen(true);setSectionOpen(previous=>({...previous,[id+':behaviors']:true}));setPhaseMenu(phase)}}} activePath={viewedPath} runtime={runtime} viewingHistory={!!historyEvent} transitionPreview={preview||historyPlan} taskLabels={taskLabels}/>
    <div className="wb-bottom-tabs" role="tablist" aria-label={t("运行与诊断")}>{(['runtime','variables','diagnostics'] as const).map(tab=><button key={tab} role="tab" aria-selected={bottom===tab} onClick={()=>setBottom(bottom===tab?null:tab)}>{tab==='runtime'?t("执行记录"):tab==='variables'?t("变量"):t("诊断")}{tab==='diagnostics'&&diagnostics.length>0&&<span className="wb-count">{diagnostics.length}</span>}</button>)}<span>{t('当前层 {0} · 全部状态 {1} · 转换 {2}',{0:children(scope).length,1:document.states.filter(item=>item.parent).length,2:document.transitions.length})}</span>{bottom&&<button className="wb-icon-button" aria-label={t("收起底部面板")} onClick={()=>setBottom(null)}>{tinyIcon('close')}</button>}</div>
    <AnimatePresence initial={false}>{bottom&&<motion.section initial={{height:0,paddingTop:0,paddingBottom:0,opacity:0}} animate={{height:188,paddingTop:12,paddingBottom:12,opacity:1}} exit={{height:0,paddingTop:0,paddingBottom:0,opacity:0}} transition={{...springs.spatial,opacity:fade}} className="wb-bottom-panel" aria-label={bottom==='runtime'?t("执行记录"):bottom==='variables'?t("状态变量"):t("诊断")}>
     {bottom==='runtime'&&<><div className="wb-runtime-heading"><span className={'wb-live-dot'+(currentRunning?'':' is-idle')}/><strong>{runtime?t(statusLabels[runtime.status]||runtime.status):t("尚未运行")}</strong><span>{runtime?.active?document.states.find(s=>s.id===runtime.active)?.label||runtime.active:t("保存并运行后在此查看状态转换")}</span><button onClick={()=>onNavigate('runtime')}>{t("运行观察 ")}{tinyIcon('chevron')}</button></div>{runtime?.pending_events>0&&<span className="wb-subtle-text">{t("队列中有 ")}{runtime?.pending_events} {t(" 个事件")}</span>}{runtime?.error&&<div className="wb-inline-error">{runtime.error}</div>}{currentRunning&&runtime?.attention?.map((item:Json)=><button className="wb-attention" key={item.instance_id||item.state_id} onClick={()=>{selectState(item.state_id,true);setInspectorOpen(true)}}><strong>{t("行为失败待处理")}</strong><span>{document.states.find(state=>state.id===item.state_id)?.label} · {item.reason}</span><small>{t("定位状态并检查失败转换")}</small></button>)}{runtime?.events?.length>0&&<DisclosureCard title={t('执行记录')} count={runtime?.events?.length||0}><div className="wb-event-log">{[...(runtime?.events||[])].reverse().slice(0,30).map((entry:Json,index)=><button key={index} aria-pressed={!!historyEvent&&JSON.stringify(historyEvent)===JSON.stringify(entry)} onClick={()=>{setHistoryEvent(entry);const id=entry.target||entry.to||entry.active;if(document.states.some(s=>s.id===id)){selectState(id);setScope(document.initial);setReveal(previous=>({id,nonce:(previous?.nonce||0)+1}))}}}><span>{entry.event||entry.type||t("状态转换")}</span><span>{entry.source?document.states.find(s=>s.id===entry.source)?.label||entry.source:''}{entry.target?' → '+(document.states.find(s=>s.id===entry.target)?.label||entry.target):''}</span><small>{entry.reason||entry.status||''}</small></button>)}</div></DisclosureCard>}{currentRunning&&<DisclosureCard title={t('可发送的事件')}><div className="wb-fire-events">{document.transitions.filter((edge,index,all)=>runtime?.path?.includes(edge.source)&&all.findIndex(item=>item.event===edge.event&&runtime?.path?.includes(item.source))===index).map(edge=><button key={edge.event} disabled={!!busy} onClick={()=>void fire(edge.event)}>{t("发送 ")}{edge.event}</button>)}</div></DisclosureCard>}{runtime?.behaviors?.length>0&&<div className="wb-behavior-status">{runtime?.behaviors.map((behavior:Json)=><DisclosureCard key={behavior.id} title={(document.states.find(item=>item.id===behavior.state_id)?.label||behavior.state_id)+' / '+t(phaseLabels[behavior.phase as Phase])} status={t(statusLabels[behavior.status]||behavior.status)}><button className="wb-behavior-link" onClick={()=>openTask(behavior.phase,undefined,behavior.state_id)}>{taskLabels[behavior.reference]||behavior.reference}{tinyIcon('chevron')}</button>{behavior.error&&<p className="wb-inline-error">{behavior.error}</p>}{behavior.feedback&&<pre className="wb-feedback">{JSON.stringify(behavior.feedback,null,2)}</pre>}</DisclosureCard>)}</div>}</>}
     {bottom==='variables'&&<><div className="wb-variable-list">{Object.entries(document.variables).map(([key,value])=><DisclosureCard key={key} title={<code>{key}</code>} summary={typeof value==='object'?JSON.stringify(value):String(value)}><div className="wb-variable-row"><code>{key}</code><span>{value===null?t("空值"):Array.isArray(value)?t("数组"):typeof value==='object'?t("对象"):typeof value==='number'?t("数值"):typeof value==='boolean'?t("布尔"):t("文本")}</span><ScalarInput label={key+t(" 初始值")} onValidity={valid=>fieldValidity('variable:'+key,valid)} value={value} onChange={next=>edit(draft=>{draft.document.variables[key]=next},'variable:'+key)}/>{runtime?.variables&&<small title={t("运行值")}>{typeof runtime.variables[key]==='object'?JSON.stringify(runtime.variables[key]):String(runtime.variables[key]??'—')}</small>}<button className="wb-icon-button" aria-label={t("删除变量 ")+key} onClick={()=>edit(draft=>{delete draft.document.variables[key];if(draft.document.variable_contracts)delete draft.document.variable_contracts[key]})}>{tinyIcon('close')}</button></div>{document.variable_contracts?.[key]&&<DataContractEditor value={document.variable_contracts[key]} onChange={contract=>edit(draft=>{draft.document.variable_contracts??={};draft.document.variable_contracts[key]=contract})}/>}</DisclosureCard>)}</div><DisclosureCard title={t('添加变量')}><form className="wb-variable-add" onSubmit={event=>{event.preventDefault();if(!isIdentifier(variableName)||variableName in document.variables){setNotice(t("变量标识需唯一，以小写字母开头，可包含数字和下划线"));return}if(Object.keys(document.variables).length>=64){setNotice(t("最多可声明 64 个变量"));return}edit(draft=>{draft.document.variables[variableName]=variableType==='boolean'?false:variableType==='number'?0:variableType==='null'?null:variableType==='object'?{}:variableType==='array'?[]:''});setVariableName('')}}><input aria-label={t("新变量标识")} placeholder={t("变量标识")} value={variableName} onChange={event=>setVariableName(event.target.value)}/><select aria-label={t("变量类型")} value={variableType} onChange={event=>setVariableType(event.target.value)}><option value="boolean">{t("布尔")}</option><option value="number">{t("数值")}</option><option value="string">{t("文本")}</option><option value="object">{t("对象")}</option><option value="array">{t("数组")}</option><option value="null">{t("空值")}</option></select><button type="submit">{t("添加变量")}</button></form></DisclosureCard></>}
     {bottom==='diagnostics'&&<div className="wb-check-result" aria-live="polite">
      <div className={'wb-check-summary '+(checkResult?.key===checkKey?checkResult.status:'stale')}><strong>{checkResult?(checkResult.key!==checkKey?t('配置已修改，需要重新校验'):checkResult.message):t('尚未执行完整校验')}</strong><small>{t('校验流程结构、行为引用、参数与通信配置，不连接设备执行')}</small></div>
      <p className="wb-subtle-text">{t('启动路径：{0}',{0:startupLabel})}</p><div className="wb-diagnostics">{[...diagnostics,...(checkResult?.key===checkKey?checkResult.issues:[])].map((issue,index)=><button key={index} onClick={()=>locateIssue(issue)}><span>!</span><span>{t(issue.message)}</span>{tinyIcon('chevron')}</button>)}</div>
     </div>}

    </motion.section>}</AnimatePresence>
   </main>
   <AnimatePresence initial={false}>{hasInspector&&<ComposerPane available={width} className="wb-inspector" label={t("检查器")}><div className="wb-pane-title">{transition?<span title={transition.event}>{t("转换检查器")+' · '+transition.event}</span>:state?<div className="wb-inspector-intro"><span className="wb-inspector-symbol" title={selected===document.initial?t("根状态"):children(selected).length?t("复合状态"):t("状态")}>{tinyIcon(children(selected).length?'branch':'state')}</span><input ref={nameInput} aria-label={t("状态名称")} value={state.label} title={state.label} maxLength={80} onChange={event=>changeState(selected,{label:event.target.value})}/></div>:<span>{t("检查器")}</span>}<button className="wb-icon-button" aria-label={t("关闭检查器")} onClick={()=>{setInspectorOpen(false);editor.current?.querySelector<HTMLElement>('.wb-canvas-surface')?.focus()}}>{tinyIcon('close')}</button></div><div className="wb-inspector-scroll" key={transition?'edge:'+edgeIndex:selected}>
    {transition?<><div className="wb-inspector-intro"><span className="wb-inspector-symbol">{tinyIcon('branch')}</span><strong>{t("事件转换")}</strong><small>{document.states.find(s=>s.id===transition.source)?.label} → {document.states.find(s=>s.id===transition.target)?.label}</small></div><DisclosureCard key={edgeIndex+':source'} title={t('转换设置')} summary={transition.event}><Property label={t('触发来源')}><StudioSelect label={t('触发来源')} value={['completed','failed'].includes(transition.event)?transition.event:'custom'} options={[{value:'completed',label:t('状态期间行为完成'),hint:'completed'},{value:'failed',label:t('状态期间行为失败'),hint:'failed'},{value:'custom',label:t('自定义事件')}]} onChange={value=>changeTransition({event:value==='custom'?'custom_event':value})}/></Property>{!['completed','failed'].includes(transition.event)?<><Property label={t('事件标识')}><input aria-label={t('事件标识')} value={transition.event} maxLength={64} onChange={event=>changeTransition({event:event.target.value})}/></Property><p className="wb-subtle-text">{t('自定义事件需显式发送，error 不会自动代表行为失败')}</p></>:<p className="wb-subtle-text">{t('由状态期间行为自动产生，从行为所属状态向父级查找转换')}</p>}<Property label={t("来源状态")}><select value={transition.source} onChange={event=>changeTransition({source:event.target.value})}>{document.states.map(item=><option key={item.id} value={item.id} disabled={!!item.outcome}>{item.label}</option>)}</select></Property><Property label={t("目标状态")}><select value={transition.target} onChange={event=>changeTransition({target:event.target.value})}>{document.states.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></Property></DisclosureCard>{branchOrder}<DisclosureCard key={edgeIndex+':guard'} title={t("转换条件")} summary={guardSummary(transition)||t(branches.length>1?'其他情况':'始终允许')}><Property label={t("比较方式")}><select value={isFallback(transition)?'otherwise':transition.guard?.operator} onChange={event=>{const key=transition.guard?.key||Object.keys(document.variables)[0];changeTransition({guard:event.target.value==='otherwise'?{operator:'otherwise'}:{operator:event.target.value,key,value:key?transition.guard?.value??guardDefault(document,key):undefined}})}}><option value="otherwise" disabled={branches.some(item=>item.index!==edgeIndex&&isFallback(item.edge))}>{branches.length>1?t("其他情况"):t("始终允许")}</option><option value="equals">{t("等于")}</option><option value="not_equals">{t("不等于")}</option><option value="greater">{t("大于")}</option><option value="less">{t("小于")}</option></select></Property>{transition.guard?.operator&&!isFallback(transition)&&<><Property label={t("状态变量")}><select value={transition.guard.key||''} onChange={event=>changeTransition({guard:{...transition.guard!,key:event.target.value,value:guardDefault(document,event.target.value)}})}><option value="" disabled>{t("选择变量")}</option>{Object.keys(document.variables).map(key=><option value={key} key={key}>{key}</option>)}</select></Property><Property label={t("比较值")}><ScalarInput key={'guard:'+edgeIndex} label={t("条件比较值")} onValidity={valid=>fieldValidity('guard:'+edgeIndex,valid)} value={transition.guard.value!==undefined?transition.guard.value:transition.guard.key&&transition.guard.key in document.variables?guardDefault(document,transition.guard.key):''} onChange={value=>changeTransition({guard:{...transition.guard!,value}})}/></Property>{!Object.keys(document.variables).length&&<button className="wb-text-button" onClick={()=>setBottom('variables')}>{t("添加状态变量")}</button>}</>}</DisclosureCard>{preview&&<DisclosureCard key={edgeIndex+':preview'} className="wb-transition-preview" title={t("转换预览")}><small>{t("未运行时按来源状态的初始路径预览")}</small>{(['exited','retained','entered'] as const).map((phase,index)=><div key={phase}><strong>{t(['依次退出','保持活动','依次进入'][index])}</strong><span>{preview[phase].length?preview[phase].map(id=><button key={id} className="wb-path-state" onClick={()=>selectState(id,true)}>{document.states.find(item=>item.id===id)?.label||id}</button>):t('无')}</span></div>)}<p className="wb-subtle-text">{t('先取消离开状态的持续行为，依次执行退出与进入行为，再启动新状态的持续行为')}</p><p className="wb-subtle-text">{t('保持活动的父状态不重复进出，其持续行为继续运行')}</p>{transition.source===transition.target&&<small>{t("自身转换不重新进入状态")}</small>}</DisclosureCard>}<button className="wb-delete-selection" onClick={()=>removeSelection()}>{t("删除转换")}</button></>:state?<>
     {(!state.outcome||state.do)&&phaseEditor('do')}
     <DisclosureCard key={selected+':behaviors'} className="wb-state-behaviors" title={t("进入与离开行为")} count={[state.entry,state.exit].filter(Boolean).length} summary={[state.entry,state.exit].filter(Boolean).map(reference=>taskLabels[reference!]).filter(Boolean).join(' · ')} {...sectionProps('behaviors')}>{(['entry','exit'] as const).map(phaseEditor)}<p className="wb-subtle-text">{t('进入或退出行为失败会中止切换，不触发状态期间的失败事件')}</p></DisclosureCard>
     <DisclosureCard key={selected+':transitions'} title={t("事件转换")} count={stateTransitions.length} summary={t('当前状态 {0} · 继承 {1}',{0:stateTransitions.filter(({edge})=>edge.source===selected).length,1:stateTransitions.filter(({edge})=>edge.source!==selected).length})} actions={<button className="wb-icon-button" aria-label={t("添加事件转换")} disabled={!!state.outcome||document.transitions.length>=160} onClick={event=>connect({source:selected,target:'',anchor:event.currentTarget})}>{tinyIcon('plus')}</button>}>{stateTransitions.length?<>{[false,true].map(inherited=>{const rows=stateTransitions.filter(({edge})=>(edge.source!==selected)===inherited);return rows.length>0&&<div className="wb-transition-group" key={String(inherited)}><h4>{t(inherited?'继承的转换':'当前状态的转换')}</h4>{rows.map(({edge,index})=>{const localFallback=inherited&&document.transitions.some(other=>other.event===edge.event&&isFallback(other)&&selectedPath.indexOf(other.source)>selectedPath.indexOf(edge.source));return <button className="wb-transition-row" key={index} onClick={()=>selectEdge(index)}><span>{edge.event==='completed'?t('行为完成'):edge.event==='failed'?t('行为失败'):edge.event||t('未命名事件')}</span><small>{inherited?t('继承自 {0}',{0:document.states.find(item=>item.id===edge.source)?.label})+' · ':''}{document.states.find(item=>item.id===edge.target)?.label}{inherited&&<em>{t(localFallback?'当前状态的同名事件由下级处理':'下级未匹配时处理')}</em>}</small>{tinyIcon('chevron')}</button>})}</div>})}<p className="wb-subtle-text">{t('事件从发生状态向上查找，父状态自身行为产生的事件不经过子状态')}</p></>:<p className="wb-subtle-text">{t('点击或拖动左右连接点创建转换')}</p>}</DisclosureCard>
     <DisclosureCard key={selected+':outcome'} title={t('状态语义')} summary={t(state.outcome==='success'?'成功终态':state.outcome==='failure'?'失败终态':'普通状态')}><Property label={t('状态语义')}><StudioSelect value={state.outcome||''} label={t('状态语义')} options={[{value:'',label:t('普通状态')},{value:'success',label:t('成功终态'),disabled:children(selected).length>0||!!state.do||stateTransitions.some(({edge})=>edge.source===state.id)},{value:'failure',label:t('失败终态'),disabled:children(selected).length>0||!!state.do||stateTransitions.some(({edge})=>edge.source===state.id)}]} onChange={value=>changeState(selected,{outcome:value?value as 'success'|'failure':undefined})}/></Property><p className="wb-subtle-text">{t('终态结束整个工作流，等待活动行为停止并执行退出行为后保存结果')}</p></DisclosureCard><DisclosureCard key={selected+':hierarchy'} title={t("状态层级")} count={children(selected).length} summary={state.parent?document.states.find(item=>item.id===state.parent)?.label:t("根状态")}>{state.parent&&<Property label={t("父状态")}><select value={state.parent} onChange={event=>reparent(selected,event.target.value)}>{document.states.filter(item=>canReparent(document,selected,item.id)).map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></Property>}{children(selected).length>0&&<><Property label={t("初始子状态")}><select value={state.initial||''} onChange={event=>changeState(selected,{initial:event.target.value})}>{children(selected).map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></Property><button className="wb-text-button" onClick={()=>openScope(selected)}>{t("进入子状态 ")}{tinyIcon('chevron')}</button></>}<button className="wb-text-button" disabled={!!state.outcome} onClick={()=>addState(selected)}>{t("添加子状态 ")}{tinyIcon('plus')}</button></DisclosureCard>
     <details className="wb-identity"><summary>{t("状态标识")}</summary><code>{state.id}</code></details>{state.id!==document.initial&&<button className="wb-delete-selection" onClick={()=>removeSelection()}>{t("删除状态")}{children(state.id).length?t("及子状态"):''}</button>}
    </>:<div className="wb-inspector-empty">{t("选择状态或转换以查看属性")}</div>}
   </div></ComposerPane>}</AnimatePresence>
  </div>
  <footer className={'wb-statusbar'+(error?' has-error':'')}><span className={'wb-live-dot'+(statusConnected?'':' is-error')}/><span>{error||notice||(current?.needs_tree_rebinding?t("部分行为树需要重新关联"):statusConnected?currentRunning?runtime?.attention?.length?t("行为失败待处理"):t("机器人正在执行"):diagnostics.length?t("草稿已保留，运行前需补充配置"):t("就绪"):t("后台暂时无法连接"))}</span>{error&&<button onClick={()=>{setError('');setSaveFailedAt('');if(!loaded)setLoadAttempt(value=>value+1);else if(dirty)void save()}}>{t("重试")}</button>}<span className="wb-status-end">{dirty?currentRunning?t("修改下次执行生效"):t('有修改'):current?t("已保存"):t('尚未保存')}</span></footer>
 </div>
}
