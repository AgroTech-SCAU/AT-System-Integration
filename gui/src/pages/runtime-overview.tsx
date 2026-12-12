import {useState} from 'react'
import DisclosureCard from '../components/DisclosureCard'
import {useLocale} from '../locale'
import {active,flowNeedsReview} from './runtime-activity'
import {elapsedText,feedbackFields,groupedEvents,metricText,runningTreeNodes,runtimeStatusNames,treePathLabel,valueAt} from './runtime-model'
import type {Json} from './shared'

const phaseName=(phase:string)=>phase==='entry'?'进入时':phase==='exit'?'离开时':'状态期间'
const eventName=(event:string)=>event==='completed'?'任务完成':event==='failed'?'任务失败':event==='started'?'开始运行':event
function TreeProgress({task,feedback}:{task:Json|null;feedback:unknown}){
 const {t}=useLocale()
 const nodes=task?runningTreeNodes(task):[]
 if(!task||!nodes.length){
  if(feedbackFields(feedback).length)return <Feedback feedback={feedback}/>
  return <p className="runtime-muted">{t(task&&!active(task.state)?runtimeStatusNames[task.state]||task.state:'正在等待行为树节点反馈')}</p>
 }
 return <>{nodes.map(({path,operation})=><div className="runtime-live-node" key={operation?.operation_id||path}>
  <span>{t('节点')} · <strong>{treePathLabel(task,path)}</strong></span>
  {operation&&<Feedback feedback={operation.feedback??(nodes.length===1?feedback:undefined)}/>}
 </div>)}</>
}

export function FlowOverview({run,machine,taskLabels,treeTask,onShowTree,preparing=false,stopping=false,failedPreparation=false,preparationCancelled=false,job,deployment,now,historical=false,onInspect,onOpenState,onLocate}:{
 run:Json|null;machine?:Json|null;taskLabels:Record<string,string>;preparing?:boolean;stopping?:boolean;failedPreparation?:boolean
 preparationCancelled?:boolean;job?:Json|null;deployment?:Json|null;now:number;historical?:boolean
 treeTask:Json|null;onShowTree:(behavior:Json)=>void
 onInspect:(behavior:Json)=>void;onOpenState:(stateId:string)=>void;onLocate:(stateId:string)=>void
}){
 const {t}=useLocale()
 const states:Json[]=machine?.document?.states||[],state=states.find(item=>item.id===run?.active),view=machine?.layout?.runtime_view||{}
 const running=!!run&&active(run.status),review=!!run&&!running&&flowNeedsReview(run)
 const phase=stopping||run?.status==='STOPPING'?'stop':preparing?'prepare':failedPreparation||preparationCancelled?'result':running?'execute':run?'result':'idle'
 const outcome=run&&['SUCCEEDED','FAILED'].includes(run.status)?view.outcomes?.[run.active]:null
 const behaviors:Json[]=run?.behaviors||[],live=behaviors.filter(item=>active(item.status)||item.status==='UNKNOWN')
 const recent=[...behaviors].reverse()
 const lastFeedback=recent.find(item=>feedbackFields(item.feedback).length)
 const stateLabel=(id:string)=>states.find(item=>item.id===id)?.label||id
 const stopped=['STOPPED','CANCELED'].includes(run?.status),failed=run?.status==='FAILED'
 const failedBehavior=failed||review?recent.find(item=>item.status==='FAILED'||item.status==='UNKNOWN'):null
 const failedOperation=failedBehavior&&run?.operations?.find((item:Json)=>item.operation_id===failedBehavior.operation_id)
 const failureStep=failedBehavior?.state_id||run?.active
 const cause=failedOperation?.error||failedBehavior?.error||run?.error
 const title=phase==='prepare'?t('正在准备工作流'):phase==='stop'?t('正在停止并确认设备状态'):
  preparationCancelled?t('准备已取消'):failedPreparation?t('工作流准备失败'):review?t('本次流程需要核对设备'):
  stopped?t('本次流程已停止'):failed?outcome?.title||t('本次流程执行失败'):
  run?.status==='SUCCEEDED'?outcome?.title||t('本次流程已完成'):view.states?.[state?.id]?.title||state?.label||machine?.name||t('尚未运行')
 const description=phase==='prepare'?t('检查定义、执行环境与所需模块'):phase==='stop'?t('等待活动任务停止确认，随后完成本次停止请求'):
  preparationCancelled?t('工作流尚未开始，子系统已停止'):failedPreparation?t('尚未进入工作流执行，请查看失败原因与模块日志'):
  review?t('执行结果或停止状态待确认，请核对设备后处理停止确认'):stopped?t('停止时状态 · {0}',{0:state?.label||run?.active||t('未记录状态')}):
  failed?outcome?.description:run?.status==='SUCCEEDED'?outcome?.description:view.states?.[state?.id]?.description||
  (running?(live.length?'':t('当前没有执行中的任务，正在等待事件或状态转换')):t('检查配置并开始运行后，在这里查看当前步骤与实际反馈'))
 const end=run?.finished_at||(running?undefined:run?.updated_at||'')
 const steps:string[]=(run?.events||[]).slice(-5).map((event:Json)=>event.target).filter(Boolean)
 if(run?.active&&steps.at(-1)!==run.active)steps.push(run.active)
 const displayFeedback=running&&!preparing&&(live.length>0||!!lastFeedback)
 const context=historical?t(running?'保存的执行记录':'保存的执行记录 · 整轮结果'):
  phase==='result'?t('最近一次执行'):phase==='idle'?t('状态流程'):t('当前执行')
 return <>
  <section className={'runtime-overview'+(review?' needs-review':'')} aria-label={t('运行概览')}>
   {running&&steps.length>1&&<ol className="runtime-path" aria-label={t('最近执行路径')}>
    {steps.map((id,index)=><li key={index}>
     <button aria-current={index===steps.length-1?'step':undefined} title={stateLabel(id)} onClick={()=>onLocate(id)}>{stateLabel(id)}</button>
    </li>)}
   </ol>}
   <div className={'runtime-overview-content'+(displayFeedback?' has-feedback':'')}>
    <div>
     <div className="runtime-summary-heading">
      <div><small>{context}</small><h2>{title}</h2>{description&&<p>{description}</p>}</div>
      <span className={'runtime-status status-'+(failedPreparation?'FAILED':run?.status||phase)}>
       {phase==='stop'?t('正在停止'):preparing?t('准备执行'):preparationCancelled?t('准备已取消'):failedPreparation?t('准备失败'):t(runtimeStatusNames[run?.status]||'尚未运行')}
      </span>
     </div>
     {(failedBehavior||cause)&&<div className="runtime-error">
      {failureStep&&<strong>{stateLabel(failureStep)} · </strong>}
      {typeof cause==='string'?cause:cause?.reason||cause?.message||t('查看任务详情')}
      {failedBehavior?<button onClick={()=>onInspect(failedBehavior)}>{t('查看任务详情')}</button>:
       failureStep&&<button onClick={()=>onLocate(failureStep)}>{t('定位失败状态')}</button>}
     </div>}
     {review&&<p className="runtime-review-note">{t('执行结果或停止状态需要核对，确认前不能开始新的运行')}</p>}
     {!preparing&&!failedPreparation&&run&&<>
      <div className="runtime-summary-facts">
       <span>{t('流程耗时')} <strong>{elapsedText(run.started_at,end,now,t('未记录时间'))}</strong></span>
       {running&&<span>{t('当前步骤耗时')} <strong>{elapsedText(run.state_entered_at,undefined,now,t('未记录时间'))}</strong></span>}
       <span>{t('事件数量')} <strong>{run.events?.length||0}</strong></span>
      </div>
      {(view.badges?.length>0||view.metrics?.length>0)&&<div className="runtime-metrics">
       {[...(view.badges||[]),...(view.metrics||[])].map((spec:Json,index:number)=>
        <div key={index}><span>{spec.label}</span><strong>{metricText(run.variables,spec,t(running?'待提供':'未记录'))}</strong></div>)}
      </div>}
     </>}
    </div>
    {displayFeedback&&<div aria-label={t('当前任务')}>
     {live.map(behavior=><article className="runtime-task-card" key={behavior.id}>
      <div className="runtime-task-heading"><div>
       <small>{stateLabel(behavior.state_id)} · {t(phaseName(behavior.phase))}</small>
       <strong>{taskLabels[behavior.reference]||behavior.reference}</strong>
      </div><span>{t(runtimeStatusNames[behavior.status]||behavior.status)} · {elapsedText(behavior.started_at,behavior.finished_at||(['UNKNOWN'].includes(behavior.status)?behavior.updated_at:undefined),now,t('未记录时间'))}</span></div>
      {!historical&&behavior.task_run_id&&active(behavior.status)?
       <TreeProgress feedback={behavior.feedback} task={treeTask?.task_run_id===behavior.task_run_id?treeTask:null}/>:<Feedback feedback={behavior.feedback}/>}
      {behavior.error&&<p className="runtime-error">{typeof behavior.error==='string'?behavior.error:behavior.error.reason||JSON.stringify(behavior.error)}</p>}
      <div className="buttons">
       {!historical&&behavior.task_run_id&&active(behavior.status)&&!behavior.finished_at&&
        <button className="runtime-tree-link" onClick={()=>onShowTree(behavior)}>{t('行为树视图')}</button>}
       <button onClick={()=>onInspect(behavior)}>{t('查看任务详情')}</button>
       <button onClick={()=>onOpenState(behavior.state_id)}>{t('在编排中打开')}</button>
      </div>
     </article>)}
     {lastFeedback&&!live.includes(lastFeedback)&&<div className="runtime-task-card">
      <small>{t('最近任务反馈')} · {taskLabels[lastFeedback.reference]||lastFeedback.reference}</small>
      <Feedback feedback={lastFeedback.feedback}/>
     </div>}
    </div>}
   </div>
   {(preparing||stopping||failedPreparation)&&<PreparationSummary deployment={deployment} job={job} now={now} stopping={stopping} failed={failedPreparation}/>}
  </section>
  {(run?.attention||[]).map((item:Json)=><section className="runtime-attention" role="alert" key={item.instance_id||item.state_id}><strong>{t('行为失败待处理')}</strong><span>{stateLabel(item.state_id)}</span><p>{item.reason}</p><button onClick={()=>onOpenState(item.state_id)}>{t('定位失败状态')}</button></section>)}
 </>
}
export function FlowBranches({run,machine}:{run:Json|null;machine:Json|null}){
 const {t}=useLocale()
 const states:Json[]=machine?.document?.states||[]
 const branches:Json[]=(machine?.document?.transitions||[]).filter((edge:Json)=>run?.path?.includes(edge.source))
 if(!run||!active(run.status)||!branches.length)return null
 const stateLabel=(id:string)=>states.find(item=>item.id===id)?.label||id
 return <DisclosureCard title={t('后续分支')} summary={t('仅在事件发生且条件满足后进入对应状态')}><ul className="runtime-branches">{branches.map((edge,index)=><li key={index}><strong>{stateLabel(edge.target)}</strong><span>{stateLabel(edge.source)} · {t(eventName(edge.event))}</span><small>{guardText(edge.guard,t)}</small></li>)}</ul></DisclosureCard>
}
function guardText(guard:Json|undefined,t:(text:string)=>string){
 if(!guard||guard.operator==='always')return t('收到事件后允许转换')
 if(guard.operator==='otherwise')return t('其他条件均未满足时转换')
 const names:Record<string,string>={equals:'等于',not_equals:'不等于',greater:'大于',less:'小于'}
 return guard.key+' '+t(names[guard.operator]||guard.operator)+' '+JSON.stringify(guard.value)
}
export function Feedback({feedback}:{feedback:unknown}){
 const {t}=useLocale(),fields=feedbackFields(feedback),labels:Record<string,string>={phase:'执行器阶段',stage:'执行器阶段',message:'执行器反馈',reason:'原因',progress:'任务反馈进度',success:'成功',status_code:'状态码'}
 return fields.length?<dl className="runtime-feedback-fields">{fields.map(([key,value])=><div key={key}><dt>{t(labels[key]||key)}</dt><dd>{String(value)}</dd></div>)}</dl>:<p className="runtime-muted">{t('尚无执行器反馈')}</p>
}
export function PreparationSummary({deployment,job,now,stopping=false,failed=false}:{deployment?:Json|null;job?:Json|null;now:number;stopping?:boolean;failed?:boolean}){
 const {t}=useLocale(),context=job?.context,measured=deployment?.progress,progress=stopping||!context||measured?.kind===context.kind&&measured?.reference===context.reference?measured||{}:{},phases:Record<string,string>={checking:'核对启动计划',environment:'加载执行环境',probing:'检查启动入口',start:'启动模块',wait:'等待模块就绪',ready:'所需子系统已就绪',cancel:'正在取消活动任务',confirm_stop:'等待工作流停止确认',stop:'正在停止子系统',stopped:'子系统已停止',failed:'子系统准备失败'}
 const start=progress.started_at||job?.started_at,end=failed?job?.finished_at||progress.updated_at:undefined,deadline=Date.parse(progress.deadline_at),submitting=!stopping&&!failed&&!progress.phase&&!job,errors=[job?.error?.reason,...(job?.error?.errors||[]).map((item:Json)=>item.reason),failed?deployment?.reason:null].filter((value,index,all)=>value&&all.indexOf(value)===index)
 return <div className="runtime-preparation-summary" role="status"><strong>{t(failed?'子系统准备失败':submitting?'正在提交准备':phases[progress.phase]||(stopping?'正在停止工作流与子系统':'正在准备工作流'))}</strong>{progress.current?.name&&<p>{t('当前处理：{0}',{0:progress.current.name})}</p>}<div className="runtime-summary-facts">{Number.isFinite(progress.completed)&&Number.isFinite(progress.total)&&progress.total>0&&<span>{t('当前阶段已完成 {0} / {1} 项',{0:progress.completed,1:progress.total})}</span>}{start&&<span>{t(stopping?'停止耗时':'准备耗时')} <strong>{elapsedText(start,end,now,t('未记录时间'))}</strong></span>}{Number.isFinite(deadline)&&<span>{t('等待截止时间')} <strong>{new Date(deadline).toLocaleTimeString()}</strong>{!failed&&<> · {now<deadline?t('剩余 {0} 秒',{0:Math.ceil((deadline-now)/1000)}):t('已到等待期限，等待结果确认')}</>}</span>}</div>{progress.health?.missing?.length>0&&<div className="runtime-waiting"><strong>{t('尚未满足的条件')}</strong><ul>{progress.health.missing.map((item:unknown,index:number)=><li key={index}>{typeof item==='string'?item:JSON.stringify(item)}</li>)}</ul></div>}{errors.map((reason,index)=><p className="runtime-error" key={index}>{reason}</p>)}</div>
}
export function RuntimeTimeline({run,states,onSelect,selectedIndex=-1}:{run:Json;states:Json[];selectedIndex?:number;onSelect?:(index:number)=>void}){
 const {t}=useLocale(),[full,setFull]=useState(false),events:Json[]=run.events||[],groups=groupedEvents(events)
 const view=run.definition?.layout?.runtime_view||{},specs:Json[]=[...(view.badges||[]),...(view.metrics||[])]
 const changedMetrics=(event:Json)=>specs.filter(spec=>valueAt(event.changes,spec.path)!==undefined).map(spec=>spec.label+' · '+metricText(event.changes,spec,t('待提供')))
 const label=(id:string)=>states.find(item=>item.id===id)?.label||id||t('流程')
 const row=(event:Json,index:number)=><li key={run.id+':'+(event.sequence??index+1)}><button aria-current={selectedIndex===index?'step':undefined} onClick={()=>onSelect?.(index)} disabled={!onSelect}><span className="runtime-event-index">{event.sequence??index+1}</span><span><strong>{label(event.source)} → {label(event.target)}</strong><small>{t(eventName(event.event||event.type||''))} {event.handled_by&&event.handled_by!==event.source?' · '+t('由 {0} 处理',{0:label(event.handled_by)}):''}</small>{event.reason&&<small>{event.reason}</small>}{changedMetrics(event).map((text,index)=><small key={index}>{text}</small>)}</span><time title={event.timestamp}>{event.timestamp?new Date(event.timestamp).toLocaleTimeString():t('未记录时间')}</time></button></li>
 return <DisclosureCard defaultOpen={!!onSelect} title={t('运行时间线')} count={events.length} summary={t('重复转换已合并，展开可查看每一次事件')}>
  <div className="buttons"><button onClick={()=>setFull(!full)}>{t(full?'合并重复转换':'展开完整记录')}</button></div>
  <ol className="runtime-timeline">{full?events.map(row):groups.map(group=>group.repeats===1?row(group.events[0],group.start):<li key={'group:'+group.start}><details open={selectedIndex>=group.start&&selectedIndex<group.start+group.events.length||undefined}><summary><strong>{t('重复转换 {0} 轮',{0:group.repeats})}</strong><span>{group.events.slice(0,group.length).map(event=>label(event.target)).join(' → ')}</span><small>{t('共 {0} 次事件',{0:group.events.length})}</small><small>{[...new Set(group.events.flatMap(changedMetrics))].slice(-3).join(' · ')}</small></summary><ol>{group.events.map((event,index)=>row(event,group.start+index))}</ol></details></li>)}</ol>
  {!events.length&&<p className="runtime-muted">{t('本次运行尚无状态转换')}</p>}
 </DisclosureCard>
}
