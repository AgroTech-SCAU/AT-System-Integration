import {AnimatePresence, motion} from 'motion/react'
import {AnchoredPopover} from '../components/AnchoredPopover'
import {useStudioCamera, useAnimatedGeometry, isComposingKey} from '../motion'
import {useLocale} from '../locale'
import {useCallback,useEffect,useId,useMemo,useRef,useState,type PointerEvent,type MouseEvent} from 'react'

import {nestedHsmLayout,projectedHsmEdges} from './hsm-layout'
import {guardSummary,routeHsmEdges,roundedRoute} from './hsm-routing'
import DisclosureCard from '../components/DisclosureCard'
import {active} from './runtime-activity'
import {runtimeStatusNames} from './runtime-model'

type State={id:string;label:string;parent?:string;initial?:string;outcome?:'success'|'failure';entry?:string;do?:string;exit?:string}
type Edge={source:string;target:string;event:string;guard?:{operator:string;key?:string;value?:unknown}}
export type HsmLayout={positions:Record<string,[number,number]>;runtime_view?:Record<string,unknown>}
type RuntimeBehavior={state_id:string;phase:string;reference:string;status:string;finished_at?:string|null}
export type HsmCanvasRuntime={status?:string;active?:string|null;behaviors?:RuntimeBehavior[]}
type View={x:number;y:number;scale:number}
type SavedView=View&{size?:{width:number;height:number}}
export type ConnectionIntent={source:string;target:string;anchor:HTMLElement;point?:{parent:string;x:number;y:number};event?:string}
type Side='input'|'output'
type Connection={id:string;side:Side;x:number;y:number;target?:string}
type Drag={kind:'node';id:string;px:number;py:number;moved:boolean;localX:number;localY:number}|{kind:'pan';x:number;y:number;px:number;py:number}|{kind:'connect';id:string;side:Side;px:number;py:number;moved:boolean}
const W=208,H=112
const clamp=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value))

// SVG labels need a width budget in diagram units, including the disclosure and ports
function overviewLabel(value:string,width:number,fontSize:number){
 const chars=Array.from(value)
 let remaining=width/fontSize
 for(let i=0;i<chars.length;i++){
  remaining -= /[a-z0-9 ._:-]/.test(chars[i]) ? .62 : /[A-Z]/.test(chars[i]) ? .8 : 1
  if(remaining<0)return chars.slice(0,Math.max(0,i-1)).join('')+'…'
 }
 return value
}

export function automaticHsmLayout(states:State[],positions:Record<string,[number,number]>={},transitions:Edge[]=[]):HsmLayout{
 const root=states.find(state=>!state.parent)?.id||''
 const nested=nestedHsmLayout(states,root,positions,new Set(),undefined,transitions)
 return {positions:Object.fromEntries(Object.entries(nested.boxes).map(([id,box])=>[id,[box.localX,box.localY]]))}
}

export function hsmConnectionPath(a:{x:number;y:number;width:number},b:{x:number;y:number;width:number},offset=0){
 const x1=a.x+a.width+6,y1=a.y+56,x2=b.x-7,y2=b.y+56
 if(x2-x1>4){const middle=(x1+x2)/2;return {path:`M${x1} ${y1} C${middle} ${y1} ${middle} ${y2} ${x2} ${y2}`,x:middle,y:(y1+y2)/2-11-offset*20}}
 const top=Math.min(a.y,b.y)-34-offset*28
 return {path:`M${x1} ${y1} H${x1+20} Q${x1+32} ${y1} ${x1+32} ${y1-12} V${top+12} Q${x1+32} ${top} ${x1+20} ${top} H${x2-20} Q${x2-32} ${top} ${x2-32} ${top+12} V${y2-12} Q${x2-32} ${y2} ${x2-20} ${y2} H${x2}`,x:(x1+x2)/2,y:top-3}
}

export default function HsmCanvas({states,transitions,layout,selected,viewKey,onSelect,onMove,onReset,scope,reveal,selectedTransition,onSelectTransition,onConnect,pending=false,onCreate,onRename,onEnter,onOpenPhase,onReparent,onCreateIn,onDelete,onDeleteTransition,onMakeInitial,readOnly=false,viewingHistory=false,transitionPreview,activePath=[],runtime,taskLabels={}}:{
 states:State[];transitions:Edge[];layout:HsmLayout;selected:string;scope?:string;selectedTransition?:number|null;activePath?:string[];taskLabels?:Record<string,string>
 onSelect:(id:string)=>void;onMove:(id:string,x:number,y:number)=>void;onReset:(all?:boolean,collapsed?:Set<string>)=>void
 readOnly?:boolean;viewingHistory?:boolean;runtime?:HsmCanvasRuntime|null;transitionPreview?:{exited:string[];retained:string[];entered:string[]}|null
 reveal?:{id:string;nonce:number};viewKey?:string
 onReparent?:(id:string,parent:string)=>void
 onCreateIn?:(parent:string,x?:number,y?:number)=>void;onDelete?:(id:string)=>void;onDeleteTransition?:(index:number)=>void;onMakeInitial?:(id:string)=>void
 onSelectTransition?:(index:number)=>void;onConnect?:(intent:ConnectionIntent)=>boolean;pending?:boolean;onCreate?:(x:number,y:number)=>void;onRename?:(id:string,label:string)=>void;onEnter?:(id:string)=>void;onOpenPhase?:(id:string,phase:'entry'|'do'|'exit')=>void
}){
 const {t}=useLocale()

 const camera=useStudioCamera()
 const svg=useRef<SVGSVGElement>(null),surface=useRef<HTMLDivElement>(null),frame=useRef<number|null>(null),drag=useRef<Drag|null>(null)
 const views=useRef(new Map<string,SavedView>()),space=useRef(false),marker=useId().replaceAll(':',''),renameCanceled=useRef(false)
 const [view,setView]=useState<View>({x:0,y:0,scale:1}),viewRef=useRef(view)
 const compact=!readOnly&&view.scale<.75
 const titleSize=Math.min(23,12/view.scale),summarySize=Math.min(21,11/view.scale)
 const [size,setSize]=useState({width:700,height:400}),[preview,setPreview]=useState<{id:string;x:number;y:number}|null>(null)
 const [connection,setConnection]=useState<Connection|null>(null),[dragging,setDragging]=useState(false)
 useEffect(()=>{if(!pending)setConnection(null)},[pending])
 const [renaming,setRenaming]=useState<string|null>(null),[name,setName]=useState(''),[externalOpen,setExternalOpen]=useState(false),[layoutMenu,setLayoutMenu]=useState(false)
 const layoutAnchor=useRef<HTMLButtonElement>(null)
 const scopeId=scope||states.find(s=>!s.parent)?.id||''
 const viewId=JSON.stringify([viewKey,scopeId])
 const [collapsed,setCollapsed]=useState<Set<string>>(()=>new Set(states.filter(state=>state.parent&&states.some(parent=>parent.id===state.parent&&parent.parent)).map(state=>state.id))),[dropTarget,setDropTarget]=useState('')
 const liveRuntime=!viewingHistory&&active(runtime?.status),currentState=liveRuntime?runtime?.active:null
 const runningBehaviors=liveRuntime?(runtime?.behaviors||[]).filter(item=>['ACCEPTED','RUNNING','CANCELING'].includes(item.status)&&!item.finished_at):[]
 const executingStates=[...new Set([currentState,...runningBehaviors.map(item=>item.state_id)].filter((id):id is string=>!!id))].sort().join('\0')
 const menuAnchor=useRef<HTMLSpanElement>(null),dropAnchor=useRef<HTMLSpanElement>(null)
 const [menu,setMenu]=useState<{x:number;y:number;point:{x:number;y:number};state?:string;edge?:number;parent?:string}|null>(null)
 const nested=useMemo(()=>nestedHsmLayout(states,scopeId,layout.positions,collapsed,preview,transitions),[states,scopeId,layout.positions,collapsed,preview,transitions])
 const geometry=useAnimatedGeometry(nested.boxes,!!preview,scopeId)
 const visible=nested.shown,boxes=Object.fromEntries(Object.entries(nested.boxes).map(([id,box])=>[id,{...box,...geometry[id]}])),visibleIds=new Set(visible.map(state=>state.id))
 const positions=Object.fromEntries(Object.entries(boxes).map(([id,box])=>[id,[box.x,box.y] as [number,number]]))
 const positionRef=useRef(positions);positionRef.current=positions
 const boxRef=useRef(boxes);boxRef.current=boxes
 const projected=projectedHsmEdges(states,transitions,visibleIds)
 const inherited=transitions.flatMap((edge,index)=>edge.source===scopeId&&visibleIds.has(edge.target)?[{index,edge,inherited:true}]:[])
 const shownEdges=[...projected,...inherited].map(item=>({...item,inherited:'inherited' in item&&item.inherited===true}))
 const edgeLabels=new Map(shownEdges.map(({edge,index,inherited})=>{const event=edge.event==='completed'?t('行为完成'):edge.event==='failed'?t('行为失败'):edge.event||t('未命名事件'),fallback=(!edge.guard?.operator||['always','otherwise'].includes(edge.guard.operator))&&transitions.filter(other=>other.source===transitions[index].source&&other.event===edge.event).length>1,condition=fallback?t('其他情况'):guardSummary(edge);return [index,(inherited?t('父层规则')+' · ':'')+event+(condition?' · '+condition:'')]}))
 // Keep full obstacle routing tied to saved geometry; pointer previews only move nearby bends
 const routingLayout=useMemo(()=>nestedHsmLayout(states,scopeId,layout.positions,collapsed,undefined,transitions),[states,scopeId,layout.positions,collapsed,transitions])
 const geometryKey=JSON.stringify(routingLayout.boxes),edgeKey=JSON.stringify(shownEdges),labelKey=JSON.stringify([...edgeLabels])
 const targetRoutes=useMemo(()=>routeHsmEdges(states,shownEdges,routingLayout.boxes,edgeLabels,scopeId),[states,geometryKey,edgeKey,labelKey,scopeId])
 const routeTargets=useMemo(()=>Object.fromEntries(targetRoutes.flatMap(route=>[...route.points.slice(1,-1).map((point,index)=>[route.index+':point:'+index,{...point,width:0,height:0}] as const),[route.index+':label',{x:route.x-route.labelWidth/2,y:route.y-11,width:route.labelWidth,height:22}] as const])),[targetRoutes])
 const routeGeometry=useAnimatedGeometry(routeTargets,!!preview,scopeId+':routes')
 const routedEdges=targetRoutes.map(route=>{
  const item=shownEdges.find(item=>item.index===route.index)!,source=boxes[item.edge.source],target=boxes[item.edge.target],label=routeGeometry[route.index+':label']||routeTargets[route.index+':label']
  const first=route.points[0],last=route.points[route.points.length-1],start=source?{x:source.x+source.width+7,y:source.y+56}:first,end={x:target.x-9,y:target.y+56}
  let points=route.points.map((point,index)=>index===0?start:index===route.points.length-1?end:routeGeometry[route.index+':point:'+(index-1)]||point),labelX=label.x,labelY=label.y
  if(preview){
   const dx=start.x-first.x,dy=start.y-first.y,tx=end.x-last.x,ty=end.y-last.y
   if(Math.abs(dx-tx)<.5&&Math.abs(dy-ty)<.5){points=route.points.map(point=>({x:point.x+dx,y:point.y+dy}));labelX+=dx;labelY+=dy}
   else if(points.length<=4){
    const laneY=Math.abs(start.y-end.y)<40?Math.min(start.y,end.y)-80:(start.y+end.y)/2
    points=[start,{x:start.x+26,y:start.y},{x:start.x+26,y:laneY},{x:end.x-26,y:laneY},{x:end.x-26,y:end.y},end]
   }else{
    points=route.points.map(point=>({...point}));points[0]=start;points[points.length-1]=end
    points[1]={x:route.points[1].x+dx,y:start.y};points[2]={x:points[1].x,y:route.points[2].y}
    const near=points.length-2;points[near]={x:route.points[near].x+tx,y:end.y};points[near-1]={x:points[near].x,y:route.points[near-1].y}
   }
  }
  return {...route,points,path:roundedRoute(points),x:labelX+label.width/2,y:labelY+11,labelWidth:label.width}
 })
 const externalEdges=transitions.map((edge,index)=>({edge,index})).filter(({edge,index})=>(visibleIds.has(edge.source)||visibleIds.has(edge.target)||edge.source===scopeId)&&!shownEdges.some(item=>item.index===index))
 const updateView=useCallback((next:View,direct=false)=>{viewRef.current=next;camera.move(next,direct);setView(next)},[camera])
 const localPoint=(clientX:number,clientY:number)=>{const bounds=surface.current!.getBoundingClientRect();return {x:(clientX-bounds.left-viewRef.current.x)/viewRef.current.scale,y:(clientY-bounds.top-viewRef.current.y)/viewRef.current.scale}}
 const fit=useCallback(()=>{
  const bounds=surface.current?.getBoundingClientRect();if(!bounds?.width||!bounds.height)return
  const nodes=Object.values(nested.boxes)
  if(!nodes.length){updateView({x:0,y:0,scale:1});return}
  const routes=routeHsmEdges(states,shownEdges,nested.boxes,edgeLabels,scopeId)
  const left=Math.min(0,...nodes.map(box=>box.x),...routes.map(route=>route.bounds.left))-36,top=Math.min(0,...nodes.map(box=>box.y),...routes.map(route=>route.bounds.top))-36,right=Math.max(...nodes.map(box=>box.x+box.width+24),...routes.map(route=>route.bounds.right))+36,bottom=Math.max(...nodes.map(box=>box.y+box.height+24),...routes.map(route=>route.bounds.bottom))+36
  const scale=clamp(Math.min((bounds.width-48)/(right-left),(bounds.height-100)/(bottom-top)),.15,1)
  updateView({x:(bounds.width-(right-left)*scale)/2-left*scale,y:(bounds.height-(bottom-top)*scale)/2-top*scale,scale})
 },[nested,states,edgeKey,labelKey,scopeId,updateView])
 const fitRef=useRef(fit);fitRef.current=fit
 const zoomAt=(factor:number,clientX?:number,clientY?:number,direct=false)=>{
  const bounds=surface.current?.getBoundingClientRect();if(!bounds||!visible.length)return
  const x=clientX===undefined?bounds.width/2:clientX-bounds.left,y=clientY===undefined?bounds.height/2:clientY-bounds.top,current=viewRef.current,scale=clamp(current.scale*factor,.15,2.5)
  updateView({x:x-(x-current.x)/current.scale*scale,y:y-(y-current.y)/current.scale*scale,scale},direct)
 }
 useEffect(()=>{
  if(!executingStates)return
  setCollapsed(previous=>{
   const next=new Set(previous)
   for(const id of executingStates.split('\0')){
    let state=states.find(item=>item.id===id)
    for(let depth=0;state?.parent&&depth<states.length;depth++){next.delete(state.parent);state=states.find(item=>item.id===state?.parent)}
   }
   return next.size===previous.size?previous:next
  })
 },[executingStates,scopeId])
 useEffect(()=>{
  const element=surface.current
  if(!element)return
  setRenaming(null);setExternalOpen(false);setLayoutMenu(false);setConnection(null);setMenu(null)
  drag.current=null;setDragging(false);setPreview(null)
  const key='atil.hsm.camera.'+viewId
  let saved=views.current.get(viewId)
  if(viewKey&&!saved)try{
   const prior=JSON.parse(sessionStorage.getItem(key)||'null') as SavedView|null
   if(prior&&[prior.x,prior.y,prior.scale].every(Number.isFinite)&&prior.scale>=.15&&prior.scale<=2.5)saved=prior
  }catch{}
  if(saved)updateView({x:saved.x,y:saved.y,scale:saved.scale},true)
  // The inspector can still be sliding in when a previously hidden canvas is measured
  let initialized=false,previousSize=saved?.size&&Number.isFinite(saved.size.width)&&Number.isFinite(saved.size.height)?saved.size:undefined
  const observer=new ResizeObserver(([entry])=>{
   const {width,height}=entry.contentRect
   if(!width||!height)return
   setSize({width,height})
   if(!initialized&&!saved)fitRef.current()
   if(viewKey&&previousSize&&!drag.current){
    const camera=viewRef.current
    updateView({...camera,x:camera.x+(width-previousSize.width)/2,y:camera.y+(height-previousSize.height)/2},!!saved)
   }
   previousSize={width,height}
   initialized=true
  })
  observer.observe(element)
  return()=>{
   observer.disconnect()
   if(initialized){
    const last={...viewRef.current,size:previousSize}
    views.current.set(viewId,last)
    if(viewKey)try{sessionStorage.setItem(key,JSON.stringify(last))}catch{}
   }
  }
 },[viewId,updateView])
 useEffect(()=>{
  if(!reveal)return
  setCollapsed(previous=>{const next=new Set(previous);let item=states.find(state=>state.id===reveal.id);for(let depth=0;item?.parent&&depth<states.length;depth++){next.delete(item.parent);item=states.find(state=>state.id===item?.parent)}return next})
  let frame=0
  frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>{const box=boxRef.current[reveal.id],bounds=surface.current?.getBoundingClientRect();if(!box||!bounds){fitRef.current();return}const scale=clamp(Math.min(Math.max(camera.current().scale,readOnly?1:0),(bounds.width-72)/box.width,(bounds.height-72)/box.height),.25,1.3);updateView({x:bounds.width/2-(box.x+box.width/2)*scale,y:bounds.height/2-(box.y+box.height/2)*scale,scale})})})
  return()=>cancelAnimationFrame(frame)
 },[reveal?.nonce,reveal?.id,updateView])
 useEffect(()=>{
  const element=surface.current;if(!element)return
  const wheel=(event:WheelEvent)=>{
   if(pending||(event.target as Element).closest('input,[role=menu],.wb-external-menu'))return
   if(!visible.length)return
   event.preventDefault()
   const unit=event.deltaMode===1?16:event.deltaMode===2?element.clientHeight:1
   zoomAt(Math.exp(-clamp(event.deltaY*unit,-150,150)*.0025),event.clientX,event.clientY)
  }
  element.addEventListener('wheel',wheel,{passive:false})
  return()=>element.removeEventListener('wheel',wheel)
 },[updateView,visible.length,pending])
 useEffect(()=>()=>{if(frame.current!==null)cancelAnimationFrame(frame.current)},[])
 const beginRename=(state:State)=>{if(!onRename)return;renameCanceled.current=false;setName(state.label);setRenaming(state.id)}
 const finishRename=()=>{if(renaming&&!renameCanceled.current&&name.trim())onRename?.(renaming,name.trim());setRenaming(null)}
 const capture=(event:PointerEvent)=>{updateView(camera.current(),true);svg.current?.setPointerCapture(event.pointerId);surface.current?.focus({preventScroll:true})}
 const hitNode=(x:number,y:number)=>[...visible].reverse().find(state=>{const box=boxRef.current[state.id];return x>=box.x-14&&x<=box.x+box.width+14&&y>=box.y-8&&y<=box.y+112})
 const completeConnection=(link:Connection,target:string,point?:ConnectionIntent['point'])=>{
  const anchor=dropAnchor.current,box=boxRef.current[target]
  if(!anchor||readOnly||!onConnect||!target&&!point){setConnection(null);return}
  const {x,y,scale}=viewRef.current
  anchor.style.left=(x+(box?box.x+(link.side==='input'?box.width:0):link.x)*scale)+'px'
  anchor.style.top=(y+(box?box.y+56:link.y)*scale)+'px'
  const waiting=onConnect({anchor,point,source:link.side==='output'?link.id:target,target:link.side==='input'?link.id:target})
  setConnection(waiting?{...link,target}:null)
 }
 const nodeDown=(event:PointerEvent<SVGGElement>,state:State)=>{
  if(event.button!==0&&event.button!==1)return
  event.stopPropagation();setMenu(null);capture(event)
  if(connection&&!pending&&event.button===0&&!space.current){completeConnection(connection,state.id);return}
  if(space.current||event.button===1){const v=viewRef.current;drag.current={kind:'pan',x:v.x,y:v.y,px:event.clientX,py:event.clientY};setDragging(true);return}
  onSelect(state.id);if(readOnly)return;const p=localPoint(event.clientX,event.clientY),box=boxRef.current[state.id],parent=boxRef.current[box.parent||''];if(p.y>box.y+43)return
  drag.current={kind:'node',id:state.id,px:p.x,py:p.y,moved:false,localX:box.x-(parent?parent.x+24:0),localY:box.y-(parent?parent.y+132:0)}
 }
 const portDown=(event:PointerEvent<SVGCircleElement>,id:string,side:Side)=>{
  event.stopPropagation();event.preventDefault();if(readOnly||!onConnect||event.button!==0)return
  setMenu(null);capture(event)
  if(connection&&!pending&&connection.side!==side){completeConnection(connection,id);drag.current=null;return}
  const p=localPoint(event.clientX,event.clientY)
  drag.current={kind:'connect',id,side,px:p.x,py:p.y,moved:false};setConnection({id,side,...p})
 }
 const blankDown=(event:PointerEvent<SVGSVGElement>)=>{
  if(event.button!==0&&event.button!==1||!visible.length)return
  setMenu(null);setConnection(null);capture(event);const v=viewRef.current;drag.current={kind:'pan',x:v.x,y:v.y,px:event.clientX,py:event.clientY};setDragging(true)
 }
 const move=(event:PointerEvent<SVGSVGElement>)=>{
  const current=drag.current
  if(pending)return
  if(current?.kind==='pan'){updateView({...viewRef.current,x:current.x+event.clientX-current.px,y:current.y+event.clientY-current.py},true);return}
  const p=localPoint(event.clientX,event.clientY)
  if(current?.kind==='connect'||!current&&connection){const link=current?.kind==='connect'?current:connection!;if(current?.kind==='connect'&&Math.hypot(p.x-current.px,p.y-current.py)>3)current.moved=true;const target=hitNode(p.x,p.y)?.id;setConnection({id:link.id,side:link.side,...p,target});return}
  if(!current||current.kind!=='node')return
  if(Math.abs(p.x-current.px)+Math.abs(p.y-current.py)<3&&!current.moved)return
  current.moved=true
  const next={id:current.id,x:clamp(Math.round(current.localX+p.x-current.px),0,12000),y:clamp(Math.round(current.localY+p.y-current.py),0,12000)}
  const isAncestor=(id:string)=>{let cursor=states.find(s=>s.id===id);for(let i=0;cursor&&i<states.length;i++){if(cursor.id===current.id)return true;cursor=states.find(s=>s.id===cursor?.parent)}return false}
  const target=event.shiftKey?[...visible].reverse().find(state=>{const box=boxRef.current[state.id];return box.expanded&&!isAncestor(state.id)&&p.x>box.x&&p.x<box.x+box.width&&p.y>box.y+132&&p.y<box.y+box.height}):undefined
  setDropTarget(target?.id||'')
  if(frame.current!==null)cancelAnimationFrame(frame.current)
  frame.current=requestAnimationFrame(()=>{frame.current=null;setPreview(next)})
 }
 const finish=(event:PointerEvent<SVGSVGElement>,cancel=false)=>{
  const current=drag.current
  if(frame.current!==null){cancelAnimationFrame(frame.current);frame.current=null}
  if(current&&!cancel){
   const p=localPoint(event.clientX,event.clientY)
   if(current.kind==='node'&&current.moved){if(dropTarget&&onReparent)onReparent(current.id,dropTarget);else onMove(current.id,clamp(Math.round(current.localX+p.x-current.px),0,12000),clamp(Math.round(current.localY+p.y-current.py),0,12000))}
   if(current.kind==='connect'&&current.moved){
    const bounds=surface.current!.getBoundingClientRect(),hit=document.elementFromPoint(event.clientX,event.clientY)
    const inside=event.clientX>=bounds.left&&event.clientX<bounds.right&&event.clientY>=bounds.top&&event.clientY<bounds.bottom
    const target=hitNode(p.x,p.y),link={...current,...p}
    if(!inside||!hit||!svg.current?.contains(hit)||readOnly)setConnection(null)
    else if(target)completeConnection(link,target.id)
    else if(hit.closest('.wb-edge,.wb-node,.wb-initial'))setConnection(null)
    else completeConnection(link,'',creationPoint(p,containingState(p)?.id))
   }
  }
  if(svg.current?.hasPointerCapture(event.pointerId))svg.current.releasePointerCapture(event.pointerId)
  drag.current=null;setPreview(null);if(cancel)setConnection(null);setDragging(false);setDropTarget('')
 }
 const containingState=(point:{x:number;y:number})=>[...visible].reverse().find(state=>{const box=boxes[state.id];return box.expanded&&point.x>box.x+12&&point.x<box.x+box.width-12&&point.y>box.y+156&&point.y<box.y+box.height-12})
 const creationPoint=(point:{x:number;y:number},parentId?:string)=>{
  const parent=parentId?boxes[parentId]:undefined
  return {parent:parentId||scopeId,x:clamp(point.x-(parent?parent.x+24:0)-W/2,0,12000),y:clamp(point.y-(parent?parent.y+132:0)-H/2,parent?40:64,12000)}
 }
 const createAt=(point:{x:number;y:number},parentId?:string)=>{
  const {parent,x,y}=creationPoint(point,parentId)
  if(parentId&&onCreateIn)onCreateIn(parent,x,y)
  else onCreate?.(x,y)
 }
 const showMenu=(event:MouseEvent,state?:string,edge?:number)=>{event.preventDefault();event.stopPropagation();updateView(camera.current(),true);setConnection(null);const bounds=surface.current!.getBoundingClientRect();setMenu({x:event.clientX-bounds.left,y:event.clientY-bounds.top,point:localPoint(event.clientX,event.clientY),state,edge,parent:!state&&edge===undefined?containingState(localPoint(event.clientX,event.clientY))?.id:undefined});if(state)onSelect(state);if(edge!==undefined)onSelectTransition?.(edge)}
 const toggleChildren=(id:string)=>setCollapsed(old=>{const next=new Set(old);next.has(id)?next.delete(id):next.add(id);return next})

 const owner=states.find(s=>s.id===scopeId),initial=owner?.initial&&positions[owner.initial]
 const scopeBehaviors=runningBehaviors.filter(item=>item.state_id===scopeId)
 const scopeWidth=Math.max(320,...Object.values(boxes).map(box=>box.x+box.width+24)),scopeHeight=Math.max(200,...Object.values(boxes).map(box=>box.y+box.height+24))
 const menuState=states.find(state=>state.id===menu?.state)
 const menuAction=(action:()=>void)=>{setMenu(null);action()}
 return <div className="hsm-canvas-shell wb-canvas">
  <div ref={surface} className={'wb-canvas-surface'+(dragging?' is-panning':'')+(connection?' is-connecting':'')} tabIndex={0} aria-label={t("状态编排画布")} onKeyDown={event=>{
   if(event.target instanceof HTMLInputElement||isComposingKey(event))return
   if(event.code==='Space'){space.current=true;event.preventDefault()}
   if(event.key==='0'){event.preventDefault();fit()}
   if(event.key==='+'||event.key==='='){event.preventDefault();zoomAt(1.15)}
   if(event.key==='-'){event.preventDefault();zoomAt(1/1.15)}
   if(event.key==='F2'){event.preventDefault();const state=states.find(s=>s.id===selected);if(state)beginRename(state)}
   if(event.key==='Escape'){if(connection){event.preventDefault();event.stopPropagation()}drag.current=null;setConnection(null);setPreview(null);setDragging(false);setExternalOpen(false);setLayoutMenu(false);setMenu(null)}
  }} onKeyUp={event=>{if(event.code==='Space')space.current=false}} onBlur={()=>{space.current=false}}>
   <svg ref={svg} className="wb-graph" width={size.width} height={size.height} role="group" aria-label={t("{0}的子状态", {0: owner?.label||t("状态机")})} onPointerDown={blankDown} onPointerMove={move} onPointerUp={event=>finish(event)} onPointerCancel={event=>finish(event,true)} onContextMenu={event=>showMenu(event)} onDoubleClick={event=>{event.preventDefault()}}>
    <defs><marker id={marker+'-arrow'} markerUnits="userSpaceOnUse" markerWidth={10/view.scale} markerHeight={10/view.scale} viewBox="0 0 10 10" refX="9" refY="5" orient="auto"><path d="M1 1 L9 5 L1 9 Z"/></marker></defs>
    <motion.g style={{x:camera.x,y:camera.y,scale:camera.scale,originX:0,originY:0,transformBox:"view-box"}}>
     {visible.length>0&&<g className="wb-scope-frame"><rect className="wb-scope-body" x="0" y="0" width={scopeWidth} height={scopeHeight} rx="12"/><text className="wb-scope-title" x="18" y="28">{owner?.label||t("状态机")}</text><text className="wb-scope-kind" x={scopeWidth-16} y="28" textAnchor="end">{owner?.parent?t("复合状态"):t("根状态")} · {t("{0} 个子状态",{0:states.filter(state=>state.parent===scopeId).length})}</text><path d={`M0 42 H${scopeWidth}`}/></g>}
     {visible.filter(state=>boxes[state.id].expanded).map(state=>{const b=boxes[state.id];return <rect x={b.x} y={b.y} width={b.width} height={b.height} key={'background'+state.id} className={'wb-container-bg'+(activePath.includes(state.id)?liveRuntime?' is-live':' is-path':'')} rx="9"/>})}
     {visible.filter(state=>boxes[state.id].expanded&&state.initial&&boxes[state.initial]).map(state=>{const b=boxes[state.initial!];return <g className="wb-initial" key={'initial'+state.id}><circle cx={b.x-17} cy={b.y+56} r="3"/><path d={`M${b.x-13} ${b.y+56} H${b.x-4}`} markerEnd={`url(#${marker}-arrow)`}/></g>})}
     {initial&&<g className="wb-initial" aria-label={t("初始状态")}><circle cx={initial[0]-32} cy={initial[1]+H/2} r="4"/><path d={`M${initial[0]-27} ${initial[1]+H/2} H${initial[0]-5}`} markerEnd={`url(#${marker}-arrow)`}/></g>}
     {routedEdges.map(route=>{
      const {index,path,x:tx,y:ty,labelWidth,inherited}=route,edge=transitions[index],label=edgeLabels.get(index)||'',related=edge.source===selected||edge.target===selected||shownEdges.find(item=>item.index===index)?.edge.source===selected||shownEdges.find(item=>item.index===index)?.edge.target===selected
      // Leave the route and its hit box unchanged when zooming
      const shortLabel=compact&&edge.event==='completed'?label.replace(t('行为完成'),t('完成')):compact&&edge.event==='failed'?label.replace(t('行为失败'),t('失败')):label
      const edgeText=shortLabel.length>47?shortLabel.slice(0,46)+'…':shortLabel
      return <g key={index} className={'wb-edge'+(selectedTransition===index?' is-selected':'')+(related?' is-related':'')+(inherited?' is-inherited':'')} style={{outlineWidth:3/view.scale,outlineOffset:4/view.scale}} role="button" tabIndex={0} aria-label={t("转换 {0} 从 {1} 到 {2}", {0: label, 1: states.find(s=>s.id===edge.source)?.label, 2: states.find(s=>s.id===edge.target)?.label})} onPointerDown={event=>event.stopPropagation()} onContextMenu={event=>showMenu(event,undefined,index)} onClick={event=>{event.stopPropagation();onSelectTransition?.(index)}} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelectTransition?.(index)}}}>
       <title>{label+' · '+(states.find(state=>state.id===edge.source)?.label||edge.source)+' → '+(states.find(state=>state.id===edge.target)?.label||edge.target)}</title>
       <path className="wb-edge-hit" d={path}/><path className="wb-edge-line" vectorEffect="non-scaling-stroke" d={path} markerEnd={`url(#${marker}-arrow)`}/><rect className="wb-edge-label-bg" x={tx-labelWidth/2} y={ty-11} width={labelWidth} height="22" rx="5"/><text x={tx} y={ty+(compact?5:3)} style={compact?{fontSize:17}:undefined} textLength={compact&&(shortLabel.includes(' · ')||!['completed','failed'].includes(edge.event))?labelWidth-8:undefined} lengthAdjust="spacingAndGlyphs" textAnchor="middle">{edgeText}</text>
       {inherited&&<circle className="wb-inherited-origin" cx={route.points[0].x} cy={route.points[0].y} r="4"/>}
      </g>
     })}
     {connection&&(()=>{const anchor=boxes[connection.id],target=connection.target&&boxes[connection.target];if(!anchor)return null;const point={x:connection.x+(connection.side==='input'?-6:7),y:connection.y-56,width:0};const route=connection.side==='output'?hsmConnectionPath(anchor,target||point):hsmConnectionPath(target||point,anchor);return <path className="wb-connection-preview" d={route.path} markerEnd={`url(#${marker}-arrow)`}/>})()}

     {visible.map(state=>{
      const p=positions[state.id],box=boxes[state.id],width=box.width,height=box.height,children=states.filter(s=>s.parent===state.id),onPath=activePath.includes(state.id),live=liveRuntime&&onPath,isCurrent=currentState===state.id,stateBehaviors=runningBehaviors.filter(item=>item.state_id===state.id)
      const references=[state.entry,state.do,state.exit].filter((value):value is string=>!!value)
      const taskName=taskLabels[references[0]]||references[0]
      const summary=state.outcome?t(state.outcome==='success'?'成功终态':'失败终态')
       :children.length||references.length>1?t('行为 {0} · 子状态 {1}',{0:references.length,1:children.length})
       :!taskName?t('未设置'):taskName===state.label?t(state.entry?'进入':state.do?'持续':'退出')+' · '+taskName:taskName
      return <g key={state.id} className={'wb-node'+(compact?' is-compact':'')+(selected===state.id&&selectedTransition==null?' is-selected':'')+(preview?.id===state.id?' is-dragging':'')+(live?' is-live':onPath?' is-path':'')+(isCurrent?' is-current':'')+(stateBehaviors.length?' is-executing':'')+(connection?.target===state.id||dropTarget===state.id?' is-target':'')+(box.expanded?' is-composite':'')+(view.scale<.75?' is-overview':'')+(viewingHistory?' is-history':'')+(transitionPreview?.exited.includes(state.id)?' will-exit':transitionPreview?.entered.includes(state.id)?' will-enter':transitionPreview?.retained.includes(state.id)?' will-retain':'')} transform={`translate(${p[0]} ${p[1]})`} role="button" tabIndex={0} aria-label={t(isCurrent?'当前状态：{0}':live?'活动路径状态：{0}':onPath?'记录中的状态：{0}':"状态 {0}", {0: state.label})} aria-current={isCurrent?'step':undefined} onPointerDown={event=>nodeDown(event,state)} onContextMenu={event=>showMenu(event,state.id)} onDoubleClick={event=>{event.stopPropagation();onEnter?.(state.id)}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();onSelect(state.id);if(children.length)onEnter?.(state.id)}if(event.key==='F2'){event.preventDefault();beginRename(state)}}}>
       <rect className="wb-node-body" width={width} height={height} rx="9"/>{box.expanded&&<rect className="wb-container-handle" width={width} height="112" rx="9"/>}
       {isCurrent&&<g className="wb-node-current-badge" aria-hidden="true" transform="translate(12 -10)"><rect width="70" height="19" rx="4"/><text x="35" y="13" textAnchor="middle">{t('当前状态')}</text></g>}
       <rect className="wb-node-separator" x="12" y="43" width={width-24} height=".6"/>
       <g className="wb-node-glyph" transform="translate(13 13)">{children.length?<><rect width="13" height="13" rx="3"/><path d="M3 5 H10 M3 8 H7"/></>:<rect width="13" height="13" rx="4"/>}</g>
       {renaming===state.id?<foreignObject x="34" y="7" width={width-80} height="32"><input className="wb-node-name-input" autoFocus aria-label={t("状态名称")} maxLength={80} value={name} onChange={event=>setName(event.target.value)} onFocus={event=>event.target.select()} onPointerDown={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} onBlur={finishRename} onKeyDown={event=>{event.stopPropagation();if(isComposingKey(event))return;if(event.key==='Enter'){event.preventDefault();finishRename();surface.current?.focus()}if(event.key==='Escape'){renameCanceled.current=true;setRenaming(null);surface.current?.focus()}}}/></foreignObject>:<text className="wb-node-title" style={view.scale<.75?{fontSize:compact?titleSize:Math.min(18,12/view.scale)}:undefined} x="35" y={compact?29:24}>{compact?overviewLabel(state.label,width-(children.length?70:46),titleSize):state.label.slice(0,12)}</text>}
       {state.outcome&&!compact&&<text className="wb-container-caption" x={width-14} y="37" textAnchor="end">{t(state.outcome==='success'?'成功终态':'失败终态')}</text>}
       {children.length>0&&<g className="wb-node-enter" role="button" aria-label={`${box.expanded?t("折叠"):t("展开")} ${state.label}`} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();toggleChildren(state.id)}} transform={`translate(${width-23} 15)`}><rect x="-6" y="-6" width="22" height="22"/><path d="M2 0 L6 4 L2 8"/></g>}
       {compact?<g className="wb-node-summary" pointerEvents="none"><text x="13" y="84" style={{fontSize:summarySize}}>{overviewLabel(summary,width-26,summarySize)}</text></g>:view.scale<.75&&<g className="wb-node-summary" pointerEvents="none"><text x="13" y="71">{t('行为 {0} · 子状态 {1}',{0:references.length,1:children.length})}</text><text x="13" y="96">{state.do?(taskLabels[state.do]||t('关联行为')).slice(0,20):t('选择状态查看详情')}</text></g>}
       {(['entry','do','exit'] as const).map((phase,index)=>{
        const behavior=stateBehaviors.find(item=>item.phase===phase),phaseLabel=t(phase==='entry'?'进入':phase==='do'?'持续':'退出'),reference=behavior?.reference||state[phase]
        const label=reference?taskLabels[reference]||reference:readOnly?t('未设置'):t('＋ 添加任务')
        const taskStart=compact?(behavior?68:58):behavior?54:45
        const description=behavior?t('当前任务：{0} · {1} · {2}',{0:label,1:phaseLabel,2:t(runtimeStatusNames[behavior.status]||behavior.status)}):t('{0} {1} 的 {2} 行为',{0:readOnly?t('查看'):t('编辑'),1:state.label,2:phase})
        return <g className={'wb-node-behavior'+(behavior?' is-executing':'')} key={phase} role="button" tabIndex={0} aria-label={description} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();onSelect(state.id);onOpenPhase?.(state.id,phase)}} onDoubleClick={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.stopPropagation();onOpenPhase?.(state.id,phase)}}}>
         <title>{behavior?description:label}</title><rect x="8" y={46+index*20} width={width-16} height="20" rx="4"/>{behavior&&<circle className="wb-task-live" cx="15" cy={56+index*20} r="2.5"/>}<text className="wb-node-phase" x={behavior?23:13} y={60+index*20}>{phaseLabel}</text><text className="wb-node-task" style={behavior&&view.scale<.75?{fontSize:Math.min(14,10/view.scale)}:undefined} x={taskStart} y={60+index*20}>{compact?overviewLabel(label,width-taskStart-10,17):label.slice(0,22)}</text>
        </g>
       })}
       {box.expanded&&<><path className="wb-container-divider" d={`M12 120 H${width-12}`}/><text className="wb-container-caption" x="18" y="143">{t("子状态 · ")}{children.length}</text>{!readOnly&&onCreateIn&&<g className="wb-container-add" role="button" tabIndex={0} aria-label={t("在 {0} 中添加子状态",{0:state.label})} onPointerDown={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();onCreateIn(state.id)}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();event.stopPropagation();onCreateIn(state.id)}}}><rect x={width-80} y="127" width="64" height="22" rx="4"/><text x={width-48} y="142" textAnchor="middle">{t("＋ 子状态")}</text></g>}</>}
       {live&&<circle className="wb-node-live" cx={width-13} cy="24" r="3"/>}
       {!readOnly&&<><circle className="wb-port wb-port-input" cx="0" cy="56" r="6" role="button" tabIndex={0} aria-label={t("连接到 {0}",{0:state.label})} onPointerDown={event=>portDown(event,state.id,'input')} onDoubleClick={event=>{event.preventDefault();event.stopPropagation()}} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();if(connection?.side==='output')completeConnection(connection,state.id);else setConnection({id:state.id,side:'input',x:p[0]-40,y:p[1]+56})}}}/>
       {!state.outcome&&<circle className="wb-port wb-port-output" cx={width} cy="56" r="6" role="button" tabIndex={0} aria-label={t("从 {0} 创建转换", {0: state.label})} onPointerDown={event=>portDown(event,state.id,'output')} onDoubleClick={event=>{event.preventDefault();event.stopPropagation()}} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();if(connection?.side==='input')completeConnection(connection,state.id);else setConnection({id:state.id,side:'output',x:p[0]+width+40,y:p[1]+56})}}}/>}</>}
      </g>
     })}
    </motion.g>
   </svg>
   {scopeBehaviors.length>0&&<div className="wb-scope-current-tasks" role="group" aria-label={t('当前任务')}><strong>{owner?.label||t('状态机')}</strong>{scopeBehaviors.map((behavior,index)=><span key={index}>{t(behavior.phase==='entry'?'进入':behavior.phase==='do'?'持续':'退出')} · {taskLabels[behavior.reference]||behavior.reference} · {t(runtimeStatusNames[behavior.status]||behavior.status)}</span>)}</div>}
   {!visible.length&&<div className="wb-canvas-empty"><span className="wb-empty-glyph">＋</span><strong>{t("在这里组织状态")}</strong><span>{t("添加第一个状态，配置进入、期间与离开行为")}</span>{!readOnly&&<button onClick={()=>onCreate?.(80,90)}>{t("添加第一个状态")}</button>}</div>}
   {visible.length>0&&<div className="wb-canvas-tools"><button onClick={()=>zoomAt(1/1.15)} aria-label={t("缩小画布")} title={t("缩小 −")}>−</button><button className="wb-zoom-value" onClick={()=>{const bounds=surface.current?.getBoundingClientRect();if(bounds)zoomAt(1/view.scale)}} title={t("恢复实际大小")}>{Math.round(view.scale*100)}%</button><button onClick={()=>zoomAt(1.15)} aria-label={t("放大画布")} title={t("放大 +")}>＋</button><span/><button onClick={fit} title={t("适合画布 0")}>{t("适合")}</button>{!readOnly&&<><button onClick={()=>{onReset(false,collapsed);requestAnimationFrame(()=>fitRef.current())}} title={t('整理当前层，保留内部排列')}>{t("整理")}</button><button ref={layoutAnchor} aria-label={t('更多整理选项')} aria-expanded={layoutMenu} onClick={()=>setLayoutMenu(!layoutMenu)}>⌄</button></>}</div>}
   <div className="wb-canvas-hint">{readOnly?t("滚轮缩放 · 拖动平移"):connection?t("选择另一状态的连接点 · Esc 取消"):visible.length?t("左键拖动 · 滚轮缩放 · 右键菜单"):''}</div>
   <span ref={dropAnchor} className="wb-context-anchor" tabIndex={-1} onFocus={()=>surface.current?.focus({preventScroll:true})}/>
   <span ref={menuAnchor} className="wb-context-anchor" style={{left:menu?.x||0,top:menu?.y||0}} aria-hidden="true"/>
   <AnimatePresence>{menu&&menuAnchor.current&&<AnchoredPopover anchor={menuAnchor.current} positionKey={`${menu.x}:${menu.y}`} onClose={()=>setMenu(null)} label={t("画布菜单")} role="menu" className="wb-context-menu" align="start">
    {menuState?<><small>{menuState.label}</small>{!readOnly&&<><button role="menuitem" disabled={!!menuState.outcome} onClick={()=>menuAction(()=>onCreateIn?.(menuState.id))}>{t("添加子状态")}</button><button role="menuitem" onClick={()=>menuAction(()=>beginRename(menuState))}>{t("重命名状态")}</button>{menuState.parent&&<button role="menuitem" disabled={states.find(state=>state.id===menuState.parent)?.initial===menuState.id} onClick={()=>menuAction(()=>onMakeInitial?.(menuState.id))}>{t("设为初始子状态")}</button>}</>}{states.some(state=>state.parent===menuState.id)&&<><button role="menuitem" onClick={()=>menuAction(()=>toggleChildren(menuState.id))}>{collapsed.has(menuState.id)?t("展开子状态"):t("折叠子状态")}</button><button role="menuitem" onClick={()=>menuAction(()=>onEnter?.(menuState.id))}>{t("进入子状态")}</button></>}{!readOnly&&onDelete&&menuState.parent&&<button role="menuitem" className="is-danger" onClick={()=>menuAction(()=>onDelete(menuState.id))}>{t("删除状态")}</button>}</>:menu.edge!==undefined?<><button role="menuitem" onClick={()=>menuAction(()=>onSelectTransition?.(menu.edge!))}>{t("编辑转换")}</button>{!readOnly&&onDeleteTransition&&<button role="menuitem" className="is-danger" onClick={()=>menuAction(()=>onDeleteTransition(menu.edge!))}>{t("删除转换")}</button>}</>:<>{!readOnly&&<button role="menuitem" onClick={()=>menuAction(()=>createAt(menu.point,menu.parent))}>{menu.parent?t("添加子状态"):t("添加状态")}</button>}<button role="menuitem" onClick={()=>menuAction(fit)}>{t("适合画布")}</button>{!readOnly&&<><button role="menuitem" onClick={()=>menuAction(()=>{onReset(false,collapsed);requestAnimationFrame(()=>fitRef.current())})}>{t("整理当前层")}</button><button role="menuitem" onClick={()=>menuAction(()=>{onReset(true,collapsed);requestAnimationFrame(()=>fitRef.current())})}>{t('整理全部层级')}</button></>}</>}
   </AnchoredPopover>}</AnimatePresence>
   <AnimatePresence>{layoutMenu&&layoutAnchor.current&&<AnchoredPopover anchor={layoutAnchor.current} onClose={()=>setLayoutMenu(false)} label={t('整理选项')} role="menu" className="wb-context-menu"><button role="menuitem" onClick={()=>{setLayoutMenu(false);onReset(false,collapsed);requestAnimationFrame(()=>fitRef.current())}}>{t('整理当前层')}</button><button role="menuitem" onClick={()=>{setLayoutMenu(false);onReset(true,collapsed);requestAnimationFrame(()=>fitRef.current())}}>{t('整理全部层级')}</button></AnchoredPopover>}</AnimatePresence>
   {externalEdges.length>0&&<div className="wb-external-edges"><button aria-expanded={externalOpen} onClick={()=>setExternalOpen(!externalOpen)}>↗ {t("{0} 条跨层转换",{0:externalEdges.length})}</button>{externalOpen&&<div className="wb-external-menu"><DisclosureCard title={t("跨层转换")} count={externalEdges.length}>{externalEdges.map(({edge,index})=><button key={index} onClick={()=>{onSelectTransition?.(index);setExternalOpen(false)}}><span>{edge.event}</span><small>{states.find(s=>s.id===edge.source)?.label} → {states.find(s=>s.id===edge.target)?.label}</small></button>)}</DisclosureCard></div>}</div>}
  </div>
 </div>
}
