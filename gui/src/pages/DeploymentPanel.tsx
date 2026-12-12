import {useEffect,useRef,useState} from 'react'
import type {ApiClient} from '../api'
import DisclosureCard from '../components/DisclosureCard'
import {useLocale} from '../locale'
import {locateStudio,type StudioLocation} from '../studio-links'
import {ErrorFields,type Json} from './shared'

const preparationPhases:Record<string,string>={checking:'核对启动计划',environment:'加载执行环境',probing:'检查启动入口',start:'启动模块',wait:'等待模块就绪',ready:'所需子系统已就绪',cancel:'正在取消活动任务',confirm_stop:'等待工作流停止确认',stop:'正在停止子系统',stopped:'子系统已停止',failed:'子系统准备失败'}
const deploymentStates:Record<string,string>={STOPPED:'子系统尚未启动',PREPARING:'正在检查依赖',STARTING:'正在启动子系统',READY:'所需子系统已就绪',STOPPING:'正在停止子系统',FAILED:'子系统准备失败',UNKNOWN:'子系统停止待确认'}
const moduleStates:Record<string,string>={STARTING:'正在启动',READY:'已就绪',STOPPING:'正在停止',STOPPED:'已停止',FAILED:'失败',UNKNOWN:'待确认'}
function timestamp(value:unknown){const parsed=typeof value==='number'?(value<1e12?value*1000:value):typeof value==='string'?Date.parse(value):NaN;return Number.isFinite(parsed)?parsed:null}
function clock(value:unknown){const parsed=timestamp(value);return parsed===null?'':new Date(parsed).toLocaleString()}

export default function DeploymentPanel({client,kind,reference,onReady,running=false,managementJob,stopping=false,deploymentStatus,preparationCancelled=false,compact=false,unavailable=false,stopped=false}:{client:ApiClient;kind:string;reference:string;onReady?:(ready:boolean)=>void;running?:boolean;managementJob?:Json|null;stopping?:boolean;deploymentStatus?:Json|null;preparationCancelled?:boolean;compact?:boolean;unavailable?:boolean;stopped?:boolean}){
 const {t}=useLocale(),[report,setReport]=useState<Json|null>(null),[localStatus,setStatus]=useState<Json|null>(null),[error,setError]=useState<unknown>(null),[statusError,setStatusError]=useState<unknown>(null),[logs,setLogs]=useState<Json|null>(null),[loadingLog,setLoadingLog]=useState(false),[checking,setChecking]=useState(false),[open,setOpen]=useState(false),[epoch,setEpoch]=useState(0),[now,setNow]=useState(Date.now())
 const status=deploymentStatus===undefined?localStatus:deploymentStatus,job=managementJob
 const notify=useRef(onReady);notify.current=onReady
 useEffect(()=>{
  setReport(null);setError(null);setLogs(null);notify.current?.(false)
  if(!reference)return
  const controller=new AbortController();setChecking(true)
  void client.request<Json>('/deployment/readiness','POST',{kind,reference},controller.signal,30000).then(value=>{if(!controller.signal.aborted){setReport(value);notify.current?.(value.prepare_ready===true)}}).catch(cause=>{if(!controller.signal.aborted)setError(cause)}).finally(()=>{if(!controller.signal.aborted)setChecking(false)})
  return()=>controller.abort()
 },[client,kind,reference,epoch])
 useEffect(()=>{const refresh=()=>setEpoch(value=>value+1);for(const event of ['agro:environment:changed','agro:modules:changed','agro:ros:refresh','agro:hsm:refresh','agro:trees:refresh'])window.addEventListener(event,refresh);return()=>{for(const event of ['agro:environment:changed','agro:modules:changed','agro:ros:refresh','agro:hsm:refresh','agro:trees:refresh'])window.removeEventListener(event,refresh)}},[])
 useEffect(()=>{if(deploymentStatus!==undefined)return;let alive=true,timer=0;async function read(){try{const value=await client.request<Json>('/deployment/status');if(alive){setStatus(value);setStatusError(null)}}catch(cause){if(alive)setStatusError(cause)}finally{if(alive)timer=window.setTimeout(read,1500)}}void read();return()=>{alive=false;clearTimeout(timer)}},[client,deploymentStatus])
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer)},[])
 async function readLogs(module:Json){setLoadingLog(true);try{const value=await client.request<Json>('/deployment/modules/'+encodeURIComponent(module.id)+'/logs');setLogs({id:module.id,name:module.name,text:value.text||t('暂无启动日志'),read_at:new Date().toISOString()})}catch(cause){setError(cause)}finally{setLoadingLog(false)}}
 const progress=status?.progress,issues=[...(report?.design_issues||[]),...(report?.execution_issues||[])]
 const pending=!!error||report?.prepare_ready===false||issues.length>0||['FAILED','UNKNOWN'].includes(status?.state)
 useEffect(()=>{if(pending)setOpen(true)},[pending])
 const deploymentLabel=unavailable?'子系统状态待刷新':stopped?'子系统已停止':status?.state==='STOPPED'&&progress?.phase==='stopped'?'子系统停止状态待确认':deploymentStates[status?.state]
 const returnTo:StudioLocation={page:'runtime',...(kind==='flow'?{machineId:reference}:{treeId:reference})}
 const configure=(location:StudioLocation)=>locateStudio({...location,returnTo})
 const planned:Json[]=report?.modules||[],actual:Json[]=status?.modules||[],modules=[...planned,...actual.filter(module=>!planned.some(value=>value.id===module.id))]
 const summary=checking?t('正在检查已保存配置'):report?t('{0} · {1}',{0:t(report.offline_ready?'离线定义已通过':'离线定义待补充'),1:t(report.prepare_ready?'启动配置可用':'运行配置待补充')}):t('选择工作流后显示具体缺项')
 const preparing=['PREPARING','STARTING'].includes(status?.state),isStopping=stopping||status?.state==='STOPPING'
 const nextAction=isStopping?'正在停止工作流与子系统，等待退出确认':preparationCancelled?'准备已取消，子系统已停止':preparing?(preparationPhases[progress?.phase]||deploymentStates[status?.state]):running?'工作流正在执行，当前状态与结果见下方运行视图':!reference?'先选择要运行的工作流':checking?'正在核对定义与启动配置，此时不会启动设备':error?'配置读取未完成，可重新查看运行检查':!report?'查看运行检查以确认当前缺项':!report.offline_ready?'先补齐定义与数据对接，再准备运行':!report.prepare_ready?'按缺项前往配置，修正后返回当前工作流':status?.state==='FAILED'?'启动准备未完成，请展开查看原因与模块日志':status?.state==='UNKNOWN'?'子系统停止状态待核对，请先查看运行检查':'点击开始运行后，检查依赖并准备所需模块，再执行工作流'
 const elapsed=(start:unknown,end?:unknown)=>{const begin=timestamp(start),finish=timestamp(end)??now;return begin===null?'':t('{0} 秒',{0:Math.max(0,Math.floor((finish-begin)/1000))})}
 const details=(value:Json,isActive:boolean)=><dl className="deployment-progress-meta">{timestamp(value.started_at)!==null&&<div><dt>{t('开始时间')}</dt><dd>{clock(value.started_at)}</dd></div>}{timestamp(value.started_at)!==null&&<div><dt>{t('已用时间')}</dt><dd>{elapsed(value.started_at,value.finished_at||value.ready_at||value.stopped_at||(!isActive?value.updated_at:undefined))}</dd></div>}{timestamp(value.updated_at)!==null&&<div><dt>{t('最近更新')}</dt><dd>{clock(value.updated_at)}</dd></div>}{timestamp(value.deadline_at)!==null&&<div><dt>{t('等待截止时间')}</dt><dd>{clock(value.deadline_at)}{isActive&&<> · {now<(timestamp(value.deadline_at)??0)?t('剩余 {0} 秒',{0:Math.ceil(((timestamp(value.deadline_at)??now)-now)/1000)}):t('已到等待期限，等待结果确认')}</>}</dd></div>}</dl>
 const showHealth=(health:Json|undefined,waiting=false)=><div className="deployment-health"><p>{t(health?.ready===true?({process:'仅确认进程存活',interfaces:'接口已发现',healthy:'健康条件已满足',oneshot:'初始化已完成'} as Record<string,string>)[health.level]||'健康条件已满足':waiting?'正在等待就绪条件':'尚未检查健康条件')}</p>{Array.isArray(health?.missing)&&health.missing.length>0&&<><strong>{t('尚未满足的条件')}</strong><ul>{health.missing.map((condition:unknown,index:number)=><li key={index}>{typeof condition==='string'?condition:JSON.stringify(condition)}</li>)}</ul></>}{health?.reason&&<p className="error">{health.reason}</p>}</div>
 return <DisclosureCard className={'deployment-plan'+(compact?' is-compact':'')} title={t('运行准备')} open={open} onOpenChange={setOpen} count={issues.length||undefined} summary={<span className="deployment-readiness-summary"><span>{summary}</span>{(!compact||pending)&&<span>{t(unavailable?'子系统状态待刷新':nextAction)}{progress?.current?.name?' · '+progress.current.name:''}</span>}</span>} actions={<button disabled={checking||!reference} onClick={()=>{setOpen(true);setEpoch(value=>value+1)}}>{t(checking?'正在检查配置':'查看运行检查')}</button>} status={unavailable?<span>{t('子系统状态待刷新')}</span>:pending?<span style={{color:'var(--red)'}}>{t('有 {0} 项需要处理',{0:issues.length||1})}</span>:preparationCancelled?<span>{t('准备已取消')}</span>:report&&!compact?<span>{t('配置已通过')}</span>:undefined}>
 <p className="muted">{t('保存保留任务与流程定义，离线检查核对结构和数据对接；开始运行后再确认依赖、实际通信与健康状态')}</p>
 {progress&&<section className="deployment-progress" aria-label={t('准备与停止详情')}><strong>{t(progress.phase==='stopped'||unavailable?deploymentLabel:preparationPhases[progress.phase]||progress.phase||deploymentLabel||'子系统启动计划')}</strong>{progress.current?.name&&<p>{t('当前处理：{0}',{0:progress.current.name})}{progress.current.id&&<small> · {progress.current.id}</small>}</p>}{Number.isFinite(progress.completed)&&Number.isFinite(progress.total)&&progress.total>0&&<p>{t('当前阶段已完成 {0} / {1} 项',{0:progress.completed,1:progress.total})}</p>}{details(progress,preparing||isStopping)}{progress.health&&showHealth(progress.health,preparing)}</section>}
 {job&&<DisclosureCard title={t('管理操作')} summary={t(({prepare_subsystems:'准备子系统',stop_subsystems:'停止工作流与子系统',start:'启动执行系统'} as Record<string,string>)[job.action]||job.action||'管理操作')} status={t(({accepted:'已接受',running:'正在执行',completed:'已完成',failed:'失败',blocked:'已阻止',rolled_back:'已回滚'} as Record<string,string>)[job.phase]||job.phase)}><p>{job.id}</p>{details(job,!['completed','failed','rolled_back','blocked'].includes(job.phase))}{job.error?.reason&&<p className="error">{job.error.reason}</p>}{job.error?.errors?.map((item:Json,index:number)=><p className="error" key={index}>{item.reason}</p>)}</DisclosureCard>}
 {issues.map((issue:Json,index:number)=><div className="list-card" key={index}><div><strong>{t(issue.reason)}</strong>{issue.path&&<small>{issue.path}</small>}</div>{issue.target&&<button onClick={()=>void configure(issue.target as StudioLocation)}>{t('前往配置')}</button>}</div>)}
 {report?.execution_notes?.map((note:Json,index:number)=><div className="list-card" key={'note-'+index}><div><strong>{note.name}</strong><small>{t(note.reason)}</small></div><button onClick={()=>void configure(note.target as StudioLocation)}>{t('查看环境')}</button></div>)}
 {report?.offline_ready&&report?.prepare_ready&&!unavailable&&!running&&!stopping&&<p role="status">{t('已保存配置检查通过，确认设备环境后可开始运行')}</p>}
 {!!report?.tasks?.length&&<div className="runtime-required-tasks">
  <strong>{t('ROS 任务')} · {report.tasks.length}</strong>
  <span>{report.tasks.map((task:Json)=>task.name||task.id).join(' · ')}</span>
 </div>}
 <DisclosureCard title={t('所需启动模块')} count={modules.length} summary={t(deploymentLabel||'子系统启动计划')}>
 {modules.map((module:Json)=>{const measured=actual.find(value=>value.id===module.id);return <DisclosureCard key={module.id} title={module.name} summary={[module.package,module.executable||module.plugin].filter(Boolean).join(' / ')} status={t(moduleStates[measured?.state]||measured?.state||'待启动')}>{measured&&details(measured,['STARTING','STOPPING'].includes(measured.state))}{showHealth(measured?.health,measured?.state==='STARTING')}<div className="buttons"><button onClick={()=>void configure({page:'overview',workspaceId:module.workspace_id,section:'modules'})}>{t('配置此启动模块')}</button><button disabled={loadingLog} onClick={()=>void readLogs(module)}>{t('查看日志')}</button></div></DisclosureCard>})}
 {!modules.length&&<p className="muted">{t('此工作流没有由软件管理的启动模块')}</p>}
 </DisclosureCard>
 {status?.reason&&<p className="error">{status.reason}</p>}{logs&&<DisclosureCard title={t('执行日志')} summary={logs.name} defaultOpen actions={<button disabled={loadingLog} onClick={()=>void readLogs(logs)}>{t(loadingLog?'正在读取日志':'刷新日志')}</button>}><p className="muted">{t('日志读取时间：{0}',{0:clock(logs.read_at)})}</p><pre className="ros-code">{logs.text}</pre></DisclosureCard>}{statusError&&<><p className="error">{t('子系统状态读取失败，显示上次结果')}</p><ErrorFields value={statusError}/></>}<ErrorFields value={error}/></DisclosureCard>
}
