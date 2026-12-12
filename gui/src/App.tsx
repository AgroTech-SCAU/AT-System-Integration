import {WorkbenchBar, WorkbenchSidebar, useRail} from './components/WorkbenchChrome'
import StudioSearch from './components/StudioSearch'
import {useWorkspaceHistory} from './useWorkspaceHistory'
import {DialogHost, requestNavigation, reportError} from './components/StudioDialogs'
import {AnimatePresence, LayoutGroup, motion} from 'motion/react'
import {springs, fade, PresenceLayer, isComposingKey, useContentArrival, useStudioReduced} from './motion'
import {LocaleProvider, translator} from './locale'
import { useEffect, useRef, useState, useId, useMemo, type FormEvent } from 'react'
import { ApiClient, ApiError } from './api'
import { Field, Panel, PendingDialog, Segmented } from './components/Foundation'
import { Icon } from './components/Icon'
import { messages } from './i18n'
import type { Observation, Settings, Workspace } from './types'
import RobotConnection from './pages/RobotConnection'
import RosTaskLibrary from './pages/RosTaskLibrary'
import RuntimeConsole from './pages/RuntimeConsole'
import TaskWorkspace from './pages/TaskWorkspace'
import RobotLibrary, {type RobotDirectory} from './pages/RobotLibrary'
import {rememberStudioLocation,type StudioLocation} from './studio-links'

const SETTINGS_KEY = 'agro.gui.appearance'
function loadSettings(): Settings {
  const defaults: Settings = { theme: 'system', language: 'zh', compact: false }
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') as Partial<Settings>
    return { theme: value.theme === 'light' || value.theme === 'dark' ? value.theme : 'system', language: value.language === 'en' ? 'en' : 'zh', compact: value.compact === true }
  } catch { return defaults }
}
export default function App() {
  const [settings, setSettings] = useState(loadSettings)
  const t=useMemo(()=>translator(settings.language),[settings.language])
  const motionScope=useId()
  const reduced=useStudioReduced()
  const projectTrigger=useRef<HTMLElement|null>(null)
  const {workspace,enter,epoch:navigationEpoch,canBack,canForward}=useWorkspaceHistory()
  const rail=useRail()
  const [search,setSearch]=useState(false)
  const [client, setClient] = useState<ApiClient | null>(null)
  const active = useRef<ApiClient | null>(null)
  const observationRevision = useRef(0)
  const [observation, setObservation] = useState<Observation | null>(null)
  const [robotDirectory, setRobotDirectory] = useState<RobotDirectory|null>(null)
  const [lastSeen, setLastSeen] = useState<Date | null>(null)
  const [error, setError] = useState<'unauthorized' | 'failed' | 'fileError' | null>(null)
  const [projectPicker,setProjectPicker]=useState(false)
  const [projectSection,setProjectSection]=useState<'create'|'manage'|'import'>('manage')
  const projectSheet=useRef<HTMLElement>(null)
  const projectBusy=useRef(false)
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const credential = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const fileRead = useRef(0)
  const text = messages(settings.language)

  useEffect(() => {
    const preferred = window.matchMedia('(prefers-color-scheme: light)')
    const applyTheme = () => {
      document.documentElement.dataset.theme = settings.theme === 'system' ? (preferred.matches ? 'light' : 'dark') : settings.theme
    }
    applyTheme()
    preferred.addEventListener('change', applyTheme)
    document.documentElement.lang = settings.language === 'zh' ? 'zh-CN' : 'en'
    document.title = 'ATIL Robot Studio'
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch { /* 设置存储不可用时仍保留当前界面 */ }
    return () => preferred.removeEventListener('change', applyTheme)
  }, [settings, text.brand])
  useEffect(() => () => { active.current?.disconnect();  }, [])
  useEffect(() => {
    let cancelled = false
    if (window.agroDesktop) {
      setBusy(true)
      window.agroDesktop.connectLocal().then(async token => {
        if (cancelled) return
        const target = new ApiClient(token)
        active.current = target
        setClient(target)
        await observe(target)
        await reloadRobots(target)
      }).catch(() => { if (!cancelled) setError('failed') })
        .finally(() => { if (!cancelled) setBusy(false) })
    }
    return () => { cancelled = true }
  }, [])

  useEffect(()=>{if(error)reportError(error==='unauthorized'?new ApiError('unauthorized'):error==='failed'?new ApiError('offline'):new Error(t('无法读取所选凭据文件')),'连接失败')},[error])

  async function reloadRobots(target: ApiClient, polling=false) {
    try { const directory = await target.request<RobotDirectory>('/robot-systems'); if(active.current===target) setRobotDirectory(directory) }
    catch (cause) {
      if(active.current!==target)return
      // A transient picker refresh must not unmount a runtime handling a stop request
      if(polling&&cause instanceof ApiError&&cause.kind!=='unauthorized')reportError(cause)
      else setRobotDirectory(null)
    }
  }

  async function observe(target: ApiClient) {
    const revision = ++observationRevision.current
    try {
      const result = await target.observe()
      if (active.current !== target || observationRevision.current !== revision) return
      setObservation(result)
      setLastSeen(new Date())
      setError(null)
    } catch (cause) {
      if (active.current !== target) return
      if (cause instanceof ApiError && cause.kind === 'unauthorized') {
        setObservation(null)
        target.disconnect()
        active.current = null
        setClient(null)
        setRobotDirectory(null)
        enter('overview',true)
        setPending(false)
        setError('unauthorized')
      } else if (observationRevision.current === revision) {
        setObservation(null)
        setError('failed')
      }
    }
  }
  useEffect(() => {
    if (!client) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      if (stopped) return
      await observe(client!)
      if (!stopped && active.current === client) timer = setTimeout(poll, 2000)
    }
    timer = setTimeout(poll, 2000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [client])

  async function connect(event: FormEvent) {
    event.preventDefault()
    const token = credential.current?.value.trim() || ''
    if (!token || busy) return
    if (credential.current) credential.current.value = ''
    if (fileInput.current) fileInput.current.value = ''
    fileRead.current++
    active.current?.disconnect()
    const target = new ApiClient(token)
    active.current = target
    setClient(target)
    setObservation(null)
    setError(null)
    setBusy(true)
    setPending(true)
    await observe(target)
    if (active.current === target) await reloadRobots(target)
    if (active.current === target || active.current === null) { setBusy(false); setPending(false) }
  }
  async function refresh() {
    if (!client || busy) return
    setBusy(true)
    setPending(true)
    await observe(client)
    setBusy(false)
    setPending(false)
  }
  async function disconnect() {
    if(!await requestNavigation())return
    active.current?.disconnect()
    active.current = null
    fileRead.current++
    setClient(null)
    setRobotDirectory(null)
    setObservation(null)
    setPending(false)
    setBusy(false)
    setError(null)
    enter('overview')
  }
  async function navigate(next: Workspace) {
    if(next===workspace)return
    const epoch=++navigationEpoch.current
    if(!await requestNavigation()||epoch!==navigationEpoch.current)return
    enter(next)
  }
  async function reconnectLocal(){
    if(!window.agroDesktop)return
    setBusy(true)
    try {
      const token=await window.agroDesktop.connectLocal()
      const target=new ApiClient(token)
      active.current?.disconnect()
      active.current=target;setClient(target);setError(null)
      await observe(target);await reloadRobots(target)
    }catch {setError('failed')}finally{setBusy(false)}
  }
  async function refreshProjects(){
    if(client){await reloadRobots(client);await observe(client)}
  }
  const selectedRobot=robotDirectory?.systems.find(item=>item.id===robotDirectory.selected_id)
  const canUseRobot=Boolean(selectedRobot&&robotDirectory?.active)
  const canEditRobot=Boolean(selectedRobot)
  useEffect(()=>{
    const locate=async(event:Event)=>{
      const {respond,...target}=(event as CustomEvent<StudioLocation&{respond?:(accepted:boolean)=>void}>).detail
      if(!selectedRobot||target.robotId&&target.robotId!==selectedRobot.id){respond?.(false);return}
      try{
        const epoch=++navigationEpoch.current
        if(!await requestNavigation()||epoch!==navigationEpoch.current){respond?.(false);return}
        const location={...target,robotId:selectedRobot.id}
        if(location.returnTo&&location.returnTo.page!==location.page){
          const returnKey=location.returnTo.returnKey||crypto.randomUUID()
          location.returnTo={...location.returnTo,robotId:selectedRobot.id,returnKey}
          // Keep the existing back path for browser navigation and bind the explicit return to the same draft
          rememberStudioLocation(selectedRobot.id,location.returnTo)
        }
        rememberStudioLocation(selectedRobot.id,location)
        if(target.page!==workspace){enter(target.page)}
        else window.dispatchEvent(new CustomEvent('agro:studio:located',{detail:location}))
        respond?.(true)
      }catch(cause){reportError(cause);respond?.(false)}
    }
    window.addEventListener('agro:studio:locate',locate)
    return()=>{navigationEpoch.current++;window.removeEventListener('agro:studio:locate',locate)}
  },[selectedRobot?.id,workspace])
  function openRobotManager(section:'create'|'manage'|'import'='manage'){
    projectTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setProjectSection(section)
    setProjectPicker(true)
  }
  useEffect(()=>{
    if(!projectPicker||!client)return
    void reloadRobots(client,true)
    const timer=setInterval(()=>{if(!projectBusy.current)void reloadRobots(client,true)},2000)
    return()=>clearInterval(timer)
  },[projectPicker,client])
  useEffect(()=>{
    if(!projectPicker)return
    const previous=projectTrigger.current
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||isComposingKey(event)||document.querySelector('dialog[open]'))return
      if(event.key==='Escape'){event.preventDefault();if(!projectBusy.current)setProjectPicker(false)}
      if(event.key==='Tab'){
        const elements=Array.from(projectSheet.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')||[]).filter(element=>element.tabIndex>=0&&!element.closest('[hidden],[inert]')&&element.getClientRects().length)
        const first=elements[0],last=elements.at(-1)
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
      }
    }
    window.addEventListener('keydown',key)
    return()=>{
      window.removeEventListener('keydown',key)
      const target=previous?.isConnected&&previous!==document.body&&!previous.closest('[inert],[hidden]')?previous:document.querySelector<HTMLElement>('.bar-robot')
      target?.focus({preventScroll:true})
    }
  },[projectPicker])

  function openSearch(){
    if(projectPicker||pending||document.querySelector('dialog[open]'))return
    rail.close();setSearch(true)
  }
  useEffect(()=>{
    function shortcuts(event:KeyboardEvent){
      if(event.defaultPrevented||isComposingKey(event)||projectPicker||pending||document.querySelector('dialog[open], [popover]:popover-open:not([inert])'))return
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='k'){
        event.preventDefault();openSearch()
      }
      if(!event.altKey||event.ctrlKey||event.shiftKey||event.metaKey)return
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
        event.preventDefault()
        rail.close()
        if(event.key==='ArrowLeft'&&canBack)history.back()
        if(event.key==='ArrowRight'&&canForward)history.forward()
      }
    }
    window.addEventListener('keydown',shortcuts)
    return()=>window.removeEventListener('keydown',shortcuts)
  },[projectPicker,pending,canBack,canForward,rail.overlay])
  const pageKey=workspace+':'+(robotDirectory?.selected_id||'none')
  const page=useContentArrival(pageKey)
  const chrome={workspace,text,navigate,manage:openRobotManager,rail}

  return <LocaleProvider language={settings.language}><LayoutGroup id={motionScope}>
    <div className={`app atil-shell ${settings.compact ? 'compact' : ''} ${canEditRobot && ['overview','system','editor','runtime','records'].includes(workspace) ? 'app-studio atil-workspace' : ''}`}>
      <WorkbenchBar {...chrome} back={canBack} forward={canForward} robot={selectedRobot?.name} connected={!!observation} lastSeen={lastSeen} search={openSearch}>
        <div className="title-actions"><button disabled={pending} className="title-button" aria-label={text.appearance} onClick={() => setSettings({ ...settings, theme: document.documentElement.dataset.theme === 'light' ? 'dark' : 'light' })}><Icon name={settings.theme==='dark'?'sun':'moon'} /></button>
          <button disabled={pending} className="title-button" aria-label={text.openSettings} onClick={() => navigate('settings')}><Icon name="settings" /></button>
          {window.agroDesktop && <div className="window-controls">
            <button className="title-button" aria-label={text.minimizeWindow} onClick={() => void window.agroDesktop?.minimize()}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg></button>
            <button className="title-button" aria-label={text.maximizeWindow} onClick={() => void window.agroDesktop?.maximize()}><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1" /></svg></button>
            <button className="title-button window-close" aria-label={text.closeWindow} onClick={async() => {if(await requestNavigation())void window.agroDesktop?.close()}}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" /></svg></button>
          </div>}</div>
      </WorkbenchBar>
      <div className="shell" inert={pending||projectPicker||search}>
        <WorkbenchSidebar {...chrome}/>
        <section className="content-wrap" inert={rail.overlay}>
          <main className="content"><div key={pageKey} ref={page} className="page page-enter">
          <div className="page-heading"><div><p className="eyebrow">AGROTECH · WORKSPACE</p><h1>{workspace === 'settings' ? text.settingsTitle : text[workspace]}</h1><p className="page-description">{workspace === 'settings' ? text.settingsHint : text[workspace === 'overview' ? 'overviewHint' : workspace === 'system' ? 'systemHint' : workspace === 'editor' ? 'editorHint' : workspace === 'records' ? 'recordsHint' : 'runtimeHint']}</p></div>
            {client && <div className="buttons"><button disabled={busy} onClick={refresh}><Icon name="refresh" />{text.refresh}</button></div>}
          </div>
          {workspace === 'settings' ? <>
            <div className="workspace-grid settings-grid">
              <Panel title={text.appearance} subtitle={text.theme} icon="sun"><Segmented label={text.theme} value={settings.theme} options={[{ value: 'system', label: text.followSystem }, { value: 'dark', label: text.dark }, { value: 'light', label: text.light }]} onChange={value => setSettings({ ...settings, theme: value as Settings['theme'] })} /></Panel>
              <Panel title={text.language} icon="settings"><Segmented label={text.language} value={settings.language} options={[{ value: 'zh', label: t("中文") }, { value: 'en', label: 'English' }]} onChange={value => setSettings({ ...settings, language: value as Settings['language'] })} /></Panel>
              <Panel title={text.layout} icon="templates"><label className="toggle"><input type="checkbox" checked={settings.compact} onChange={event => setSettings({ ...settings, compact: event.target.checked })} />{text.compact}</label></Panel>

            </div>
            {!window.agroDesktop && <Panel title={t("浏览器调试连接")} subtitle={t("请输入本机会话凭据")} icon="plug">
              <form onSubmit={connect}>
                <Field label={text.session}><input ref={credential} type="password" autoComplete="off" spellCheck={false} required aria-label={text.session} /></Field>
                <div className="buttons"><label className="file-button">{text.sessionFile}<input ref={fileInput} type="file" aria-label={text.sessionFile} onChange={async event => {
                  const file=event.target.files?.[0];const revision=++fileRead.current
                  if(!file)return
                  try {if(file.size>4096)throw new Error();const token=(await file.text()).trim()
                    if(revision!==fileRead.current||active.current)return
                    if(!token)throw new Error();if(credential.current)credential.current.value=token;setError(null)
                  }catch{if(revision===fileRead.current)setError('fileError')}
                  finally{if(revision===fileRead.current&&fileInput.current)fileInput.current.value=''}
                }}/></label><button type="submit" className="primary" disabled={busy}>{text.connect}</button></div>
              </form>
              {client&&<button onClick={disconnect}>{t("断开浏览器观察")}</button>}
            </Panel>}

          </> : <>
          <div className={`observation-bar ${observation ? '' : 'unobserved'}`} role="status">
            <span className={`dot ${observation ? 'live' : ''}`} />
            <strong>{observation ? text.connected : text.offline}</strong>
            <span>{text.lastSeen} · {lastSeen ? lastSeen.toLocaleString(settings.language === 'zh' ? 'zh-CN' : 'en') : text.never}</span>
            <span className="endpoint">{selectedRobot?.name || t("机器人系统工作台")}</span>
          </div>
          {error && <p className="error" role="alert">{text[error]}</p>}
          {!selectedRobot&&<><RobotLibrary initialSection="create" client={client} directory={robotDirectory} onRefresh={refreshProjects} onReconnect={reconnectLocal} onNavigate={navigate}/>{!client&&<button className="primary" onClick={()=>navigate('settings')}>{t("连接本机服务 →")}</button>}</>}
          {client && <>
            {workspace === 'overview' && selectedRobot && <RobotConnection key={selectedRobot.id} robotId={selectedRobot.id} client={client} observation={observation} language={settings.language} changed={refreshProjects} onNavigate={navigate}/>}
            {workspace === 'system' && selectedRobot && <RosTaskLibrary key={selectedRobot.id} robotId={selectedRobot.id} client={client} observation={observation} language={settings.language} changed={refreshProjects} onNavigate={navigate}/>}
             {workspace === 'editor' && canEditRobot && <><TaskWorkspace key={selectedRobot?.id} robotId={selectedRobot?.id} client={client} observation={observation} language={settings.language} changed={() => observe(client)} configured={canUseRobot} onNavigate={navigate} /></>}
             {(workspace === 'runtime'||workspace==='records') && canEditRobot && <RuntimeConsole key={selectedRobot?.id} robotId={selectedRobot?.id} client={client} observation={observation} language={settings.language} changed={() => observe(client)} onNavigate={navigate} initialHistory={workspace==='records'}/>}
          </>}

          </>}
          </div></main>
        </section>
      </div>
    </div>
    <AnimatePresence>{projectPicker&&<PresenceLayer initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0,pointerEvents:'none'}}
      transition={reduced?{duration:0}:fade} className="project-sheet-backdrop"
      onMouseDown={event=>{if(event.target===event.currentTarget&&!projectBusy.current)setProjectPicker(false)}}>
      <motion.section ref={projectSheet} layout={reduced?false:'position'}
        initial={reduced?false:{opacity:0,y:8,scale:.985}} animate={{opacity:1,y:0,scale:1}}
        exit={{opacity:0,y:reduced?0:4,scale:reduced?1:.99,transition:reduced?{duration:0}:fade}}
        transition={reduced?{duration:0}:{...springs.panel,opacity:fade}} className="project-sheet"
        role="dialog" aria-modal="true" aria-label={t("机器人管理")}>
        <RobotLibrary initialSection={projectSection} client={client} directory={robotDirectory} onRefresh={refreshProjects} onReconnect={reconnectLocal} onBusyChange={value=>{projectBusy.current=value}} onClose={()=>{if(!projectBusy.current)setProjectPicker(false)}} onNavigate={next=>{setProjectPicker(false);navigate(next)}}/></motion.section></PresenceLayer>}</AnimatePresence>
    <PendingDialog open={pending} text={text} error={error ? text[error] : undefined} onClose={() => setPending(false)} actions={<span className="muted">{text.futureActions}</span>} />

    {search&&<StudioSearch key={selectedRobot?.id} client={client} robotId={selectedRobot?.id} text={text} onClose={()=>setSearch(false)} navigate={navigate} manage={openRobotManager}/>}
    <DialogHost/>
  </LayoutGroup></LocaleProvider>
}
