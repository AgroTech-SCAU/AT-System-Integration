import {motion,useIsPresent} from 'motion/react'
import {useLayoutEffect,useRef,useState,type ReactNode} from 'react'
import {fade,springs, useStudioReduced} from '../motion'
import {useLocale} from '../locale'

type Props={className:string;label:string;available:number;left?:boolean;children:ReactNode}

export default function ComposerPane({className,label,available,left=false,children}:Props){
 const {t}=useLocale(),present=useIsPresent(),reduced=useStudioReduced()
 const container=available||1040,overlay=container<640,sign=left?1:-1
 const max=Math.floor(Math.min(left?300:510,overlay?container-24:container<888?container-318:container*(left ? .24 : .39)))
 const min=Math.min(max,left?176:276)
 const clamp=(n:number)=>Math.min(max,Math.max(min,Math.round(n)))
 const key='atil.composer.width.'+className
 const [preferred,setPreferred]=useState<number|null>(()=>{
  try{const n=Number(localStorage.getItem(key));if(Number.isFinite(n)&&n>0)return n}catch{}
  return null
 })
 const width=clamp(preferred??(left?218:Math.max(320,container*.30)))
 const [moving,setMoving]=useState(false)
 const drag=useRef<{id:number;x:number;width:number;previous:number|null}|null>(null)
 function persist(next:number|null){
  setPreferred(next)
  try{if(next===null)localStorage.removeItem(key);else localStorage.setItem(key,String(next))}catch{}
 }
 function cancel(){
  if(!drag.current)return
  setPreferred(drag.current.previous);drag.current=null;setMoving(false)
 }
 // Chromium can release capture when the pointer crosses a moving SVG surface
 useLayoutEffect(()=>{
  if(!moving)return
  const move=(event:PointerEvent)=>{
   const start=drag.current
   if(start?.id===event.pointerId)setPreferred(clamp(start.width+sign*(event.clientX-start.x)))
  }
  const finish=(event:PointerEvent)=>{
   const start=drag.current
   if(start?.id!==event.pointerId)return
   if(event.clientX!==start.x)persist(clamp(start.width+sign*(event.clientX-start.x)))
   else setPreferred(start.previous)
   drag.current=null;setMoving(false)
  }
  window.addEventListener('pointermove',move,true)
  window.addEventListener('pointerup',finish,true)
  window.addEventListener('blur',cancel)
  window.addEventListener('pointercancel',cancel,true)
  return()=>{
   window.removeEventListener('pointermove',move,true)
   window.removeEventListener('pointerup',finish,true)
   window.removeEventListener('blur',cancel)
   window.removeEventListener('pointercancel',cancel,true)
  }
 },[moving,max,min])
 return <motion.aside className={className+' composer-pane'+(left?' is-left':' is-right')+(overlay?' is-overlay':'')} aria-label={label} inert={!present}
  initial={{width:0,opacity:0}} animate={{width,opacity:1}} exit={{width:0,opacity:0}}
  transition={moving||reduced?{duration:0}:{...springs.panel,opacity:fade}}>
  <div className="composer-clip"><div className="spatial-panel-content" style={{width}}>{children}</div></div>
  <div role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width}
   className={'composer-grip'+(moving?' is-sizing':'')} tabIndex={0} title={t('拖动调整宽度，双击或 Home 复位')}
   onPointerDown={event=>{
    if(event.button!==0||drag.current)return
    event.preventDefault();event.currentTarget.focus({preventScroll:true});event.currentTarget.setPointerCapture(event.pointerId)
    drag.current={id:event.pointerId,x:event.clientX,width,previous:preferred};setMoving(true)
   }}
   onDoubleClick={()=>persist(null)}
   onKeyDown={event=>{
    if(event.key==='Escape'&&drag.current)cancel()
    else if(event.key==='Home')persist(null)
    else if(event.key==='ArrowLeft'||event.key==='ArrowRight')persist(clamp(width+sign*(event.key==='ArrowLeft'?-1:1)*(event.shiftKey?32:12)))
    else return
    event.preventDefault();event.stopPropagation()
   }}/>
 </motion.aside>
}
