import {useEffect,useRef,useState} from 'react'
import type {ApiClient} from '../api'
import {active} from './runtime-activity'
import type {Json} from './shared'

type Reading={client:ApiClient;robotId?:string;path:string;data:Json|null;updated:number;error:unknown}

const lists:Record<string,string>={
 '/state-machines':'machines','/trees/behaviors':'definitions','/ros/tasks':'tasks',
 '/studio/task-runs':'tasks','/studio/flow-runs':'runs','/management/jobs':'jobs','/deployment/status':'modules'
}
function belongsToSource(data:Json,path:string,robotId?:string){
 if(!data||lists[path]&&!Array.isArray(data[lists[path]]))return false
 const record=path==='/state-machines/status'?data.session:data
 if(robotId&&record?.robot_system_id&&record.robot_system_id!==robotId)return false
 if(path==='/state-machines/status')return record===null||!!record?.id&&typeof record.status==='string'
 if(path==='/deployment/status')return typeof record.state==='string'
 if(path.startsWith('/studio/flow-runs/'))return path==='/studio/flow-runs/'+encodeURIComponent(record.id)
 if(path.startsWith('/tasks/'))return path==='/tasks/'+encodeURIComponent(record.task_run_id)
 return true
}

// Each source owns its request, retry and last good value. A foreground refresh
// supersedes a slow poll, even if the transport ignores the cancellation.
export function useRuntimeSource(client:ApiClient,robotId:string|undefined,path:string,interval=1200,detail=false){
 const [reading,setReading]=useState<Reading>()
 const request=useRef<()=>Promise<Json|null>>(async()=>null)
 useEffect(()=>{
  if(!path)return
  let stopped=false,timer=0,serial=0,controller:AbortController|undefined
  const read=async()=>{
   if(stopped)return null
   window.clearTimeout(timer)
   controller?.abort()
   controller=new AbortController()
   const token=++serial
   let poll=true
   try{
    const data=await client.request<Json>(path,'GET',undefined,controller.signal)
    if(stopped||token!==serial)return null
    if(!belongsToSource(data,path,robotId))throw new Error('Unexpected runtime response')
    setReading({client,robotId,path,data,updated:Date.now(),error:null})
    poll=!detail||active(data.state||data.status)
    return data
   }catch(error){
    if(!stopped&&token===serial)setReading(previous=>
     previous?.client===client&&previous.robotId===robotId&&previous.path===path?
      {...previous,error}:{client,robotId,path,data:null,updated:0,error})
    return null
   }finally{
    if(poll&&!stopped&&token===serial)timer=window.setTimeout(read,interval)
   }
  }
  request.current=read
  void read()
  return()=>{stopped=true;controller?.abort();window.clearTimeout(timer)}
 },[client,robotId,path,interval,detail])
 const current=reading?.client===client&&reading.robotId===robotId&&reading.path===path?reading:null
 const data=current?.data||null,updated=current?.updated||0
 const polling=!detail||active(data?.state||data?.status)
 const stale=!!current?.error||!!updated&&polling&&Date.now()-updated>interval*3
 return {data,updated,error:current?.error,stale,ready:!!data&&!stale,refresh:()=>request.current()}
}
