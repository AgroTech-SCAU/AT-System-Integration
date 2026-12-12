import {motion, useIsPresent} from 'motion/react'
import {isComposingKey, springs, useStudioReduced} from '../motion'
import {useLayoutEffect, useRef, type ReactNode} from 'react'

export function AnchoredPopover({anchor, children, onClose, label, className = '', role = 'dialog', columns = 1, align = 'end', positionKey}: {
  anchor: HTMLElement; children: ReactNode; onClose: () => void; label: string
  className?: string; role?: 'dialog' | 'menu' | 'listbox'; columns?: number; align?: 'start' | 'end'; positionKey?: string
}) {
  const panel = useRef<HTMLDivElement>(null)
  const present=useIsPresent(),reduced=useStudioReduced()
  const close=useRef(onClose)
  close.current=onClose
  useLayoutEffect(()=>{
    const node=panel.current
    if(!node)return
    const ownsFocus=node.contains(document.activeElement),reopening=present&&node.inert
    node.inert=!present
    if(!present&&ownsFocus&&!anchor.closest('[inert],[hidden]'))anchor.focus({preventScroll:true})
    if(reopening&&document.activeElement===anchor)node.querySelector<HTMLElement>('input:not(:disabled),button:not(:disabled)')?.focus()
  },[present,anchor])
  useLayoutEffect(() => {
    const node = panel.current!
    const position = () => {
      const rect = anchor.getBoundingClientRect(), size = {width: node.offsetWidth, height: node.offsetHeight}
      const below = rect.bottom + 8
      node.style.left = `${Math.max(8, Math.min(align === 'start' ? rect.left : rect.right - size.width, window.innerWidth - size.width - 8))}px`
      node.style.setProperty('--popover-origin', `${Math.max(12,Math.min(size.width-12,rect.left+rect.width/2-Math.max(8,Math.min(align==='start'?rect.left:rect.right-size.width,window.innerWidth-size.width-8))))}px ${below+size.height<=window.innerHeight-8?'0%':'100%'}`)
      node.style.top = `${Math.max(8, Math.min(below + size.height <= window.innerHeight - 8 ? below : rect.top - size.height - 8, window.innerHeight - size.height - 8))}px`
    }
    node.showPopover()
    position()
    const initial = node.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled)')
      || node.querySelector<HTMLElement>('[aria-selected="true"], [aria-checked="true"]')
      || node.querySelector<HTMLElement>('button:not(:disabled)')
    initial?.focus()
    const dismiss = (event: globalThis.PointerEvent) => {
      if (!node.inert && role === 'menu' && event.button === 0 && !node.contains(event.target as Node) && !anchor.contains(event.target as Node)) close.current()
    }
    document.addEventListener('pointerdown', dismiss, true)
    const escape = (event: KeyboardEvent) => {
      if (!node.inert && !event.defaultPrevented && !isComposingKey(event) && role === 'menu' && event.key === 'Escape') {event.preventDefault(); close.current()}
    }
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('keydown', escape)
      if (!anchor.closest('[hidden],[inert]') && (node.contains(document.activeElement) || document.activeElement === document.body)) anchor.focus({preventScroll:true})
    }
  }, [anchor, align, positionKey])

  return <motion.div initial={reduced?false:{opacity:0,scale:.97}} animate={{opacity:1,scale:1}} exit={{opacity:0,scale:.97}} transition={reduced?{duration:0}:springs.quick} ref={panel} aria-hidden={!present} popover={role==='menu'?'manual':'auto'} role={role} aria-label={label} className={`studio-popover ${className}`}
    onToggle={event => {if (present && event.newState === 'closed') close.current()}}
    onKeyDown={event => {
      if (!present || isComposingKey(event)) return
      if (event.key === 'Escape') {event.preventDefault(); event.stopPropagation(); close.current(); return}
      if (event.key === 'Tab') return
      // Dialogs contain forms, whose native text and checkbox keys must remain intact
      if (role === 'dialog' || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLElement && event.target.isContentEditable)) return
      const buttons = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') || [])
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
      const step = {ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns}[event.key]
      if (step !== undefined || event.key === 'Home' || event.key === 'End') {
        event.preventDefault(); event.stopPropagation()
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + step! + buttons.length) % buttons.length
        buttons[next]?.focus()
      }
    }}>{children}</motion.div>
}
