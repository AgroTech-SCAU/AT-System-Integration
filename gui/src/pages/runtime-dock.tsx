import {useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {motion} from 'motion/react'
import {isComposingKey, springs, useStudioReduced} from '../motion'
import {useLocale} from '../locale'
import {Icon} from '../components/Icon'
import './runtime-dock.css'

export type DockTab='graph'|'artifacts'|'details'|'tree'
type Pane={id:DockTab;label:string;content:ReactNode}
type Props={children:ReactNode;panes:Pane[];current:DockTab;onSelect:(id:DockTab)=>void;visible:boolean;onClose:()=>void;scope:string}

export default function RuntimeDock({children,panes,current,onSelect,visible,onClose,scope}:Props){
 const {t}=useLocale(),reduced=useStudioReduced()
 const space=useRef<HTMLDivElement>(null)
 const [bottom,setBottom]=useState(false),[focus,setFocus]=useState('')
 const [size,setSize]=useState({width:0,height:0}),[ratio,setRatio]=useState({width:.395,height:.46})
 useLayoutEffect(()=>{
  const node=space.current!
  const observe=()=>setSize({width:node.clientWidth,height:node.clientHeight})
  observe()
  const observer=new ResizeObserver(observe)
  observer.observe(node)
  return()=>observer.disconnect()
 },[])
 useLayoutEffect(()=>{setFocus('')},[visible,scope])
 const narrow=size.width<810,below=bottom||narrow,key=below?'height':'width'
 const expanded=focus===scope&&visible
 const drag=useRef<{id:number;node:HTMLDivElement;origin:number;initial:number;before:typeof ratio}|null>(null)
 function cancelResize(){
  const start=drag.current
  if(!start)return
  drag.current=null
  if(start.node.hasPointerCapture(start.id))start.node.releasePointerCapture(start.id)
  setRatio(start.before)
 }
 useLayoutEffect(()=>{
  cancelResize()
  window.addEventListener('blur',cancelResize)
  return()=>window.removeEventListener('blur',cancelResize)
 },[key,visible,scope,expanded])
 const extent=Math.max(0,size[key]-33),minimum=Math.min(extent/2,below?160:334)
 const maximum=Math.max(minimum,extent-Math.min(extent/2,below?185:435))
 const clamp=(px:number)=>Math.round(Math.max(minimum,Math.min(maximum,px)))
 const pixels=clamp(extent*ratio[key])
 function resize(px:number){
  if(extent)setRatio(previous=>({...previous,[key]:clamp(px)/extent}))
 }
 function close(){setFocus('');onClose()}
 const moveLabel=t(below?'停靠到右侧':'停靠到底部')
 const expandLabel=t(expanded?'恢复分栏':'放大对照区')
 return <div className={'runtime-stage'+(below?' is-below':'')+(expanded?' is-focused':'')} ref={space}>
  {children}
  {visible&&!expanded&&<div className="runtime-divider" role="separator" tabIndex={0}
   aria-label={t('调整对照区大小')} aria-orientation={below?'horizontal':'vertical'}
   aria-valuemin={Math.round(minimum)} aria-valuemax={Math.round(maximum)} aria-valuenow={pixels}
   onDoubleClick={()=>setRatio({width:.395,height:.46})}
   onPointerDown={e=>{
    if(e.button!==0||drag.current)return
    e.currentTarget.focus({preventScroll:true})
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current={id:e.pointerId,node:e.currentTarget,origin:below?e.clientY:e.clientX,initial:pixels,before:ratio}
   }}
   onPointerMove={e=>{
    const start=drag.current
    if(start?.id===e.pointerId)resize(start.initial+start.origin-(below?e.clientY:e.clientX))
   }}
   onPointerUp={e=>{if(drag.current?.id===e.pointerId)drag.current=null}}
   onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId)cancelResize()}}
   onPointerCancel={e=>{if(drag.current?.id===e.pointerId)cancelResize()}}
   onKeyDown={e=>{
    if(isComposingKey(e))return
    if(e.key==='Escape'&&drag.current)cancelResize()
    else if(e.key==='Home')resize(minimum)
    else if(e.key==='End')resize(maximum)
    else if(e.key===(below?'ArrowUp':'ArrowLeft'))resize(pixels+24)
    else if(e.key===(below?'ArrowDown':'ArrowRight'))resize(pixels-24)
    else return
    e.preventDefault()
   }}/>}
  {!!panes.length&&<motion.aside className="runtime-dock" aria-label={t('运行对照')} inert={!visible}
   hidden={!visible} style={{flexBasis:expanded?'100%':pixels}}
   initial={false} layout={visible&&!narrow?'position':false} layoutDependency={[below,expanded].join(':')}
   transition={reduced?{duration:0}:springs.panel}
   onKeyDown={event=>{if(event.key==='Escape'&&!isComposingKey(event)&&!event.defaultPrevented&&!(event.target as HTMLElement).closest('dialog,input,textarea,[role=menu]')){event.stopPropagation();if(expanded)setFocus('');else close()}}}>
   <header className="runtime-dock-head">
    <div role="group" aria-label={t('对照内容')}>
     {panes.map(pane=><button key={pane.id} aria-pressed={current===pane.id} onClick={()=>onSelect(pane.id)}>
      {current===pane.id&&<motion.span layoutId="runtime-dock-selection" transition={springs.quick}/>}
      {pane.label}
     </button>)}
    </div>
    {!narrow&&!expanded&&<button title={moveLabel} aria-label={moveLabel} onClick={()=>setBottom(!bottom)}><span className={below?'':'rotate'}><Icon name="panel-right"/></span></button>}
    <button title={expandLabel} aria-label={expandLabel} onClick={()=>setFocus(expanded?'':scope)}><Icon name={expanded?'fit':'focus'}/></button>
    <button title={t('隐藏对照区')} aria-label={t('隐藏对照区')} onClick={close}><Icon name="x"/></button>
   </header>
   {panes.map(pane=><div key={scope+':'+pane.id} className={'runtime-pane pane-'+pane.id} hidden={current!==pane.id}>{pane.content}</div>)}
  </motion.aside>}
 </div>
}
