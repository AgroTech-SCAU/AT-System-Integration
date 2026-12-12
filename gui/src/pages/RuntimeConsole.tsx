import {useEffect,useRef,useState} from 'react'
import {motion} from 'motion/react'
import {preferredScrollBehavior,springs} from '../motion'
import DisclosureCard from '../components/DisclosureCard'
import DeploymentPanel from './DeploymentPanel'
import {locateStudio,takeStudioLocation,type StudioLocation} from '../studio-links'
import EventReview from './EventReview'
import {useRuntimeSource} from './useRuntimeSource'
import RuntimeDock,{type DockTab} from './runtime-dock'
import RunArtifacts,{canShowArtifacts} from './RunArtifacts'
import StopRecovery from './StopRecovery'
import {reportError as showError} from '../components/StudioDialogs'
import {useLocale} from '../locale'
import {prepareRobot} from './prepareRobot'
import {active,runtimeActivity} from './runtime-activity'
import {canceledPreparation,elapsedText,feedbackFields,matchingPreparation,preparationFailed,runtimeStatusNames,terminalJob,verifiedStop} from './runtime-model'
import {Feedback,FlowBranches,FlowOverview,PreparationSummary,RuntimeTimeline} from './runtime-overview'
import {Icon} from '../components/Icon'
import HsmCanvas from './HsmCanvas'
import RuntimeTree from './TaskEditor/RuntimeTree'
import Records from './Records'
import {ApiError} from '../api'
import {waitJob,type Json,type PageProps} from './shared'
import type {Workspace} from '../types'
import './runtime-presentation.css'

export default function RuntimeConsole({client,observation,language,onNavigate,initialHistory=false,robotId}:PageProps&{onNavigate:(page:Workspace)=>void;initialHistory?:boolean;robotId?:string}){
 const {t}=useLocale()
 const [tab,setTab]=useState<'flow'|'tree'|'history'>(initialHistory?'history':'flow')
 const [chosenFlow,setFlowId]=useState(''),[chosenTree,setTreeId]=useState('')
 const [taskId,setTaskId]=useState(''),[historyId,setHistoryId]=useState(''),[selected,setSelected]=useState('')
 const [review,setReview]=useState<{runId:string;sequence:number}|null>(null)
 const [configurationReady,setConfigurationReady]=useState(false),[confirmed,setConfirmed]=useState(false)
 const [busy,setBusy]=useState(false),[stopBusy,setStopBusy]=useState(false),[launchPhase,setLaunchPhase]=useState<'prepare'|'start'|null>(null)
 const [preparationJob,setPreparationJob]=useState<Json|null>(null),[preparationAttempt,setPreparationAttempt]=useState<Json|null>(null)
 const [stopStartedAt,setStopStartedAt]=useState(''),[stopJobId,setStopJobId]=useState('')
 const [error,setError]=useState(''),[message,setMessage]=useState('')
 const [event,setEvent]=useState(''),[variables,setVariables]=useState('{}'),[showRecords,setShowRecords]=useState(false),[inspected,setInspected]=useState<Json|null>(null)
 const [treeFocus,setTreeFocus]=useState<{id:string;nonce:number}>()
 const [dockOpen,setDockOpen]=useState(true),[dockChoice,setDockChoice]=useState<{scope:string;id:DockTab}>()
 const [reveal,setReveal]=useState<{id:string;nonce:number}>(),[now,setNow]=useState(Date.now())
 const dockToggle=useRef<HTMLButtonElement>(null)
 const lock=useRef(false),stopLock=useRef(false),scroll=useRef<HTMLDivElement>(null)
 const lifecycle=useRef(new AbortController()),launch=useRef<AbortController|null>(null),submission=useRef<Promise<unknown>|null>(null)
 const reportError=(cause:unknown)=>{showError(cause);setError(cause instanceof ApiError?cause.details.map(item=>t(item.reason)).join(' · ')||t('连接暂时不可用'):String(cause))}
 useEffect(()=>{
  const controller=new AbortController()
  lifecycle.current=controller
  const timer=window.setInterval(()=>setNow(Date.now()),1000)
  return()=>{clearInterval(timer);controller.abort();launch.current?.abort()}
 },[client,robotId])
 useEffect(()=>{if(!message)return;const timer=window.setTimeout(()=>setMessage(''),5000);return()=>clearTimeout(timer)},[message])
 function resetSelection(){setError('');setSelected('');setInspected(null);setReview(null);setReveal(undefined);setConfirmed(false)}
 function selectRecord(id:string){
  resetSelection()
  if(id.startsWith('session_')){setTab('history');setShowRecords(false);setHistoryId(id)}
  else{setTab('tree');setTaskId(id)}
 }
 useEffect(()=>{
  const accept=(location:StudioLocation|null)=>{
   if(!location||location.page!=='runtime'||location.robotId&&location.robotId!==robotId)return
   resetSelection()
   if(location.runId)selectRecord(location.runId)
   else if(location.machineId){setFlowId(location.machineId);setTab('flow')}
   else if(location.treeId){setTaskId('');setTreeId(location.treeId);setTab('tree')}
  }
  accept(takeStudioLocation(robotId,'runtime'))
  const receive=(event:Event)=>{const location=(event as CustomEvent<StudioLocation>).detail;if(location.page==='runtime'){takeStudioLocation(robotId,'runtime');accept(location)}}
  window.addEventListener('agro:studio:located',receive)
  return()=>window.removeEventListener('agro:studio:located',receive)
 },[robotId,client])

 const flowStatus=useRuntimeSource(client,robotId,'/state-machines/status')
 const taskStatus=useRuntimeSource(client,robotId,'/studio/task-runs')
 const deploymentStatus=useRuntimeSource(client,robotId,'/deployment/status')
 const jobStatus=useRuntimeSource(client,robotId,'/management/jobs')
 const flows=useRuntimeSource(client,robotId,'/state-machines',3500)
 const trees=useRuntimeSource(client,robotId,'/trees/behaviors',3500)
 const ros=useRuntimeSource(client,robotId,'/ros/tasks',5000)
 const records=useRuntimeSource(client,robotId,'/studio/flow-runs',tab==='history'?1800:6000)
 const taskDetail=useRuntimeSource(client,robotId,tab==='tree'&&taskId?'/tasks/'+encodeURIComponent(taskId):'',1000,true)
 const flowDetail=useRuntimeSource(client,robotId,tab==='history'&&historyId?'/studio/flow-runs/'+encodeURIComponent(historyId):'',1200,true)
 const session:Json|null=flowStatus.data?.session||null,deployment=deploymentStatus.data
 const taskRuns:Json[]=taskStatus.data?.tasks||[],jobs:Json[]=jobStatus.data?.jobs||[],flowRuns:Json[]=records.data?.runs||[]
 const machines:Json[]=flows.data?.machines||[],definitions:Json[]=trees.data?.definitions||[],rosTasks:Json[]=ros.data?.tasks||[]
 const task=taskDetail.data,history=flowDetail.data
 const historyEvent=history&&review&&history.id===review.runId?
  history.events?.findIndex((entry:Json,index:number)=>(entry.sequence??index+1)===review.sequence)??-1:-1
 const critical=[flowStatus,taskStatus,deploymentStatus,jobStatus]
 const statusConnected=critical.every(source=>source.ready)
 const lastSeen=Math.min(...critical.map(source=>source.updated))
 const activity=runtimeActivity(session,taskRuns)
 const selectableDefinitions=definitions.filter(item=>!item.draft_id||!definitions.some(other=>other.id===item.draft_id))
 const flowId=machines.some(item=>item.id===chosenFlow)?chosenFlow:activity.flow?.machine_id||
  machines.find(item=>item.id===session?.machine_id)?.id||machines[0]?.id||''
 const treeId=selectableDefinitions.some(item=>item.id===chosenTree)?chosenTree:selectableDefinitions[0]?.id||''
 const kind=tab==='tree'?'tree':'flow',reference=kind==='tree'?treeId:flowId
 const referenceAliases=[reference,...(kind==='tree'?definitions.filter(item=>item.draft_id===reference).map(item=>item.id):[])]
 const hasChoices=(kind==='flow'?machines:selectableDefinitions).length>0
 const currentCatalog=kind==='flow'?flows:trees
 const issues=[
  [flowStatus,'流程状态'],[taskStatus,'任务状态'],[deploymentStatus,'子系统状态'],[jobStatus,'管理作业'],
  [tab==='history'?records:currentCatalog,tab==='history'?'运行记录':kind==='flow'?'状态流程目录':'行为树目录'],
  [ros,'任务目录'],[flowDetail,'流程详情'],[taskDetail,'任务详情']
 ] as const
 const missing=issues.filter(([source])=>source.stale).map(([,label])=>t(label))
 const connectionError=missing.length?t('读取中断，保留上次结果 · {0}',{0:missing.join(' / ')}):''
 async function action(work:()=>Promise<void>){
  if(lock.current)return
  const {signal}=lifecycle.current
  lock.current=true;setBusy(true);setError('');setMessage('')
  try{await work()}catch(cause){if(!signal.aborted)reportError(cause)}
  finally{lock.current=false;if(!signal.aborted)setBusy(false)}
 }
 const remotePreparation=matchingPreparation(jobs,kind,referenceAliases,robotId)
 const observedJob=jobs.find(item=>item.id===preparationJob?.id)
 const localPreparation=preparationJob&&preparationJob.context?.kind===kind&&referenceAliases.includes(preparationJob.context.reference)?
  (observedJob&&Date.parse(observedJob.updated_at)>Date.parse(preparationJob.updated_at)?observedJob:preparationJob):null
 const attempt=preparationAttempt?.kind===kind&&referenceAliases.includes(preparationAttempt.reference)?preparationAttempt:null
 const currentJob=[localPreparation,remotePreparation].filter((job):job is Json=>!!job&&(!attempt||Date.parse(job.started_at)>=Date.parse(attempt.started_at))).sort((a,b)=>(Date.parse(b.started_at)||0)-(Date.parse(a.started_at)||0))[0]||null
 const preparing=launchPhase!==null||!!currentJob&&!terminalJob(currentJob)
 const pendingJob=jobs.find(item=>['prepare_subsystems','stop_subsystems'].includes(item.action)&&item.context?.robot_system_id===robotId&&!terminalJob(item))
 const deploymentBusy=['PREPARING','STARTING','STOPPING'].includes(deployment?.state||'')||!!pendingJob
 const stopping=stopBusy||deployment?.state==='STOPPING'||pendingJob?.action==='stop_subsystems'
 const displayCutoff=stopping?stopStartedAt:currentJob?.started_at||attempt?.started_at
 const staleProgress=!!displayCutoff&&!(Date.parse(deployment?.progress?.started_at)>=Date.parse(displayCutoff))
 const displayedDeployment=staleProgress&&deployment?{...deployment,progress:null}:deployment
 const stopConfirmed=deploymentStatus.ready&&jobStatus.ready&&verifiedStop(deployment,jobs,robotId,stopJobId)
 useEffect(()=>{if(stopConfirmed)setStopJobId('')},[stopConfirmed])
 const systemBusy=['STARTING','STOPPING'].includes(observation?.system.state||'')
 const launchBlocked=activity.blocked||preparing||stopping||deploymentBusy||systemBusy||!currentCatalog.ready||deployment?.state==='UNKNOWN'
 useEffect(()=>{setConfirmed(false)},[robotId,tab,reference,taskId,historyId,statusConnected,configurationReady,launchBlocked,session?.id])
 async function start(){
  if(!confirmed||!statusConnected||launchBlocked||!configurationReady||!reference)return
  const controller=new AbortController(),signal=controller.signal
  launch.current=controller
  setStopJobId('');setStopStartedAt('');resetSelection()
  setPreparationJob(null);setPreparationAttempt({kind,reference,started_at:new Date().toISOString()});setLaunchPhase('prepare')
  let selectedReference=reference
  try{
   if(kind==='tree'&&selectedReference.startsWith('draft_')){
    const draft=await client.request<Json>('/trees/drafts/'+selectedReference,'GET',undefined,signal)
    const frozen=await client.request<Json>('/trees/drafts/'+selectedReference+'/publish','POST',{revision:draft.revision,base_snapshot_id:observation?.system.snapshot_id},signal)
    selectedReference=frozen.id
   }
   await prepareRobot(client,{kind,reference:selectedReference,confirm_safety:confirmed},job=>{
    if(!signal.aborted&&job.action==='prepare_subsystems')setPreparationJob({...job,context:job.context||{kind,reference:selectedReference,robot_system_id:robotId}})
   },{signal,onSubmitting:pending=>{submission.current=pending}})
   signal.throwIfAborted()
   setLaunchPhase('start')
   if(kind==='flow'){
    submission.current=client.request('/state-machines/'+selectedReference+'/start','POST',{mode:'auto',confirm_safety:confirmed},lifecycle.current.signal,120000)
    await submission.current
    signal.throwIfAborted()
    await flowStatus.refresh()
   }else{
    const request='request_'+crypto.randomUUID().replaceAll('-','')
    try{
     const pending=client.request<Json>('/trees/definitions/'+selectedReference+'/start','POST',{request_id:request,confirm_safety:confirmed},lifecycle.current.signal,120000)
     submission.current=pending
     const next=await pending
     if(!signal.aborted)setTaskId(next.task_run_id)
    }catch(cause){
     if(!(cause instanceof ApiError)||cause.kind!=='offline')throw cause
     const found=await client.request<Json>('/tasks/by-request/'+request,'GET',undefined,signal)
     if(!found.found)throw cause
     if(!signal.aborted)setTaskId(found.task.task_run_id)
    }
    await taskStatus.refresh()
   }
   if(!signal.aborted)setMessage(t('运行请求已提交'))
  }catch(cause){if(!signal.aborted)throw cause}
  finally{
   if(launch.current===controller){launch.current=null;submission.current=null;setLaunchPhase(null)}
  }
 }
 // The flow stop endpoint has no run parameter. Recheck before every global
 // flow command and require a new user action if the target changed.
 async function sameFlow(id:string){
  const latest=await flowStatus.refresh()
  if(stopLock.current||lifecycle.current.signal.aborted)return false
  if(!latest?.session||latest.session.id!==id||!active(latest.session.status)||latest.session.status==='STOPPING'){
   setMessage(t(latest?'活动执行已经变化，请核对当前对象后重试':'无法核对活动执行，请刷新后重试'))
   return false
  }
  return true
 }
 // Keep the selected robot and page alive until the server accepts the command
 // Monitoring the accepted job can safely stop when the user leaves
 async function submitControl<T,>(send:()=>Promise<T>){
  const notice=t('正在提交停止请求，请稍后再切换页面')
  const retain=(event:Event)=>{event.preventDefault();setMessage(notice)}
  window.addEventListener('agro:navigate',retain)
  window.addEventListener('beforeunload',retain)
  try{return await send()}
  finally{
   window.removeEventListener('agro:navigate',retain)
   window.removeEventListener('beforeunload',retain)
   setMessage(text=>text===notice?'':text)
  }
 }
 async function cancel(){
  const {signal}=lifecycle.current
  if(activity.flow&&active(activity.flow.status)){
   if(!await sameFlow(activity.flow.id))return
   await client.request('/state-machines/stop','POST',{},signal)
   void flowStatus.refresh()
  }else if(activity.task&&active(activity.task.state)){
   await client.request('/tasks/'+activity.task.task_run_id+'/cancel','POST',{},signal)
   void taskStatus.refresh()
   if(taskId===activity.task.task_run_id)void taskDetail.refresh()
  }else return
  setMessage(t('取消请求已提交，等待设备确认'))
 }
 async function stopAll(){
  if(stopLock.current)return
  const {signal}=lifecycle.current
  stopLock.current=true;setStopStartedAt(new Date().toISOString());setStopBusy(true);setError('');setMessage('');setConfirmed(false)
  try{
   // Do not let Stop overtake a start request whose acceptance is still pending.
   const accepted=await submitControl(async()=>{
    launch.current?.abort()
    await submission.current?.catch(()=>{})
    signal.throwIfAborted()
    return client.request<Json>('/deployment/stop','POST',{},signal)
   })
   setStopJobId(accepted.management_job_id)
   await waitJob(client,accepted.management_job_id,()=>{},signal,300000)
  }catch(cause){if(!signal.aborted)reportError(cause)}
  finally{
   if(!signal.aborted){
    void deploymentStatus.refresh();void jobStatus.refresh();void flowStatus.refresh();void taskStatus.refresh()
    setStopBusy(false)
   }
   stopLock.current=false
  }
 }
 function showActivity(){
  resetSelection()
  if(activity.flow){setFlowId(activity.flow.machine_id);setTab('flow')}
  else if(activity.task){setTab('tree');setTaskId(activity.task.task_run_id)}
  scroll.current?.scrollTo({top:0,behavior:preferredScrollBehavior()})
 }
 function inspectBehavior(behavior:Json){
  setInspected(behavior)
  selectDock('details')
 }
 const selectedSession=session?.machine_id===flowId?session:null
 const flowRunCutoff=kind==='flow'?currentJob?.started_at||attempt?.started_at:undefined
 const previousSession=!!flowRunCutoff&&!(Date.parse(selectedSession?.started_at)>=Date.parse(flowRunCutoff))
 const shownSession=tab==='history'?history:preparing&&!stopping||previousSession?null:selectedSession
 const preparationCancelled=stopConfirmed&&tab!=='history'&&!preparing&&!stopping&&canceledPreparation(currentJob,jobs,displayedDeployment,kind==='tree'?task:selectedSession)
 const failedPreparation=tab!=='history'&&!preparing&&!stopping&&!preparationCancelled&&preparationFailed(currentJob,displayedDeployment,kind==='tree'?task:shownSession,kind,referenceAliases)
 const machine=shownSession?.definition||machines.find(item=>item.id===flowId)||null
 const states:Json[]=machine?.document?.states||[]
 const taskLabels:Record<string,string>={}
 for(const definition of definitions){const doc=definition.document;taskLabels[definition.id]=definition.name||definition.layout?.labels?.[doc?.trees?.[doc.main_tree_id]?.root_id]||doc?.main_tree_id||definition.id}
 for(const entry of rosTasks)taskLabels['ros:'+entry.id]=entry.name
 for(const [ref,entry] of Object.entries(shownSession?.dependencies||{}) as [string,Json][]){taskLabels[ref]=entry.name||entry.document?.main_tree_id||ref}
 let path:string[]=shownSession?.path||[]
 if(tab==='history'&&historyEvent>=0&&history?.events?.[historyEvent]){
  path=[];let id=history.events[historyEvent].target
  for(let depth=0;id&&depth<50;depth++){path.unshift(id);id=states.find(state=>state.id===id)?.parent}
 }
 const selectedState=states.find(item=>item.id===(selected||shownSession?.active))
 const inspectedBehavior=(shownSession?.behaviors||[]).find((item:Json)=>item.id===inspected?.id)||null
 const relevantBehaviors:Json[]=shownSession?.behaviors||[]
 const lastFeedback=[...relevantBehaviors].reverse().find(behavior=>feedbackFields(behavior.feedback).length)
 const artifactRun=(tab==='flow'||tab==='history'&&!showRecords)&&shownSession&&canShowArtifacts(shownSession)?shownSession:null
 const graphAvailable=!!machine&&(tab==='flow'||tab==='history'&&!showRecords&&!!history)
 // The flow owns its child task IDs. Never fall back to a standalone run or a
 // previous invocation of the same tree, even when the current node has no feedback
 const liveTrees=tab==='flow'&&active(shownSession?.status)?relevantBehaviors.filter(item=>
  item.task_run_id&&!item.reference?.startsWith('ros:')&&active(item.status)&&!item.finished_at):[]
 const liveTree=liveTrees.find(item=>item.id===treeFocus?.id)||liveTrees.find(item=>item.state_id===selected&&item.phase==='do')||
  liveTrees.find(item=>item.state_id===selected)||liveTrees.find(item=>item.state_id===shownSession?.active)||liveTrees[0]
 const treeAvailable=tab==='tree'?!!task?.snapshot?.definition:!!liveTree
 const dockScope=[tab,tab==='tree'?taskId:shownSession?.id||machine?.id].join(':')
 const choiceKey=dockScope+(artifactRun?':result':'')
 const defaultPane:DockTab=tab==='tree'&&treeAvailable?'tree':artifactRun?'artifacts':'graph'
 const pane=dockChoice?.scope===choiceKey&&(dockChoice.id!=='tree'||treeAvailable)&&(dockChoice.id!=='details'||inspectedBehavior)&&(dockChoice.id!=='graph'||graphAvailable)?dockChoice.id:defaultPane
 const treeBehavior=pane==='details'&&inspectedBehavior?.task_run_id?inspectedBehavior:liveTree
 const flowTaskId=graphAvailable?treeBehavior?.task_run_id:''
 const flowDetailTask=useRuntimeSource(client,robotId,flowTaskId?'/tasks/'+encodeURIComponent(flowTaskId):'',850,true)
 const child=flowDetailTask.data
 const frozenId=shownSession?.dependencies?.[treeBehavior?.reference]?.id
 const treeTask=child&&child.task_run_id===flowTaskId&&(!child.control_group||child.control_group===shownSession?.id)&&
  (!frozenId||child.snapshot?.definition?.id===frozenId)?child:null
 const treeUnavailable=flowDetailTask.stale||!!child&&!treeTask
 const graphOpen=dockOpen&&pane==='graph'&&graphAvailable
 function selectDock(id:DockTab){setDockOpen(true);setDockChoice({scope:choiceKey,id})}
 function openLiveTree(behavior:Json){
  setTreeFocus(previous=>({id:behavior.id,nonce:(previous?.nonce||0)+1}))
  selectDock('tree')
 }
 function openPhase(stateId:string,phase:'entry'|'do'|'exit'){
  const behavior=liveTrees.find(item=>item.state_id===stateId&&item.phase===phase)
  if(behavior)openLiveTree(behavior)
 }
 function hideDock(){setDockOpen(false);dockToggle.current?.focus({preventScroll:true})}
 const editable=statusConnected&&tab==='flow'&&shownSession&&active(shownSession.status)&&shownSession.status!=='STOPPING'
 function openState(stateId:string){
  void locateStudio({page:'editor',robotId,machineId:machine?.id||shownSession?.machine_id,stateId})
 }
 function locateState(eventIndex=-1){
  const entry=shownSession?.events?.[eventIndex]
  setReview(entry&&shownSession?{runId:shownSession.id,sequence:entry.sequence??eventIndex+1}:null)
  const id=eventIndex<0?shownSession?.active:entry?.target
  setSelected(tab==='history'&&eventIndex>=0?id||'':'')
  selectDock('graph')
  if(!id)return
  setReveal(previous=>({id,nonce:(previous?.nonce||0)+1}))
 }
 function pinState(id:string){
  setSelected(id===shownSession?.active?'':id)
  selectDock('graph')
  setReveal(previous=>({id,nonce:(previous?.nonce||0)+1}))
 }
 function showGraph(index=-1){
  locateState(index)
 }
 useEffect(()=>{setSelected('');setInspected(null);setReview(null);setReveal(undefined);setTreeFocus(undefined)},[shownSession?.id])
 useEffect(()=>{
  if(tab==='flow'&&graphOpen&&!selected&&shownSession?.active&&active(shownSession.status)){
   const id=shownSession.active
   setReveal(previous=>({id,nonce:(previous?.nonce||0)+1}))
  }
 },[graphOpen,tab,selected,shownSession?.active,shownSession?.id])
 const busyStage=stopping||['STOPPING','CANCELING'].includes(activity.status||'')
 const runtimeStatus=!statusConnected?t('运行状态待刷新'):busyStage?t('正在停止'):preparing||deploymentBusy?t('准备执行'):activity.status?t(runtimeStatusNames[activity.status]||activity.status):preparationCancelled?t('准备已取消'):failedPreparation?t('准备失败'):tab==='history'?t('查看历史记录'):t(runtimeStatusNames[(tab==='tree'?task?.state:shownSession?.status)||'']||'尚未运行')
 const canStop=['READY','UNKNOWN'].includes(deployment?.state)||stopBusy||preparing||deploymentBusy||!!deployment?.modules?.length||activity.blocked||!statusConnected
 const subsystemStatus=!deploymentStatus.ready||!jobStatus.ready?t('子系统状态待刷新'):
  stopping?t('正在停止子系统'):deployment?.state==='UNKNOWN'?t('子系统停止状态待确认'):
  deployment?.modules?.some((row:Json)=>row.process?.running===true)?t('子系统仍在运行'):
  stopConfirmed?t('子系统已停止'):stopJobId||deployment?.progress?.phase==='stopped'?t('子系统停止状态待确认'):
  deployment?.state==='FAILED'?t('子系统准备失败'):deploymentBusy?t('准备子系统'):
  !deployment?.modules?.length?t('当前未报告受管子系统'):t('正在核对子系统状态')
 const runName=(run:Json|null)=>run?[run.definition?.name||run.name||run.snapshot?.definition?.name||run.machine_id||run.task_run_id,
  run.sequence!=null?'#'+run.sequence:(run.id||run.task_run_id)?.slice(-8)].filter(Boolean).join(' · '):''
 const viewing=tab==='history'?(showRecords?t('任务执行记录'):runName(history)||t('运行记录')):
  tab==='tree'?runName(task)||taskLabels[treeId]:runName(shownSession)||machine?.name
 const controlled=activity.flow||activity.task
 const plan=launchPhase?preparationAttempt:pendingJob?.context
 const preparingName=plan?.reference&&(plan.kind==='tree'?taskLabels[plan.reference]:machines.find(item=>item.id===plan.reference)?.name)
 const controlName=runName(controlled)||preparingName||plan?.reference
 const showingTarget=activity.flow?tab==='flow'&&shownSession?.id===activity.flow.id:activity.task?tab==='tree'&&activity.task.task_run_id===taskId:false
 const panes:{id:DockTab;label:string;content:React.ReactNode}[]=[]
 if(graphAvailable&&machine)panes.push({id:'graph',label:t('状态图'),content:<section className="runtime-graph-section">
  <div className="runtime-graph-nav">
   <strong>{path.map(id=>states.find(item=>item.id===id)?.label||id).join(' → ')||machine.name}</strong>
   {shownSession?.active&&historyEvent<0&&<button onClick={()=>showGraph()}>{t(tab==='history'?'定位最终状态':selected?'回到当前步骤':'定位当前状态')}</button>}
  </div>
  {tab==='history'&&shownSession&&!active(shownSession.status)&&<EventReview run={shownSession} index={historyEvent} onSelect={locateState}/>}
  <div className="run-flow-view hsm-workbench runtime-flow-graph">
   <HsmCanvas key={shownSession?.id||machine.id} viewKey={'runtime:'+robotId+':'+dockScope}
    readOnly states={states as any} transitions={machine.document.transitions}
    layout={machine.layout?.positions?machine.layout:{...machine.layout,positions:{}}} scope={machine.document.initial}
    selected={selected||shownSession?.active||''} onSelect={id=>{setSelected(id);if(historyEvent>=0&&id!==path.at(-1))setReview(null)}}
    onOpenPhase={openPhase} onMove={()=>{}} onReset={()=>{}} activePath={path} runtime={tab==='history'?null:shownSession}
    viewingHistory={tab==='history'} taskLabels={taskLabels} reveal={reveal}/>
  </div>
  {selectedState&&<div className="runtime-selected-state">
   <strong>{selectedState.label}</strong><button onClick={()=>openState(selectedState.id)}>{t('在编排中打开')}</button>
   <p>{machine.layout?.runtime_view?.states?.[selectedState.id]?.description}</p>
   {(['entry','do','exit'] as const).map(phase=>{
    const behavior=liveTrees.find(item=>item.state_id===selectedState.id&&item.phase===phase)
    return <p key={phase}>{t(phase==='entry'?'进入时':phase==='do'?'状态期间':'离开时')} · {taskLabels[selectedState[phase]]||selectedState[phase]||t('未设置行为')}
     {behavior&&<button className="runtime-tree-link" onClick={()=>openLiveTree(behavior)}>{t('行为树视图')}</button>}
    </p>
   })}
  </div>}
 </section>})
 if(artifactRun)panes.push({id:'artifacts',label:t('运行附件'),content:<RunArtifacts client={client} run={artifactRun}/>})
 function flowTree(behavior:Json,followActive=false){
  if(behavior.task_run_id!==flowTaskId)return null
  return <div className="runtime-tree-pane">
   {followActive&&<div className="runtime-tree-origin"><span>{states.find(state=>state.id===behavior.state_id)?.label||behavior.state_id} · {t(behavior.phase==='entry'?'进入时':behavior.phase==='exit'?'离开时':'状态期间')}</span>
    <strong>{taskLabels[behavior.reference]||behavior.reference}</strong>
   </div>}
   {treeUnavailable&&<p className="runtime-connection-note" role="status">{t('运行状态待刷新')}</p>}
   {treeTask?.snapshot?.definition?.document?<RuntimeTree key={flowTaskId+':'+(followActive?treeFocus?.nonce||0:0)} showSteps followActive={followActive&&active(treeTask.state)} task={treeTask} language={language}/>:!treeUnavailable&&<p role="status">{t(treeTask?'未记录':'正在读取行为树')}</p>}
  </div>
 }
 if(liveTree)panes.push({id:'tree',label:t('行为树视图'),content:flowTree(liveTree,true)})
 if(treeAvailable&&task)panes.push({id:'tree',label:t('行为树视图'),content:<div className="runtime-tree-pane"><RuntimeTree task={task} language={language}/></div>})
 if((graphAvailable||artifactRun)&&inspectedBehavior)panes.push({id:'details',label:t('任务详情'),content:<section key={inspectedBehavior.id} className="runtime-detail">
  <strong>{taskLabels[inspectedBehavior.reference]||inspectedBehavior.reference}</strong>
  {(!inspectedBehavior.task_run_id||feedbackFields(inspectedBehavior.feedback).length>0)&&<Feedback feedback={inspectedBehavior.feedback}/>}
  {inspectedBehavior.error&&<p className="runtime-error">{inspectedBehavior.error.reason||String(inspectedBehavior.error)}</p>}
  {inspectedBehavior.task_run_id&&pane==='details'&&flowTree(inspectedBehavior)}
  <DisclosureCard title={t('任务原始数据')}><pre>{JSON.stringify(inspectedBehavior,null,2)}</pre></DisclosureCard>
 </section>})
 const compact=!!(activity.canCancel||preparing||stopping||deploymentBusy)
 return <div className="run-console runtime-console-v2">
  <header className="run-console-header">
   <nav aria-label={t('运行视图')}>{[['flow','状态流程'],['tree','行为树'],['history','运行记录']].map(([id,label])=>
    <button key={id} aria-current={tab===id?'page':undefined} onClick={()=>{setTab(id as typeof tab);resetSelection();scroll.current?.scrollTo({top:0,behavior:'instant'})}}>
     {id===tab&&<motion.span className="workspace-selection" layoutId="runtime-tab" transition={springs.quick}/>}{t(label)}
    </button>)}</nav>
   <div className="runtime-context">
    <div><small>{t(tab==='history'?'回看':showingTarget?statusConnected?'控制对象':'上次控制对象':'查看')}</small><strong title={viewing}>{viewing||'—'}</strong></div>
    {controlName&&!showingTarget&&<div className="runtime-control-target">
     <small>{t(statusConnected?'控制对象':'上次控制对象')}</small><strong title={controlName}>{controlName}</strong>
    </div>}
    <div>
     <span className={'run-state '+(statusConnected&&(activity.canCancel||preparing)&&!busyStage?'live':'')}>{runtimeStatus}</span>
     <span className="runtime-subsystem-label">{subsystemStatus}</span>
     {!!lastSeen&&<small className="runtime-observed">{t('状态更新 {0}',{0:new Date(lastSeen).toLocaleTimeString()})}</small>}
    </div>
   </div>
   <div className="buttons">
    {activity.blocked&&!showingTarget&&<button onClick={showActivity}>{t('查看活动执行')}</button>}
    {activity.canCancel&&<button data-motion="none" disabled={busy||busyStage} title={t('取消活动任务并保留子系统')} onClick={()=>void action(()=>submitControl(cancel))}><Icon name="stop"/>{t('取消运行')}</button>}
    <button data-motion="none" disabled={stopping||!canStop} onClick={()=>void stopAll()}>{t(stopping?'正在停止':'停止工作流与子系统')}</button>
    {!!panes.length&&<button ref={dockToggle} aria-pressed={dockOpen} title={t('运行对照')} onClick={()=>setDockOpen(!dockOpen)}><Icon name="panel-right"/>{t('运行对照')}</button>}
    {!compact&&<button onClick={()=>onNavigate('editor')}>{t('返回编排')}</button>}
   </div>
   {message&&<span className="runtime-notice" role="status">{message}</span>}
  </header>
  <RuntimeDock panes={panes} current={pane} visible={!!panes.length&&dockOpen} scope={dockScope} onSelect={selectDock} onClose={hideDock}>
  <div ref={scroll} className="runtime-main-scroll" tabIndex={0} aria-label={t('运行内容')}>
   <div className="runtime-workspace">
    {connectionError&&<p className="runtime-connection-note" role="status">{connectionError}</p>}
    {error&&<div className="run-feedback error" role="alert"><span>{error}</span><button aria-label={t('关闭提示')} onClick={()=>setError('')}>×</button></div>}
    {tab!=='history'&&hasChoices&&<div className={'runtime-launch-row'+(compact?' is-compact':'')}>
     <div className="run-launch">
      <label className="field"><span>{t(kind==='flow'?'选择状态流程':'选择行为树')}</span><select aria-label={t(kind==='flow'?'运行状态流程':'运行行为树')} value={reference}
       disabled={busy||launchBlocked} onChange={event=>{
        if(kind==='flow')setFlowId(event.target.value)
        else{setTreeId(event.target.value);setTaskId('')}
        resetSelection();setPreparationJob(null)
       }}>
       {!reference&&<option value="" disabled>{t('请选择')}</option>}
       {(kind==='flow'?machines:selectableDefinitions).map(item=><option key={item.id} value={item.id}>{kind==='flow'?item.name:taskLabels[item.id]}</option>)}
      </select></label>
      {!compact&&<div className="run-launch-actions">
       <label className="toggle"><input type="checkbox" disabled={!statusConnected||busy||launchBlocked||!configurationReady||!reference} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/><span>{t('已确认设备环境安全')}</span></label>
       <button className="primary" disabled={busy||!statusConnected||launchBlocked||!confirmed||!configurationReady||!reference} onClick={()=>void action(start)}><Icon name="play"/>{t('开始运行')}</button>
      </div>}
     </div>
     <DeploymentPanel key={kind+':'+reference} client={client} kind={kind} reference={reference} running={activity.canCancel}
      onReady={setConfigurationReady} managementJob={stopping?null:currentJob} deploymentStatus={displayedDeployment} stopping={stopBusy}
      preparationCancelled={preparationCancelled} compact unavailable={!deploymentStatus.ready||!jobStatus.ready} stopped={stopConfirmed}/>
    </div>}
    {tab!=='history'&&!hasChoices&&currentCatalog.ready&&!shownSession&&!(tab==='tree'&&task)&&<section className="runtime-empty">
     <h2>{t(kind==='flow'?'尚无状态流程':'尚无行为树')}</h2>
     <p>{t('在编排中创建并保存后，返回这里检查配置并运行')}</p>
     <button onClick={()=>onNavigate('editor')}>{t('打开编排')}</button>
    </section>}
    {tab==='history'&&<><div className="runtime-history-heading"><h2>{t('运行记录')}</h2><button onClick={()=>{setShowRecords(!showRecords);setHistoryId('');resetSelection()}}>{t(showRecords?'查看状态流程记录':'查看任务执行记录')}</button></div>{!showRecords&&<DisclosureCard defaultOpen={!history} title={t('选择运行记录')} count={flowRuns.length} summary={history?.definition?.name||t('选择保存的流程执行记录')}><div className="runtime-run-picker">{[...flowRuns].reverse().map(run=><button key={run.id} aria-pressed={historyId===run.id} onClick={()=>selectRecord(run.id)}><strong>{run.name}</strong><span>{t(runtimeStatusNames[run.status]||run.status)} · {run.started_at?new Date(run.started_at).toLocaleString():run.sequence!=null?'#'+run.sequence:run.id.slice(-8)}</span></button>)}</div></DisclosureCard>}</>}
    {tab!=='history'&&!reference&&!(tab==='tree'&&task)?null:tab==='tree'?<>
     <DisclosureCard title={t('最近任务')} count={taskRuns.length} summary={task?.name||t('选择任务查看冻结的执行内容')}><div className="runtime-run-picker">{[...taskRuns].reverse().map(run=><button key={run.task_run_id} aria-pressed={taskId===run.task_run_id} onClick={()=>selectRecord(run.task_run_id)}><strong>{run.name}</strong><span>{t(runtimeStatusNames[run.state]||run.state)}</span></button>)}</div></DisclosureCard>
     <TaskOverview task={(preparing&&!stopping)||failedPreparation||preparationCancelled?null:task} preparing={preparing&&!stopping} stopping={stopping} failedPreparation={failedPreparation} preparationCancelled={preparationCancelled} deployment={displayedDeployment} job={stopping?null:currentJob} now={now}/>
     {task&&<>{!activity.canCancel&&<StopRecovery key={task.task_run_id} client={client} run={task} onRecovered={()=>{void taskDetail.refresh();void taskStatus.refresh();window.dispatchEvent(new Event('agro:ros:refresh'))}}/>}<DisclosureCard title={t('任务原始数据')}><pre>{JSON.stringify(task,null,2)}</pre></DisclosureCard></>}
    </>:tab==='history'&&showRecords?<div className="runtime-records"><Records client={client} observation={observation} language={language} changed={async()=>{}}/></div>:<>
     {tab==='history'&&!history?<div className="runtime-empty"><h2>{t(flowDetail.stale||records.stale?'运行记录待刷新':historyId||!records.ready?'正在读取运行记录':flowRuns.length?'选择一条运行记录':'尚无流程运行记录')}</h2><p>{t('历史视图使用执行时保存的定义与数据')}</p></div>:<>
      <FlowOverview run={preparing&&!stopping&&tab==='flow'?null:shownSession} machine={preparing&&!stopping&&tab==='flow'?machines.find(item=>item.id===flowId):machine} taskLabels={taskLabels} preparing={preparing&&!stopping&&tab==='flow'} stopping={stopping&&tab==='flow'} failedPreparation={failedPreparation} preparationCancelled={preparationCancelled} deployment={tab==='history'?null:displayedDeployment} job={stopping?null:currentJob} now={now} historical={tab==='history'} treeTask={treeUnavailable?null:treeTask} onShowTree={openLiveTree} onInspect={inspectBehavior} onOpenState={openState} onLocate={pinState}/>
      {shownSession&&!activity.canCancel&&<StopRecovery key={shownSession.id} client={client} run={shownSession} onRecovered={()=>{if(tab==='history')void flowDetail.refresh();void flowStatus.refresh();window.dispatchEvent(new Event('agro:ros:refresh'))}}/>}
      {shownSession&&!active(shownSession.status)&&lastFeedback&&<DisclosureCard title={t('最近任务反馈')} summary={taskLabels[lastFeedback.reference]||lastFeedback.reference}>
       <Feedback feedback={lastFeedback.feedback}/>
      </DisclosureCard>}
      {!(preparing&&!stopping&&tab==='flow')&&<FlowBranches run={shownSession} machine={machine}/>}
      {shownSession&&<><RuntimeTimeline key={shownSession.id} run={shownSession} states={states} selectedIndex={historyEvent} onSelect={tab==='history'&&!active(shownSession.status)?showGraph:undefined}/>
       <DisclosureCard defaultOpen={tab==='flow'&&relevantBehaviors.length>0} title={t('行为明细')} count={relevantBehaviors.length} summary={t('每次任务执行的状态、耗时与原始反馈')}><div className="runtime-behavior-list">{relevantBehaviors.map(behavior=><article key={behavior.id}><div><strong>{states.find(item=>item.id===behavior.state_id)?.label||behavior.state_id} · {t(behavior.phase==='entry'?'进入时':behavior.phase==='exit'?'离开时':'状态期间')}</strong><span>{taskLabels[behavior.reference]||behavior.reference}</span><small>{t(runtimeStatusNames[behavior.status]||behavior.status)} · {elapsedText(behavior.started_at,behavior.finished_at||(active(behavior.status)?undefined:behavior.updated_at||''),now,t('未记录时间'))}</small></div><button onClick={()=>inspectBehavior(behavior)}>{t('查看任务详情')}</button></article>)}</div></DisclosureCard>
       {editable&&<DisclosureCard title={t('发送事件')} summary={t('需要人工事件或变量输入时使用')}><div className="runtime-event-controls"><label className="field"><span>{t('事件名称')}</span><input value={event} onChange={e=>setEvent(e.target.value)}/></label><label className="field"><span>{t('事件变量 JSON')}</span><textarea value={variables} onChange={e=>setVariables(e.target.value)} rows={3}/></label><button disabled={!event||busy} onClick={()=>void action(async()=>{if(!await sameFlow(shownSession.id))return;const value=JSON.parse(variables);if(!value||Array.isArray(value)||typeof value!=='object')throw Error(t('变量需要 JSON 对象'));await client.request('/state-machines/event','POST',{event,variables:value});setMessage(t('事件已提交'))})}>{t('发送事件')}</button></div></DisclosureCard>}
       <DisclosureCard title={t(tab==='history'?'结束时的变量':'当前变量')} count={Object.keys(shownSession.variables||{}).length}><pre>{JSON.stringify(shownSession.variables||{},null,2)}</pre></DisclosureCard>
       <DisclosureCard title={t('流程原始数据')} summary={t('查看保存定义、事件与执行上下文')}><pre>{JSON.stringify(shownSession,null,2)}</pre></DisclosureCard>
      </>}
     </>}
    </>}
   </div>
  </div>
  </RuntimeDock>
 </div>
}
function TaskOverview({task,preparing,stopping,failedPreparation,preparationCancelled,deployment,job,now}:{task:Json|null;preparing:boolean;stopping:boolean;failedPreparation:boolean;preparationCancelled:boolean;deployment:Json|null;job:Json|null;now:number}){
 const {t}=useLocale(),operations:Json[]=task?.operations||[],current=operations.filter(item=>active(item.state)||item.state==='UNKNOWN')
 const frozen=task?.snapshot?.definition,taskName=task?.name||frozen?.name||frozen?.task_name||frozen?.document?.main_tree_id
 const operationName=(operation:Json)=>{const node=frozen?.node_mapping?.find((item:Json)=>item.operation_node_id===operation.node_id);return frozen?.layout?.labels?.[node?.editor_id]||node?.editor_id||operation.node_id||operation.operation_id}
 return <section className="runtime-overview"><div className="runtime-summary-heading"><div><small>{t('行为树执行')}</small><h2>{stopping?t('正在停止并确认设备状态'):preparing?t('正在准备工作流'):preparationCancelled?t('准备已取消'):failedPreparation?t('工作流准备失败'):taskName||t('尚未运行')}</h2><p>{preparing?t('检查定义、执行环境与所需模块'):preparationCancelled?t('工作流尚未开始，子系统已停止'):failedPreparation?t('尚未进入工作流执行，请查看失败原因与模块日志'):t('查看当前任务及执行器返回的反馈')}</p></div><span className={'runtime-status'+(failedPreparation?' status-FAILED':'')}>{stopping?t('正在停止'):preparing?t('准备执行'):preparationCancelled?t('准备已取消'):failedPreparation?t('准备失败'):t(runtimeStatusNames[task?.state]||'尚未运行')}</span></div>{(preparing||stopping||failedPreparation)&&<PreparationSummary deployment={deployment} job={job} now={now} stopping={stopping} failed={failedPreparation}/>} {task&&<><div className="runtime-summary-facts"><span>{t('任务耗时')} {elapsedText(task.started_at,task.finished_at||(active(task.state)?undefined:task.updated_at||''),now,t('未记录时间'))}</span>{!active(task.state)&&<span>{t('设备停止')} · {t(task.stop_confirmed?'已确认':'未确认')}</span>}</div>{task.error&&<p className="runtime-error">{task.error.reason||JSON.stringify(task.error)}</p>}{current.map(operation=><article className="runtime-task-card" key={operation.operation_id}><strong>{operationName(operation)}</strong><span>{t(runtimeStatusNames[operation.state]||operation.state)}</span><Feedback feedback={operation.feedback}/></article>)}{!current.length&&<p className="runtime-muted">{t(active(task.state)?'正在等待行为树节点反馈':'本次任务执行已结束')}</p>}</>}</section>
}
