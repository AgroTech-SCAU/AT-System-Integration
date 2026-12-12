export type Endpoint={name:string;types:string[];kind:'topic'|'service'|'action'}
export type Connection={domain_id:number;namespace:string;use_sim_time?:boolean}
export type Graph={connection?:Connection;topics:Endpoint[];services:Endpoint[];actions:Endpoint[];connected:boolean;observedAt?:number}
export const withinScope=(a?:Connection|null,b?:Connection|null)=>!!a&&!!b&&a.domain_id===b.domain_id&&a.namespace===b.namespace
export function endpointsOf(graph:Graph|null):Endpoint[]{
 if(!graph)return []
 return [
  ...(graph.actions||[]).map(item=>({...item,kind:'action' as const})),
  ...(graph.services||[]).map(item=>({...item,kind:'service' as const})),
  ...(graph.topics||[]).map(item=>({...item,kind:'topic' as const}))
 ]
}

export function publishObservation(key:string,graph:Graph){
 try{localStorage.setItem(key,JSON.stringify(graph))}catch{}
 window.dispatchEvent(new CustomEvent('agro:ros:discovered',{detail:{key,graph}}))
}
