import {useCallback, useEffect, useLayoutEffect, useMemo, useSyncExternalStore, useRef, useState, type ReactNode} from 'react'
import {animate, MotionConfig, motion, motionValue, useIsPresent, useMotionValue, useSpring, type Transition, type HTMLMotionProps} from 'motion/react'

// SerialArm-Core uses a critically damped response for both controls and panels
const response=(stiffness:number,mass=1)=>({
 type:'spring' as const,stiffness,mass,damping:2*Math.sqrt(stiffness*mass),restDelta:.001,restSpeed:.01
})
export const springs = {
  panel: response(560),
  quick: response(900,.7),
  spatial: response(420),
  canvas: {type: 'spring', stiffness: 480, damping: 44, mass: 1},
} satisfies Record<string, Transition>
export const fade = {duration: .14, ease: [.2, 0, .2, 1]} satisfies Transition

const preference=matchMedia('(prefers-reduced-motion: reduce)')
const subscribe=(notify:()=>void)=>{
 preference.addEventListener('change',notify)
 return()=>preference.removeEventListener('change',notify)
}
export const useStudioReduced=()=>useSyncExternalStore(subscribe,()=>preference.matches)

export function StudioMotion({children}: {children: ReactNode}) {
  const reduced=useStudioReduced()
  useEffect(() => {
    if(reduced)return
    let pressed: HTMLElement | null = null
    const channels=new Map<HTMLElement,ReturnType<typeof motionValue<number>>>()
    // Animate the individual scale so we never replace the layout or drag transform
    function respond(node:HTMLElement,target:number){
      let channel=channels.get(node)
      if(!channel){
        channel=motionValue(1)
        channel.on('change',value=>{node.style.scale=String(Math.min(1,Math.max(.97,value)))})
        channels.set(node,channel)
      }
      const value=channel
      void animate(value,target,{...springs.quick,velocity:value.getVelocity(),onComplete:()=>{
        if(target===1&&value.get()===1&&channels.get(node)===value){
          node.style.removeProperty('scale')
          channels.delete(node);value.destroy()
        }
      }})
    }
    function release(){
      if(pressed)respond(pressed,1)
      pressed=null
    }
    function press(event:PointerEvent|KeyboardEvent){
      if(event instanceof PointerEvent&&event.button!==0)return
      if(event instanceof KeyboardEvent&&(event.repeat||isComposingKey(event)||![' ','Enter'].includes(event.key)))return
      const target=event.target instanceof Element?event.target.closest<HTMLElement>('button,label:has(input[type=checkbox]),label:has(input[type=radio])'):null
      if(!target||target.closest('[inert],[hidden],.window-controls,.run-console-header .buttons,.run-launch-actions')||
         target.matches(':disabled,.danger,.title-button,[data-motion=none],[data-layout-action],:has(input:disabled)'))return
      if(event instanceof KeyboardEvent&&event.target!==target)return
      release()
      pressed=target
      respond(target,target.clientWidth>160?.993:.985)
    }
    const keyUp=(event:KeyboardEvent)=>{if([' ','Enter'].includes(event.key))release()}
    document.addEventListener('pointerdown',press,true)
    document.addEventListener('pointerup',release,true)
    document.addEventListener('pointercancel',release,true)
    document.addEventListener('keydown',press,true)
    document.addEventListener('keyup',keyUp,true)
    window.addEventListener('blur',release)
    return()=>{
      document.removeEventListener('pointerdown',press,true)
      document.removeEventListener('pointerup',release,true)
      document.removeEventListener('pointercancel',release,true)
      document.removeEventListener('keydown',press,true)
      document.removeEventListener('keyup',keyUp,true)
      window.removeEventListener('blur',release)
      for(const [node,value] of channels){node.style.removeProperty('scale');value.destroy()}
    }
  },[reduced])
  return <MotionConfig reducedMotion={reduced?'always':'never'} transition={reduced?{duration:0}:springs.panel}>{children}</MotionConfig>
}

// A repeated navigation retargets the progress already on screen, without a flash
export function useContentArrival(key:string){
 const root=useRef<HTMLDivElement>(null)
 const progress=useMotionValue(1),reduced=useStudioReduced()
 const previous=useRef(key)
 useLayoutEffect(()=>{
  const element=root.current
  if(!element)return
  const changed=previous.current!==key
  previous.current=key
  if(reduced||!changed){progress.jump(1);return}
  if(progress.get()>=.9)progress.jump(0)
  function paint(value:number){
   element!.style.setProperty('--studio-entry',String(value))
  }
  paint(progress.get())
  element.dataset.arriving='true'
  const unsubscribe=progress.on('change',paint)
  const clear=()=>{
   unsubscribe()
   delete element.dataset.arriving
   element.style.removeProperty('--studio-entry')
  }
  const control=animate(progress,1,{...springs.panel,velocity:progress.getVelocity(),onComplete:clear})
  return()=>{control.stop();clear()}
 },[key,reduced,progress])
 return root
}

type Camera = {x: number; y: number; scale: number}
export function useStudioCamera() {
  const x = useSpring(0, springs.canvas), y = useSpring(0, springs.canvas), scale = useSpring(1, springs.canvas)
  const reduced = useStudioReduced(), initialized = useRef(false)
  const move = useCallback((next: Camera, direct = false) => {
    const immediate = direct || reduced || !initialized.current
    initialized.current = true
    for (const [value, target] of [[x, next.x], [y, next.y], [scale, next.scale]] as const) {
      if (immediate) value.jump(target)
      else value.set(target)
    }
  }, [x, y, scale, reduced])
  return useMemo(() => ({x, y, scale, move, current: () => ({x: x.get(), y: y.get(), scale: scale.get()})}), [x, y, scale, move])
}

type Box = {x: number; y: number; width: number; height: number}
// A single frame updates nodes, containers and wires together during layout changes
export function useAnimatedGeometry(targets: Record<string, Box>, direct: boolean, namespace: string) {
  const reduced = useStudioReduced()
  const cache = useRef(new Map<string, {values: ReturnType<typeof motionValue<number>>[]; stops: (() => void)[]}>())
  const frame = useRef<number | null>(null), scope = useRef(namespace), latest = useRef(targets), immediate = useRef(direct)
  const [drawn, setDrawn] = useState(targets)
  latest.current = targets; immediate.current = direct || !!reduced
  const signature = JSON.stringify(targets)
  useLayoutEffect(() => {
    const render = () => {
      frame.current = null
      const next: Record<string, Box> = {}
      for (const [id, box] of Object.entries(latest.current)) {
        const entry = cache.current.get(id)
        next[id] = entry ? {x: entry.values[0].get(), y: entry.values[1].get(), width: entry.values[2].get(), height: entry.values[3].get()} : box
      }
      setDrawn(next)
    }
    const schedule = () => {if (!immediate.current && frame.current === null) frame.current = requestAnimationFrame(render)}
    const reset = scope.current !== namespace || immediate.current
    scope.current = namespace
    for (const [id, box] of Object.entries(targets)) {
      let entry = cache.current.get(id)
      const next = [box.x, box.y, box.width, box.height]
      if (!entry) {
        const values = next.map(value => motionValue(value))
        entry = {values, stops: values.map(value => value.on('change', schedule))}
        cache.current.set(id, entry)
      }
      entry.values.forEach((value, index) => {
        if (reset) value.jump(next[index])
        else if (value.get() !== next[index]) void animate(value, next[index], springs.spatial)
      })
    }
    for (const [id, entry] of cache.current) if (!(id in targets)) {
      entry.stops.forEach(stop => stop()); entry.values.forEach(value => value.destroy()); cache.current.delete(id)
    }
    render()
    return () => {if (frame.current !== null) {cancelAnimationFrame(frame.current); frame.current = null}}
  }, [signature, direct, namespace, reduced])
  useEffect(() => () => {
    for (const entry of cache.current.values()) {entry.stops.forEach(stop => stop()); entry.values.forEach(value => value.destroy())}
    cache.current.clear()
  }, [])
  return immediate.current ? targets : Object.fromEntries(Object.entries(targets).map(([id, box]) => [id, drawn[id] || box]))
}

export function PresenceLayer(props: HTMLMotionProps<'div'>) {
  const present = useIsPresent()
  return <motion.div {...props} aria-hidden={!present || props['aria-hidden']} inert={!present || props.inert}/>
}

export function isComposingKey(event: {isComposing?:boolean;keyCode?:number;nativeEvent?:{isComposing?:boolean;keyCode?:number}}){
  const key=event.nativeEvent||event
  return key.isComposing===true||key.keyCode===229
}

export function preferredScrollBehavior():ScrollBehavior{
  return matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'
}

// Keep the editor and its draft mounted while the outgoing surface fades
export function WorkspaceSurface({active,children}:{active:boolean;children:ReactNode}){
  const [exited,setExited]=useState(!active)
  const current=useRef(active)
  const reduced=useStudioReduced()
  useLayoutEffect(()=>{current.current=active;if(active)setExited(false)},[active])
  return <motion.div className="studio-surface" inert={!active} aria-hidden={!active}
    hidden={!active&&(exited||!!reduced)} initial={false} animate={{opacity:active?1:0,y:active||reduced?0:6}}
    transition={reduced?{duration:0}:{y:springs.panel,opacity:active?springs.quick:fade}} onAnimationComplete={()=>{if(!current.current)setExited(true)}}>
    {children}
  </motion.div>
}
