import {useEffect, useRef, useState, type ReactNode} from 'react'
import {motion} from 'motion/react'
import {Icon} from './Icon'
import {useLocale} from '../locale'
import {isComposingKey, springs, useStudioReduced} from '../motion'
import {AnchoredPopover} from './AnchoredPopover'
import {pages, type DirectoryAction} from './StudioSearch'
import type {Messages} from '../i18n'
import type {Workspace} from '../types'

const narrowQuery='(max-width:1060px)'
export function useRail(){
 const [narrow,setNarrow]=useState(()=>matchMedia(narrowQuery).matches)
 const [compact,setCompact]=useState(()=>{try{return localStorage.getItem('atil.rail')==='compact'}catch{return false}})
 const [overlay,setOverlay]=useState(false)
 const toggle=useRef<HTMLButtonElement>(null)
 useEffect(()=>{
  const query=matchMedia(narrowQuery)
  function resize(){setNarrow(query.matches);setOverlay(false)}
  query.addEventListener('change',resize)
  return()=>query.removeEventListener('change',resize)
 },[])
 function close(){
  if(!overlay)return
  setOverlay(false);toggle.current?.focus()
 }
 useEffect(()=>{
  if(!overlay)return
  document.querySelector<HTMLElement>('.sidebar [aria-current=page]')?.focus()
  function dismiss(event:KeyboardEvent){
   if(event.key==='Escape'&&!isComposingKey(event)){event.preventDefault();event.stopPropagation();close()}
  }
  document.addEventListener('keydown',dismiss,true)
  return()=>document.removeEventListener('keydown',dismiss,true)
 },[overlay])
 return {toggle,overlay,close,collapsed:narrow?!overlay:compact,narrow,
  flip:()=>{
   if(narrow){if(overlay)close();else setOverlay(true)}
   else{setCompact(!compact);try{localStorage.setItem('atil.rail',compact?'open':'compact')}catch{}}
  }}
}

type Props={rail:ReturnType<typeof useRail>;text:Messages;workspace:Workspace;navigate:(page:Workspace)=>void;manage:(section:DirectoryAction)=>void}

export function WorkbenchSidebar({rail,text,workspace,navigate,manage}:Props){
 const {t}=useLocale(),reduced=useStudioReduced()
 const [expanded,setExpanded]=useState(true)
 function link(page:Workspace,icon:string,name:string){
  const active=workspace===page||page==='runtime'&&workspace==='records'
  return <button className="nav-item" key={page} title={name} aria-label={name}
   aria-current={active?'page':undefined} onClick={()=>{rail.close();navigate(page)}}>
   {active&&<motion.span className="navigation-selection" layoutId="main-navigation" transition={springs.quick}/>}
   <Icon name={icon}/><span>{name}</span>
  </button>
 }
 const panelOpen=expanded&&!rail.collapsed
 return <div className={'rail-slot'+(rail.narrow?' narrow':'')}>
  {rail.overlay&&<button className="rail-backdrop" tabIndex={-1} aria-label={t('收起导航')} onClick={rail.close}/>}
  <motion.aside id="studio-rail" initial={false} className={'sidebar'+(rail.collapsed?' is-folded':'')+(rail.overlay?' is-overlay':'')}
   animate={{width:rail.collapsed?54:200}} transition={reduced?{duration:0}:springs.panel}>
   <div className="rail-content">
    <p className="nav-caption">{t('设备')}</p>
    <div className="rail-manager">
     <button className="nav-item" title={t('机器人管理')} aria-label={t('机器人管理')} onClick={()=>{rail.close();manage('manage')}}>
      <Icon name="bot"/><span>{t('机器人管理')}</span>
     </button>
     {!rail.collapsed&&<button className="rail-expand" onClick={()=>setExpanded(!expanded)} aria-expanded={expanded} aria-controls="rail-library"
      aria-label={t('机器人管理')}><motion.span initial={false} animate={{rotate:expanded?90:0}} transition={springs.quick}><Icon name="chevron-right"/></motion.span></button>}
    </div>
    <motion.div id="rail-library" inert={!panelOpen} initial={false}
     animate={{height:panelOpen?'auto':0,opacity:panelOpen?1:0}} transition={reduced?{duration:0}:springs.panel}>
     <button className="nav-item sidebar-new-robot" onClick={()=>{rail.close();manage('create')}}><Icon name="plus"/><span>{t('新建机器人')}</span></button>
     <button className="nav-item" onClick={()=>{rail.close();manage('import')}}><Icon name="import"/><span>{t('导入工程')}</span></button>
    </motion.div>
    <p className="nav-caption">{text.workflow}</p>
    <nav aria-label={text.workflow}>{pages.map(([page,icon])=>link(page,icon,text[page]))}</nav>
   </div>
   <div className="rail-footer">{link('settings','settings',text.settingsTitle)}</div>
  </motion.aside>
 </div>
}

type BarProps=Props&{robot?:string;connected:boolean;lastSeen:Date|null;search:()=>void;back:boolean;forward:boolean;children:ReactNode}
export function WorkbenchBar({text,workspace,rail,robot,connected,lastSeen,search,manage,navigate,back,forward,children}:BarProps){
 const {t}=useLocale()
 const [anchor,setAnchor]=useState<HTMLButtonElement|null>(null)
 useEffect(()=>{
  if(!anchor)return
  const dismiss=()=>setAnchor(null)
  // Wait for the next control to own focus before unmounting the menu
  const focusChanged=(event:FocusEvent)=>{
   if(!anchor.parentElement?.contains(event.target as Node))dismiss()
  }
  document.addEventListener('focusin',focusChanged)
  window.addEventListener('blur',dismiss)
  window.addEventListener('resize',dismiss)
  return()=>{
   document.removeEventListener('focusin',focusChanged)
   window.removeEventListener('blur',dismiss)
   window.removeEventListener('resize',dismiss)
  }
 },[anchor])
 return <header className="titlebar">
  <div className="brand-mini"><Icon name="association"/><strong>ATIL Robot Studio</strong></div>
  <button ref={rail.toggle} className="title-button rail-toggle" title={t(rail.collapsed?'展开导航':'收起导航')}
   aria-label={t(rail.collapsed?'展开导航':'收起导航')} aria-expanded={!rail.collapsed} aria-controls="studio-rail" onClick={rail.flip}><Icon name="panel-left"/></button>
  <button className="bar-robot" aria-label={t('选择机器人')} title={robot||t('选择机器人')} aria-haspopup="dialog" onClick={()=>{rail.close();manage('manage')}}>
   <span>{robot||t('选择机器人')}</span><Icon name="chevrons"/>
  </button>
  <div className="bar-trail" onKeyDown={event=>{
   if(anchor&&event.key==='Tab'&&event.shiftKey&&!isComposingKey(event)){
    event.preventDefault()
    setAnchor(null)
   }
  }}>
   <button className="title-button" disabled={!back} title={t('后退')+' · Alt ←'} aria-label={t('后退')} onClick={()=>history.back()}><Icon name="arrow-left"/></button>
   <button className="title-button go-forward" disabled={!forward} title={t('前进')+' · Alt →'} aria-label={t('前进')} onClick={()=>history.forward()}><Icon name="arrow-left"/></button>
   <button className="bar-section" aria-expanded={!!anchor} aria-haspopup="menu" onClick={e=>setAnchor(anchor?null:e.currentTarget)}>{text[workspace]}<Icon name="chevron-down"/></button>
   {/* Remove the top-layer menu immediately, even when the opening spring is still running */}
   {anchor&&<AnchoredPopover label={text.workflow} role="menu" align="start" className="bar-menu" anchor={anchor} onClose={()=>setAnchor(null)}>
    {[...pages,['records','history'] as const].map(([page,icon])=><button key={page} tabIndex={-1} role="menuitem" aria-current={workspace===page?'page':undefined}
     onClick={()=>{setAnchor(null);navigate(page)}}><Icon name={icon}/>{text[page]}</button>)}
   </AnchoredPopover>}
  </div>
  <div className="bar-space"/>
  <button className="bar-search" onClick={search} title={t('搜索功能')+' · Ctrl K'} aria-label={t('搜索功能')} aria-keyshortcuts="Control+k Meta+k">
   <Icon name="search"/><span>{t('搜索功能')}</span><kbd>Ctrl K</kbd>
  </button>
  <span className="bar-service" title={[t('Studio 服务'),connected?text.connected:text.offline,lastSeen&&text.lastSeen+' '+lastSeen.toLocaleTimeString()].filter(Boolean).join(' · ')}>
   <span className={'dot'+(connected?' live':'')}/><span>{connected?text.connected:text.offline}</span>
  </span>
  {children}
 </header>
}
