import type {Workspace} from './types'

export type StudioLocation={
 page:Workspace
 workspaceId?:string
 section?:string
 taskId?:string
 draftId?:string
 returnKey?:string
 phase?:'entry'|'do'|'exit'
 stateLabel?:string
 machineId?:string
 stateId?:string
 treeId?:string
 subtreeId?:string
 nodeId?:string
 runId?:string
 field?:string
 robotId?:string
 returnTo?:StudioLocation
}

type LocationRequest=StudioLocation&{respond?:(accepted:boolean)=>void}
export function locateStudio(location:StudioLocation):Promise<boolean>{
 return new Promise(resolve=>window.dispatchEvent(new CustomEvent<LocationRequest>('agro:studio:locate',{detail:{...location,respond:resolve}})))
}
export function rememberStudioLocation(robotId:string,location:StudioLocation){
 sessionStorage.setItem('atil.studio.location.'+robotId+'.'+location.page,JSON.stringify(location))
}
export function peekStudioLocation(robotId:string|undefined,page:Workspace):StudioLocation|null{
 if(!robotId)return null
 const key='atil.studio.location.'+robotId+'.'+page
 try{
  const raw=sessionStorage.getItem(key)
  if(!raw)return null
  const value=JSON.parse(raw)
  return value?.page===page&&(!value.robotId||value.robotId===robotId)?value:null
 }catch{return null}
}
export function takeStudioLocation(robotId:string|undefined,page:Workspace){
 const target=peekStudioLocation(robotId,page)
 if(robotId)sessionStorage.removeItem('atil.studio.location.'+robotId+'.'+page)
 return target
}

// A task and its entry surface own the draft, even when two task names coincide
export function taskReturnKey(location?:StudioLocation|null){
 if(!location?.robotId||!location.returnKey||!['system','editor'].includes(location.page))return null
 const object=location.taskId?'task:'+location.taskId.replace(/^ros:/,''):location.draftId?'draft:'+location.draftId:null
 if(!object)return null
 return 'atil.task.return.'+JSON.stringify([location.robotId,location.page,object,location.returnKey])
}
