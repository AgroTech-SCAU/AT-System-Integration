import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {motion} from 'motion/react'
import {Icon} from './Icon'
import {useLocale} from '../locale'
import {isComposingKey, springs, useStudioReduced} from '../motion'
import type {ApiClient} from '../api'
import type {Workspace} from '../types'
import {locateStudio, type StudioLocation} from '../studio-links'
import type {Messages} from '../i18n'

export type DirectoryAction='manage'|'create'|'import'
export const pages=[
 ['overview','boxes'],['system','network'],['editor','git-branch'],['runtime','play-circle']
] as const

type Entry={name:string; hint:string; icon:string; match?:string; select:()=>void}
type Task={name:string;id:string;interface?:string;ros_type?:string}
type Machine={name:string;id:string;document:{states:{id:string;label?:string}[]}}
type Props={
 client:ApiClient|null; robotId?:string; text:Messages; onClose:()=>void
 navigate:(page:Workspace)=>void; manage:(section:DirectoryAction)=>void
}

export default function StudioSearch({client,robotId,text,onClose,navigate,manage}:Props){
 const {t}=useLocale(),dialog=useRef<HTMLDialogElement>(null)
 const [query,setQuery]=useState(''),[selected,setSelected]=useState(0)
 const [tasks,setTasks]=useState<Task[]>([]),[machines,setMachines]=useState<Machine[]>([])
 const [failed,setFailed]=useState(false),[loading,setLoading]=useState(!!client&&!!robotId)
 const reduced=useStudioReduced()
 useLayoutEffect(()=>{
  const element=dialog.current!
  element.showModal()
  element.querySelector('input')?.focus()
  return()=>element.close()
 },[])
 useEffect(()=>{
  if(!client||!robotId)return
  const controller=new AbortController(),signal=controller.signal
  void Promise.allSettled([
   client.request<{tasks:Task[]}>('/ros/tasks','GET',undefined,signal).then(r=>{if(!signal.aborted)setTasks(r.tasks||[])}),
   client.request<{machines:Machine[]}>('/state-machines','GET',undefined,signal).then(r=>{if(!signal.aborted)setMachines(r.machines||[])})
  ]).then(results=>{
   if(!signal.aborted){setFailed(results.some(r=>r.status==='rejected'));setLoading(false)}
  })
  return()=>controller.abort()
 },[client,robotId])
 const entries:Entry[]=[]
 function go(location:StudioLocation){return ()=>void locateStudio({...location,robotId})}
 if(robotId){
  for(const [page,icon] of pages)entries.push({name:text[page],hint:text[page==='overview'?'overviewHint':page==='editor'?'editorHint':page==='runtime'?'runtimeHint':'systemHint'],icon,select:()=>navigate(page)})
  entries.push({name:text.records,hint:text.recordsHint,icon:'history',select:()=>navigate('records')})
 }
 entries.push(
  {name:t('机器人管理'),hint:t('选择机器人'),icon:'bot',select:()=>manage('manage')},
  {name:t('新建机器人'),hint:t('机器人管理'),icon:'plus',select:()=>manage('create')},
  {name:t('导入工程'),hint:t('机器人管理'),icon:'import',select:()=>manage('import')},
  {name:text.settingsTitle,hint:text.settingsHint,icon:'settings',select:()=>navigate('settings')}
 )
 for(const task of tasks)entries.push({name:task.name||task.id,hint:[text.system,task.interface].filter(Boolean).join(' · '),match:[task.id,task.ros_type].join(' '),icon:'network',select:go({page:'system',taskId:task.id})})
 for(const machine of machines){
  entries.push({name:machine.name,hint:text.editor,icon:'git-branch',match:machine.id,select:go({page:'editor',machineId:machine.id})})
  for(const state of machine.document?.states||[])entries.push({
   name:state.label||state.id,hint:machine.name,match:state.id,icon:'state',select:go({page:'editor',machineId:machine.id,stateId:state.id})
  })
 }
 // A state name takes precedence over words in its parent workflow name
 const normalize=(text:string)=>text.toLowerCase().replace(/\s+/g,'')
 const needle=normalize(query)
 const terms=query.trim().toLowerCase().split(/\s+/)
 const exact=needle?entries.filter(item=>normalize(item.name)===needle):[]
 const matches=exact.length?exact:entries.filter(item=>{
  const haystack=normalize([item.name,item.hint,item.match].join(' '))
  return terms.every(term=>haystack.includes(term))
 }).sort((a,b)=>Number(normalize(b.name).includes(needle))-Number(normalize(a.name).includes(needle)))
 const index=Math.min(selected,matches.length-1)
 const choose=(item:Entry)=>{onClose();item.select()}
 useLayoutEffect(()=>{
  dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',behavior:'instant'})
 },[index,query,matches.length])
 return <motion.dialog ref={dialog} className="studio-search" aria-label={t('搜索功能')} onCancel={event=>{event.preventDefault();onClose()}}
  initial={reduced?false:{opacity:.88,y:4}} animate={{opacity:1,y:0}} transition={springs.panel}
  onClick={e=>{if(e.target===e.currentTarget)onClose()}}
  onKeyDown={event=>{
   event.stopPropagation()
   if(isComposingKey(event)||!(event.target instanceof HTMLInputElement))return
   if(event.key==='ArrowDown'||event.key==='ArrowUp'){
    event.preventDefault()
    if(matches.length)setSelected((index+(event.key==='ArrowDown'?1:-1)+matches.length)%matches.length)
   }else if(event.key==='Enter'&&matches[index]){event.preventDefault();choose(matches[index])}
  }}>
  <div className="studio-search-field"><Icon name="search"/>
   <input type="text" role="combobox" aria-expanded="true" aria-controls="studio-search-results"
    aria-activedescendant={index>=0?'studio-result-'+index:undefined} aria-label={t('搜索功能')}
    placeholder={t('搜索功能、任务、流程或状态')} value={query}
    onChange={event=>{setQuery(event.target.value);setSelected(0)}}/>
   <button onClick={onClose} aria-label={t('关闭')}><kbd>Esc</kbd></button>
  </div>
  <div role="listbox" id="studio-search-results" aria-label={t('搜索结果')}>
   {matches.map((item,i)=><button type="button" role="option" tabIndex={-1} aria-selected={index===i} id={'studio-result-'+i}
    key={i} title={item.name+' · '+item.hint} onClick={()=>choose(item)}>
    <Icon name={item.icon}/><span>{item.name}</span><small>{item.hint}</small>
   </button>)}
   {!matches.length&&!loading&&<p role="status">{t('没有匹配项')}</p>}
  </div>
  <footer><span role="status">{loading?t('正在读取任务与流程'):failed?t('部分目录暂不可用'):t('{0} 个结果',{0:matches.length})}</span><span>↑ ↓　{t('选择')}　 ↵　{t('打开')}</span></footer>
 </motion.dialog>
}
