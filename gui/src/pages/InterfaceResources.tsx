import DisclosureCard from '../components/DisclosureCard'
import './subsystem-workspaces.css'
import {motion} from 'motion/react'
import {preferredScrollBehavior,springs} from '../motion'
import SubsystemModules from './SubsystemModules'
import ExecutionEnvironment, {type EnvironmentSummary} from './ExecutionEnvironment'
import OfflineCommunications,{type OfflineEndpoint} from './OfflineCommunications'
import {offlineProviders,offlineTaskIssue,offlineTaskSeed,openTaskSeed,type CommunicationTaskKind} from './task-seed'
import {TaskIcon, TaskIconPicker} from '../components/TaskIconPicker'
import InterfaceIssues from './InterfaceIssues'
import StudioSelect from '../components/StudioSelect'
import {confirmDialog,requestNavigation} from '../components/StudioDialogs'
import {useEffect, useRef, useState} from 'react'
import type {ApiClient} from '../api'
import {useLocale} from '../locale'
import {Icon} from '../components/Icon'
import {ErrorFields,type Json} from './shared'
import {locateStudio,type StudioLocation} from '../studio-links'
import type {InterfaceWorkspace, WorkspaceResolution} from './InterfaceWorkspacePicker'

type Foundation={path:string;candidates:string[];interface_count:number;status:string}
type WorkspaceSection='interfaces'|'environment'|'modules'|'communications'|'uses'
const workspaceSections:WorkspaceSection[]=['interfaces','environment','modules','communications','uses']
type DetectedSource={mode:'source'|'installed'|'ambiguous';path:string;alternatives:{mode:'source'|'installed';path:string}[]}

export default function InterfaceResources({client,robotId,location,onObserve}: {onObserve:(endpoint?:OfflineEndpoint)=>void;client:ApiClient;robotId:string;location?:StudioLocation|null}) {
  const {t}=useLocale()
  const [workspaces,setWorkspaces]=useState<InterfaceWorkspace[]>([])
  const [selected,setSelected]=useState(''),[query,setQuery]=useState('')
  const [editor,setEditor]=useState<'auto'|'source'|'installed'|'files'|null>(null)
  const [icon,setIcon]=useState('generic')
  const [name,setName]=useState(''),[path,setPath]=useState(''),[packageName,setPackageName]=useState('')
  const [foundation,setFoundation]=useState<Foundation|null>(null),[foundationPath,setFoundationPath]=useState('')
  const [detected,setDetected]=useState<DetectedSource|null>(null)
  const [files,setFiles]=useState<File[]>([]),[rename,setRename]=useState('')
  const [roleFilter,setRoleFilter]=useState<'server'|'client'|'all'>('all')
  const [communicationQuery,setCommunicationQuery]=useState('')
  function showDeclarations(role:typeof roleFilter){
    setRoleFilter(role)
    setCommunicationQuery('')
    openSection('communications','declarations')
  }
  const [resolution,setResolution]=useState<WorkspaceResolution|null>(null)
  const [busy,setBusy]=useState(false),[loading,setLoading]=useState(true)
  const [error,setError]=useState<unknown>(null),[notice,setNotice]=useState('')
  const [metadataOpen,setMetadataOpen]=useState(false),[interfaceQuery,setInterfaceQuery]=useState('')
  const [tasks,setTasks]=useState<{id:string;name:string;workspace_ids?:string[];execution_workspace_id?:string;interface?:string;ros_type?:string}[]>([])
  const [uses,setUses]=useState<Record<string,{kind:string;name:string;detail:string}[]>>({})
  const [environment,setEnvironment]=useState<EnvironmentSummary|null>(null),[modules,setModules]=useState<Json[]|null>(null)
  const [openSections,setOpenSections]=useState<Partial<Record<WorkspaceSection,boolean>>>({})
  const opener=useRef<HTMLElement|null>(null),sectionFrame=useRef(0)
  const sectionNodes=useRef<Partial<Record<WorkspaceSection,HTMLDivElement|null>>>({}),appliedLocation=useRef<StudioLocation|null>(null)
  const alive=useRef(true)
  const current=workspaces.find(item=>item.id===selected)
  async function load(preferred?:string){
    const result=await client.request<{workspaces:InterfaceWorkspace[];foundation:Foundation}>('/ros/interface-workspaces')
    if(!alive.current)return
    setWorkspaces(result.workspaces);setFoundation(result.foundation);setFoundationPath(result.foundation.path)
    setSelected(old=>preferred|| (result.workspaces.some(item=>item.id===old)?old:result.workspaces[0]?.id||''))
  }
  useEffect(()=>{alive.current=true;void load().catch(setError).finally(()=>setLoading(false));return()=>{alive.current=false}},[client])
  useEffect(()=>{
    setResolution(null);setRename(current?.name||'')
    if(!selected)return
    const controller=new AbortController()
    void client.request<WorkspaceResolution>('/ros/interface-workspaces/resolve','POST',{workspace_ids:[selected]},controller.signal).then(value=>{if(!controller.signal.aborted)setResolution(value)}).catch(cause=>{if(!controller.signal.aborted)setError(cause)})
    return()=>controller.abort()
  },[selected,workspaces,client])
  useEffect(()=>{setMetadataOpen(false);setInterfaceQuery('');setOpenSections({});setRoleFilter('all');setCommunicationQuery('')},[selected])
  useEffect(()=>()=>cancelAnimationFrame(sectionFrame.current),[])
  function openSection(section:WorkspaceSection,field?:string){
    const active=document.activeElement
    opener.current=active instanceof HTMLElement&&active.closest('.iw-overview-card')?active:null
    setOpenSections({[section]:true})
    cancelAnimationFrame(sectionFrame.current)
    sectionFrame.current=requestAnimationFrame(()=>{
      const node=sectionNodes.current[section]
      if(!node||node.hidden)return
      const fieldNode=field?node.querySelector<HTMLElement>('[data-studio-field="'+CSS.escape(field.split('.').at(-1)||field)+'"]'):null
      const target=fieldNode?.matches('input,button,textarea,select')?fieldNode:fieldNode?.querySelector<HTMLElement>('input,button,textarea,select')
      const focus=target||node.querySelector<HTMLElement>('.disclosure-card-toggle')
      focus?.focus({preventScroll:true})
      node.scrollIntoView({block:'start',behavior:preferredScrollBehavior()})
    })
  }
  function sectionExpanded(section:WorkspaceSection,open:boolean){
    if(open){openSection(section);return}
    setOpenSections({})
    const trigger=opener.current?.isConnected?opener.current:sectionNodes.current[section]?.parentElement?.querySelector<HTMLElement>('[aria-controls="workspace-'+section+'"]')
    trigger?.focus({preventScroll:true})
    trigger?.scrollIntoView({block:'nearest',behavior:preferredScrollBehavior()})
  }
  useEffect(()=>{
    if(!location||appliedLocation.current===location||loading||location.page!=='overview')return
    if(!location.workspaceId&&!workspaceSections.includes(location.section as WorkspaceSection))return
    const target=location.workspaceId||selected
    if(!workspaces.some(item=>item.id===target)){appliedLocation.current=location;setNotice(t('定位的工作区已不存在，请重新选择'));return}
    if(selected!==target){setSelected(target);setEditor(null);return}
    appliedLocation.current=location;setEditor(null);setError(null)
    openSection(workspaceSections.includes(location.section as WorkspaceSection)?location.section as WorkspaceSection:'interfaces',location.field)
  },[location,selected,workspaces,loading])
  useEffect(()=>{
    const controller=new AbortController()
    void Promise.all([client.request<{tasks:typeof tasks}>('/ros/tasks','GET',undefined,controller.signal),client.request<{uses:typeof uses}>('/ros/task-uses','GET',undefined,controller.signal)]).then(([items,refs])=>{if(!controller.signal.aborted){setTasks(items.tasks);setUses(refs.uses)}}).catch(cause=>{if(!controller.signal.aborted)setError(cause)})
    return()=>controller.abort()
  },[client,workspaces])
  async function perform(action:()=>Promise<void>){
    if(busy)return
    setBusy(true);setError(null);setNotice('')
    try{await action()}catch(cause){if(alive.current)setError(cause)}finally{if(alive.current)setBusy(false)}
  }
  async function create(mode:typeof editor){if(!await requestNavigation('agro:workspace:leave'))return;setEditor(mode);setName('');setIcon('generic');setPath('');setDetected(null);setFiles([]);setPackageName('');setNotice('');setError(null)}
  async function register(){
    let mode=editor,sourcePath=path.trim()
    if(mode==='auto'){
      const result=await client.request<DetectedSource>('/ros/interface-workspaces/detect','POST',{path:sourcePath})
      setDetected(result)
      if(result.mode==='ambiguous')return
      mode=result.mode;sourcePath=result.path
    }
    const definitions=editor==='files'?await Promise.all(files.map(async file=>({name:file.name,content:await file.text()}))):undefined
    const result=await client.request<InterfaceWorkspace>('/ros/interface-workspaces','POST',{icon,name:name.trim()||(editor==='files'?packageName.trim():path.split('/').filter(Boolean).at(-1)),mode,path:sourcePath,package:packageName.trim(),files:definitions})
    await load(result.id);setEditor(null);setNotice(t('子系统 ROS2 工作区已添加'))
    window.dispatchEvent(new Event('agro:interfaces:changed'));window.dispatchEvent(new Event('agro:ros:refresh'))
  }
  async function update(data:Record<string,unknown>){
    await client.request('/ros/interface-workspaces/'+selected,'PUT',data)
    await load();setNotice(t('工作区已更新，已保存任务继续使用原定义'))
    window.dispatchEvent(new Event('agro:interfaces:changed'));window.dispatchEvent(new Event('agro:ros:refresh'))
  }
  async function remove(){
    if(!current||!await confirmDialog(t('移除子系统 ROS2 工作区 {0}',{0:current.name}),'移除工作区',true))return
    await client.request('/ros/interface-workspaces/'+selected,'DELETE');await load();setNotice(t('子系统 ROS2 工作区已移除'))
    window.dispatchEvent(new Event('agro:interfaces:changed'));window.dispatchEvent(new Event('agro:ros:refresh'))
  }
  async function createTask(endpoint:OfflineEndpoint,kind:CommunicationTaskKind,moduleId?:string){
    await perform(async()=>{
      let page:'system'|'editor'=location?.returnTo?.page==='editor'?'editor':'system'
      if(!location?.returnTo){try{const raw=sessionStorage.getItem('atil.robot.return.'+robotId);if(raw==='editor'||raw&&JSON.parse(raw).page==='editor')page='editor'}catch{}}
      const seed=offlineTaskSeed({robotId,page,workspaceId:selected,endpoint,kind,moduleId,types:resolution?.types||[]})
      if(!seed)throw Error(t(offlineTaskIssue(endpoint)||'请明确任务如何使用此话题'))
      await openTaskSeed(seed,{page,robotId,section:'message'})
    })
  }
  const diagnostics=resolution?.diagnostics||current?.diagnostics||[]
  const issueCount=diagnostics.length+(current?.conflicts_with.length||0)
  const usedTasks=tasks.filter(task=>task.workspace_ids?.includes(selected)||task.execution_workspace_id===selected)
  const ownModules=modules?.filter(module=>module.workspace_id===selected)||[]
  const currentEnvironment=environment?.workspaceId===selected?environment:null
  const environmentState=currentEnvironment?.status||'reading'
  const environmentStates:Record<string,string>={reading:'正在读取环境配置',loaded:'已加载',checked:'检查通过，运行时加载',automatic:'可由运行台自动准备',modified:'环境选择尚未应用',missing_setup:'缺少运行环境',missing_python:'缺少 Python 环境',failed:'运行环境检查未完成'}
  const environmentProblem=['missing_setup','missing_python','failed'].includes(environmentState)
  const environmentStatus=t(environmentStates[environmentState])
  const moduleKinds:Record<string,string>={node:'独立节点',component:'组合式组件',launch:'已有 launch',process:'独立程序'}
  const {serverCount,clientOnlyCount}=offlineProviders(resolution?.communications||[])
  const visibleTypes=resolution?.types.filter(item=>item.ros_type.toLowerCase().includes(interfaceQuery.toLowerCase()))||[]
  return <section className="interface-workspace-manager" aria-label={t('子系统 ROS2 工作区')}>
    <header className="iw-heading"><div><h2 title={t('导入各子系统的 ROS2 工作区，读取接口定义与依赖，可离线配置')}>{t('接口与运行环境')}</h2></div><div className="buttons"><button disabled={busy} onClick={()=>create('files')}><Icon name="import"/>{t('导入接口文件')}</button><button className="primary" disabled={busy} onClick={()=>create('auto')}><Icon name="plus"/>{t('添加子系统工作区')}</button></div></header>
    <div className="iw-content"><aside className="iw-catalog"><div className="ros-search"><Icon name="search"/><input aria-label={t('搜索子系统 ROS2 工作区')} placeholder={t('搜索工作区')} value={query} onChange={event=>setQuery(event.target.value)}/></div><motion.div className="iw-workspaces" layoutScroll>{workspaces.filter(item=>(item.name+' '+item.path).toLowerCase().includes(query.toLowerCase())).map(item=><button className="iw-workspace-row iw-workspace-card" aria-current={selected===item.id?'true':undefined} disabled={busy} key={item.id} onClick={async()=>{if(item.id!==selected&&!await requestNavigation('agro:workspace:leave'))return;setSelected(item.id);setEditor(null);setError(null);setNotice('')}} title={item.path||item.name}><TaskIcon value={item.icon}/><span><strong>{item.name}</strong><small>{t('{0} 个可用 · {1} 个待补充',{0:item.available_count,1:item.pending_count})}</small></span>{!!item.conflicts_with.length&&<span className="iw-conflict-marker" title={t('与其他工作区存在冲突')}><Icon name="info"/></span>}{selected===item.id&&<motion.i aria-hidden="true" className="catalog-cursor" layoutId="workspace-selection-row" transition={springs.quick}/>}</button>)}{!workspaces.length&&<p className="iw-list-empty">{t(loading?'正在读取接口':'尚未添加子系统工作区')}</p>}</motion.div><footer>{t('接口定义可离线使用')}</footer></aside>
    <div className="iw-detail iw-card-detail">
      {editor?<form className="iw-register" onSubmit={event=>{event.preventDefault();void perform(register)}}><header><h3>{t(editor==='files'?'导入接口文件':'添加子系统工作区')}</h3><button type="button" disabled={busy} aria-label={t('取消')} onClick={()=>setEditor(null)}><Icon name="x"/></button></header><fieldset disabled={busy}>
        <div className="iw-icon-field"><span>{t('子系统图标')}</span><TaskIconPicker value={icon} label="子系统图标" onChange={setIcon}/></div><label className="field"><span>{t('工作区名称')}</span><input autoFocus value={name} placeholder={t('填写子系统或工作区名称')} onChange={event=>setName(event.target.value)}/></label>
        {editor!=='files'?<><label className="field"><span>{t('工作区目录')}</span><div className="iw-path"><input required value={path} placeholder={t('工作区文件夹的绝对路径')} onChange={event=>{setPath(event.target.value);setDetected(null)}}/>{window.agroDesktop?.chooseInterfaceFolder&&<button type="button" onClick={()=>void window.agroDesktop!.chooseInterfaceFolder().then(value=>{if(value){setPath(value);setDetected(null);if(!name)setName(value.split('/').filter(Boolean).at(-1)||'')}}).catch(setError)}>{t('选择文件夹')}</button>}</div></label><p className="ros-field-hint">{t('自动识别源码或安装目录，无需编译或启动 ROS 节点')}</p>
        <DisclosureCard title={t('读取方式')} summary={t(editor==='auto'?'自动识别':editor==='source'?'源码工作区':'安装目录')}><StudioSelect label={t('读取方式')} value={editor} options={[{value:'auto',label:t('自动识别')},{value:'source',label:t('源码工作区'),hint:t('读取源码中的接口定义，包含尚未编译的修改')},{value:'installed',label:t('安装目录'),hint:t('读取构建后安装的接口定义')}]} onChange={value=>{setEditor(value as 'auto'|'source'|'installed');setDetected(null)}}/></DisclosureCard>
        {detected?.mode==='ambiguous'&&<div className="iw-source-choice"><strong>{t('源码与安装接口内容不同')}</strong><p>{t('选择本次读取的来源，不会覆盖原目录')}</p>{detected.alternatives.map(option=><button type="button" key={option.mode} onClick={()=>{setEditor(option.mode);setPath(option.path);setDetected(null)}}><span>{t(option.mode==='source'?'使用源码定义':'使用安装定义')}</span><small>{option.path}</small></button>)}</div>}</>:<><label className="field"><span>{t('接口所属包名')}</span><input required value={packageName} placeholder="robot_interfaces" onChange={event=>setPackageName(event.target.value)}/></label><label className="field"><span>{t('原生接口文件')}</span><input type="file" accept=".msg,.srv,.action" multiple onChange={event=>setFiles(Array.from(event.target.files||[]))}/></label><p className="ros-field-hint">{t('支持消息、服务和 Action 定义，依赖可从其他工作区补齐')}</p></>}
        <div className="buttons"><button type="button" onClick={()=>setEditor(null)}>{t('取消')}</button><button className="primary" type="submit" disabled={editor==='files'?!packageName.trim()||!files.length:!path.trim()}>{t(busy?'正在读取接口':'检查并添加')}</button></div>
      </fieldset></form>:current?<div key={selected} className="iw-workspace-sections">
      <section className="iw-overview-card"><header className="iw-detail-heading"><div className="iw-overview-title"><TaskIcon value={current.icon}/><div><span className="iw-eyebrow">{t(current.mode==='files'?'导入定义':current.mode==='installed'?'安装目录':'源码工作区')}</span><h3>{current.name}</h3></div></div><div className="buttons"><button disabled={busy} aria-expanded={metadataOpen} onClick={()=>setMetadataOpen(value=>!value)}><Icon name="edit"/>{t('编辑基本信息')}</button>{current.mode!=='files'&&<button disabled={busy} onClick={()=>void perform(()=>update({refresh:true}))}><Icon name="refresh"/>{t('重新扫描')}</button>}<button disabled={busy||current.used_by>0} title={current.used_by?t('已有任务使用此工作区'):t('移除工作区')} aria-label={t('移除工作区')} onClick={()=>void perform(remove)}><Icon name="trash"/></button></div></header><p className="iw-overview-path"><code className="iw-workspace-path">{current.path||t('接口文件已保存在当前机器人工程')}</code></p>{issueCount>0&&<div className="iw-overview-status"><button className="iw-pending" aria-controls="workspace-uses" aria-expanded={!!openSections.uses} onClick={()=>openSection('uses')}>{t('有 {0} 项需要处理',{0:issueCount})}<Icon name="chevron-right"/></button></div>}
        <div className="iw-access-summary" aria-label={t('子系统接入摘要')}>
          <article title={resolution?.types.slice(0,2).map(item=>item.ros_type).join(' · ')||t('未发现接口定义，仍可配置启动模块')}><span className="iw-summary-label"><Icon name="boxes"/>{t('接口定义')}</span><strong className={current.pending_count?'iw-pending':undefined}>{t('可用 {0} 个 · 待补充 {1} 个',{0:current.available_count,1:current.pending_count})}</strong><div className="buttons"><button aria-controls="workspace-interfaces" aria-expanded={!!openSections.interfaces} onClick={()=>openSection('interfaces')}>{t('查看接口定义')}<Icon name="chevron-right"/></button><button aria-controls="workspace-communications" aria-expanded={!!openSections.communications} onClick={()=>showDeclarations('all')}>{t('查看通信解析')}<Icon name="chevron-right"/></button></div></article>
          <article title={currentEnvironment?.problem||currentEnvironment?.setup||t('离线配置接口与任务时无需加载')}><span className="iw-summary-label"><Icon name="settings"/>{t('运行环境')}</span><strong className={environmentProblem?'iw-pending':currentEnvironment?.loaded?'iw-ready':undefined}>{environmentStatus}</strong><div className="buttons"><button aria-controls="workspace-environment" aria-expanded={!!openSections.environment} onClick={()=>openSection('environment')}>{t(currentEnvironment?.loaded||['automatic','checked'].includes(environmentState)?'查看运行环境':'配置运行环境')}<Icon name="chevron-right"/></button></div></article>
          <article title={ownModules.length?ownModules.slice(0,2).map(module=>t(moduleKinds[module.kind]||module.kind)+' · '+module.name).join(' / '):t('可由软件启动模块，也可使用外部已启动接口')}><span className="iw-summary-label"><Icon name="play"/>{t('启动来源')}</span><strong>{modules===null?t('尚未读取启动配置'):ownModules.length?t('{0} 个启动模块',{0:ownModules.length}):t('尚未配置启动模块')}</strong><div className="buttons"><button aria-controls="workspace-modules" aria-expanded={!!openSections.modules} onClick={()=>openSection('modules')}>{t('配置启动来源')}<Icon name="chevron-right"/></button></div></article>
          <article title={usedTasks.slice(0,3).map(task=>task.name).join(' · ')||t('尚无任务使用此工作区')}><span className="iw-summary-label"><Icon name="git-branch"/>{t('使用此工作区的任务')}</span><strong>{t('{0} 个任务使用',{0:usedTasks.length})}</strong><div className="buttons"><button aria-controls="workspace-uses" aria-expanded={!!openSections.uses} onClick={()=>openSection('uses')}>{t('查看使用任务')}<Icon name="chevron-right"/></button><button onClick={()=>void locateStudio({page:'system',robotId})}>{t('打开任务库')}<Icon name="chevron-right"/></button></div></article>
        </div>
        {resolution&&<div className="iw-provider-check">
          <div>
            <strong>{t('离线声明 · Service / Action')}</strong>
            <button aria-controls="workspace-communications" disabled={!serverCount} aria-pressed={roleFilter==='server'} onClick={()=>showDeclarations('server')}>{t('服务端 {0}',{0:serverCount})}</button>
            <button aria-controls="workspace-communications" disabled={!clientOnlyCount} className={clientOnlyCount?'iw-pending':undefined} aria-pressed={roleFilter==='client'} onClick={()=>showDeclarations('client')}>{t('仅客户端 {0}',{0:clientOnlyCount})}</button>
            <small>{t(clientOnlyCount?'仅客户端的接口需另找服务端，启动后再对照在线名称与类型':'定义可用于编写任务，启动后再对照在线接口，执行前检查运行条件')}</small>
          </div>
          <button onClick={()=>onObserve()}>{t('查看在线接口')}<Icon name="chevron-right"/></button>
        </div>}
        {metadataOpen&&<div className="iw-metadata-editor"><div className="iw-metadata"><fieldset disabled={busy} className="iw-icon-field"><span>{t('子系统图标')}</span><TaskIconPicker value={current.icon} label="子系统图标" onChange={icon=>void perform(()=>update({icon}))}/></fieldset><label className="field"><span>{t('工作区名称')}</span><div className="iw-path"><input value={rename} disabled={busy} onChange={event=>setRename(event.target.value)}/><button disabled={busy||!rename.trim()||rename.trim()===current.name} onClick={()=>void perform(()=>update({name:rename.trim()}))}>{t('保存')}</button></div></label></div><p className="ros-field-hint">{t('目录与读取方式用于离线扫描，运行环境单独配置')}</p><button disabled={busy} onClick={()=>setMetadataOpen(false)}>{t('完成')}</button></div>}
      </section>
      <div className="iw-section-anchor" id="workspace-interfaces" hidden={!openSections.interfaces} ref={node=>{sectionNodes.current.interfaces=node}} tabIndex={-1}><DisclosureCard title={t('接口定义')} open={!!openSections.interfaces} onOpenChange={open=>sectionExpanded('interfaces',open)} count={current.interface_count} status={<span className={current.pending_count?'iw-pending':'iw-ready'}>{t('可用 {0} 个 · 待补充 {1} 个',{0:current.available_count,1:current.pending_count})}</span>} summary={t('用于任务参数与输入输出编写，可离线读取')}>
        <div className="ros-search iw-card-search"><Icon name="search"/><input aria-label={t('搜索接口定义')} placeholder={t('搜索接口定义')} value={interfaceQuery} onChange={event=>setInterfaceQuery(event.target.value)}/></div>
        <div className="iw-object-cards">{visibleTypes.map(item=><DisclosureCard key={item.ros_type} title={<code>{item.ros_type}</code>} summary={t(item.ros_type.includes('/action/')?'动作 Action':item.ros_type.includes('/srv/')?'服务 Service':'消息 Msg')} status={<span className={item.available?'iw-ready':'iw-pending'}>{t(item.available?'定义可用':'定义待补充')}</span>}><p>{t('接口来源')} · <code>{item.source}</code></p>{item.issues&&<InterfaceIssues issues={item.issues}/>}<p className="ros-field-hint">{t(item.available?'选择此接口创建任务后，参数字段会自动显示':'补齐依赖后即可在任务中使用此接口')}</p></DisclosureCard>)}</div>
        {!resolution&&<p className="ros-field-hint">{t('正在读取接口')}</p>}{resolution&&!visibleTypes.length&&<p className="ros-field-hint">{t(interfaceQuery?'没有匹配的接口定义':'此目录没有可读取的接口定义')}</p>}
        {!!resolution?.dependencies?.length&&<DisclosureCard title={t('已补齐的依赖接口')} count={resolution.dependencies.length}>{resolution.dependencies.map(item=><DisclosureCard key={item.ros_type} title={<code>{item.ros_type}</code>} summary={item.source}><p><code>{item.source}</code></p></DisclosureCard>)}</DisclosureCard>}
        {foundation&&<DisclosureCard title={t('基础 ROS 接口')} status={t(foundation.status==='ready'?'已就绪':'需要选择来源')} summary={t('供当前机器人共用，用于补齐标准接口依赖')}><p>{t('基础接口用于补齐消息依赖，单独保存，不计入子系统工作区')}</p><p><code>{foundation.path||t(foundation.status==='ready'?'导入的基础接口快照':'未选择基础接口目录')}</code></p><p className="ros-field-hint">{t('保存的定义可离线使用，重新读取后已有任务仍保留原定义')}</p>{foundation.candidates.length>1&&<StudioSelect label={t('基础接口来源')} value={foundationPath} options={[{value:'',label:t('选择一个基础接口来源')},...foundation.candidates.map(value=>({value,label:value}))]} onChange={setFoundationPath}/>}<div className="iw-path"><input aria-label={t('基础 ROS 安装目录')} value={foundationPath} placeholder={t('基础 ROS 安装目录')} onChange={event=>setFoundationPath(event.target.value)}/><button disabled={busy||!foundationPath.trim()} onClick={()=>void perform(async()=>{await client.request('/ros/interface-foundation','PUT',{path:foundationPath.trim()});await load();setNotice(t('基础接口已重新读取'));window.dispatchEvent(new Event('agro:interfaces:changed'));window.dispatchEvent(new Event('agro:ros:refresh'))})}>{t('重新读取')}</button></div></DisclosureCard>}
      </DisclosureCard></div>
      <div className="iw-section-anchor" id="workspace-communications" hidden={!openSections.communications} ref={node=>{sectionNodes.current.communications=node}} tabIndex={-1}><OfflineCommunications query={communicationQuery} setQuery={setCommunicationQuery} roleFilter={roleFilter} onResetRole={()=>setRoleFilter('all')} onObserve={onObserve} client={client} workspaceId={selected} epoch={workspaces} onUpdate={data=>perform(()=>update(data))} onError={setError} onCreateTask={createTask} disabled={busy} open={!!openSections.communications} onOpenChange={open=>sectionExpanded('communications',open)}/></div>
      <div className="iw-section-anchor" id="workspace-environment" hidden={!openSections.environment} ref={node=>{sectionNodes.current.environment=node}} tabIndex={-1}><ExecutionEnvironment client={client} workspaceId={selected} epoch={workspaces} open={!!openSections.environment} onOpenChange={open=>sectionExpanded('environment',open)} onSummary={setEnvironment}/></div>
      <div className="iw-section-anchor" id="workspace-modules" hidden={!openSections.modules} ref={node=>{sectionNodes.current.modules=node}} tabIndex={-1}><SubsystemModules client={client} workspaceId={selected} open={!!openSections.modules} onOpenChange={open=>sectionExpanded('modules',open)} onModulesChange={setModules}/></div>
      <div className="iw-section-anchor" id="workspace-uses" hidden={!openSections.uses} ref={node=>{sectionNodes.current.uses=node}} tabIndex={-1}><DisclosureCard title={t('使用与诊断')} open={!!openSections.uses} onOpenChange={open=>sectionExpanded('uses',open)} count={usedTasks.length} status={<span className={issueCount?'iw-pending':'iw-ready'}>{issueCount?t('有 {0} 项需要处理',{0:issueCount}):t('没有接口定义问题')}</span>} summary={t('{0} 个任务使用',{0:current.used_by})}>
        <div className="iw-object-cards">{usedTasks.map(task=><DisclosureCard key={task.id} title={task.name} summary={<code>{task.interface||task.ros_type||t('尚未配置通信名称')}</code>} status={t('{0} 处编排引用',{0:uses[task.id]?.length||0})} actions={<button onClick={()=>void locateStudio({page:'system',robotId,taskId:task.id})}>{t('打开任务')}<Icon name="chevron-right"/></button>}>{(uses[task.id]||[]).map((item,index)=><p key={index}>{t(item.kind==='tree'?'行为树':'状态编排')} · {item.name} · {item.detail}</p>)}{!uses[task.id]?.length&&<p className="ros-field-hint">{t('尚未用于流程编排')}</p>}</DisclosureCard>)}{!usedTasks.length&&<p className="ros-field-hint">{t('尚无任务使用此工作区')}</p>}</div>
        <InterfaceIssues issues={diagnostics}/>
        {!!current.conflicts_with.length&&<DisclosureCard title={t('不能同时选用的工作区')} count={current.conflicts_with.length} status={<span className="iw-pending">{t('存在定义冲突')}</span>}><p className="ros-field-hint">{t('这些工作区可以保留，任务选择时会自动排除冲突组合')}</p>{current.conflicts_with.map(other=><DisclosureCard key={other.id} title={other.name} count={other.types.length} summary={t('存在不同定义的接口')}>{other.types.map(type=><p key={type}><code>{type}</code></p>)}</DisclosureCard>)}</DisclosureCard>}
        {!issueCount&&<p className="ros-field-hint">{t('离线定义与依赖可用，实际运行状态请在运行台查看')}</p>}
      </DisclosureCard></div>
    </div>:<div className="iw-empty"><Icon name="boxes" size="xl"/><h3>{t('为机器人准备接口定义')}</h3><p>{t('添加源码工作区或导入接口文件，即可离线创建任务')}</p><button onClick={()=>create('auto')}><Icon name="plus"/>{t('添加子系统工作区')}</button></div>}
    <ErrorFields value={error}/>{notice&&<p className="iw-status" role="status">{notice}</p>}
    </div></div>
  </section>
}
