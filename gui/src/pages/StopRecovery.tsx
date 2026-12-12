import {useEffect,useRef,useState} from 'react'
import type {ApiClient} from '../api'
import {useLocale} from '../locale'
import {active,unresolvedStop} from './runtime-activity'
import {ErrorFields,type Json} from './shared'

type Props={client:ApiClient;run:Json;onRecovered:(run:Json)=>void}

function OperationReview({operation,label,busy,onReview}:{
 operation:Json;label:string;busy:boolean;onReview:(evidence:Json)=>Promise<void>
}){
 const {t}=useLocale()
 const [reviewed,setReviewed]=useState(false),[note,setNote]=useState(''),[service,setService]=useState('')
 const [error,setError]=useState<unknown>(null)
 const previous=operation.previous_session===true
 async function review(){
  setError(null)
  try{
   await onReview({previous_executor_stopped:previous&&reviewed,note:previous?note.trim():'',service:service.trim()})
  }catch(cause){setError(cause)}
 }
 return <fieldset className="runtime-operation-review" disabled={busy}>
  <legend>{label}</legend>
  <code>{operation.operation_id}</code>
  {operation.error?.reason&&<p>{operation.error.reason}</p>}
  {previous&&<>
   <label className="toggle"><input type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>{t('已核对旧执行进程停止且不会继续派发命令')}</label>
   <label className="field"><span>{t('核对依据')}</span><textarea maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label>
  </>}
  <label className="field"><span>{t('设备停止核对服务')}</span><input value={service} onChange={e=>setService(e.target.value)} placeholder="/device/confirm_stopped"/></label>
  <button disabled={previous&&(!reviewed||note.trim().length<4)} onClick={()=>void review()}>{t('核对设备停止状态')} · {label}</button>
  <ErrorFields value={error}/>
 </fieldset>
}

export default function StopRecovery({client,run,onRecovered}:Props){
 const {t}=useLocale()
 const [busy,setBusy]=useState(false),request=useRef<AbortController|null>(null)
 const identity=run.id||run.task_run_id
 useEffect(()=>{
  setBusy(false)
  return()=>{request.current?.abort();request.current=null}
 },[identity,client])
 if(active(run.status)||active(run.state))return null
 const operations=(run.operations||[]).filter((item:Json)=>item.operation_id?.startsWith('rosop_')&&unresolvedStop(item))
 if(!operations.length)return null
 async function recover(id:string,evidence:Json){
  if(request.current)return
  const controller=new AbortController(),signal=controller.signal
  request.current=controller;setBusy(true)
  try{
   await client.request('/ros/operations/'+encodeURIComponent(id)+'/confirm-stop','POST',evidence,signal)
   const path=run.id?'/studio/flow-runs/':'/tasks/'
   const updated=await client.request<Json>(path+encodeURIComponent(identity),'GET',undefined,signal)
   if(!signal.aborted)onRecovered(updated)
  }catch(error){
   if(!signal.aborted)throw error
  }finally{
   if(request.current===controller){request.current=null;setBusy(false)}
  }
 }
 return <section className="ros-stop-message">
  <strong>{t('设备停止尚未确认')}</strong>
  <p>{t('按任务配置核对动作终态与停止反馈，确认后才解除资源占用')}</p>
  <p>{t('服务必须确认没有活动目标且设备已停止，留空使用任务已配置的核对服务')}</p>
  {operations.map((item:Json,index:number)=>{
   const behavior=run.behaviors?.find((entry:Json)=>entry.operation_id===item.operation_id)
   const label=run.dependencies?.[behavior?.reference]?.name||item.node_id||item.capability_id||t('操作 {0}',{0:index+1})
   return <OperationReview key={JSON.stringify([identity,item.operation_id,item.previous_session])}
    operation={item} label={label} busy={busy} onReview={evidence=>recover(item.operation_id,evidence)}/>
  })}
  {busy&&<p role="status">{t('正在核对停止状态')}</p>}
 </section>
}
