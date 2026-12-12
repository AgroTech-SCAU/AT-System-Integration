import {DialogHost, requestNavigation, reportError} from './components/StudioDialogs'
import {AnimatePresence, LayoutGroup, motion} from 'motion/react'
import {springs, fade, PresenceLayer, isComposingKey} from './motion'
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
function currentWorkspace(): Workspace {
  const path = location.pathname.split('/')[2]
  return path === 'overview' || path === 'system' || path === 'runtime' || path === 'settings' || path === 'records' || path === 'editor' ? path : 'overview'
}

export default function App() {
  const [settings, setSettings] = useState(loadSettings)
  const t=useMemo(()=>translator(settings.language),[settings.language])
  const motionScope=useId()
  const [workspace, setWorkspace] = useState<Workspace>(currentWorkspace)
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
  useEffect(() => {
    const back = async () => {
      if (!await requestNavigation()) { history.pushState({}, '', `/ui/${workspace}`); return }
      setWorkspace(currentWorkspace())
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [workspace])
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

  async function reloadRobots(target: ApiClient) {
    try { const directory = await target.request<RobotDirectory>('/robot-systems'); if(active.current===target) setRobotDirectory(directory) }
    catch { if(active.current===target) setRobotDirectory(null) }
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
        history.replaceState(null, '', '/ui/overview')
        setWorkspace('overview')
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
    history.pushState(null, '', '/ui/overview')
    setWorkspace('overview')
  }
  const navigationEpoch=useRef(0)
  async function navigate(next: Workspace) {
    if(next===workspace)return
    const epoch=++navigationEpoch.current
    if(!await requestNavigation()||epoch!==navigationEpoch.current)return
    history.pushState(null, '', `/ui/${next}`)
    setWorkspace(next)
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
        if(target.page!==workspace){history.pushState(null,'',`/ui/${target.page}`);setWorkspace(target.page)}
        else window.dispatchEvent(new CustomEvent('agro:studio:located',{detail:location}))
        respond?.(true)
      }catch(cause){reportError(cause);respond?.(false)}
    }
    window.addEventListener('agro:studio:locate',locate)
    return()=>{navigationEpoch.current++;window.removeEventListener('agro:studio:locate',locate)}
  },[selectedRobot?.id,workspace])
  function openRobotManager(section:'create'|'manage'|'import'='manage'){setProjectSection(section);setProjectPicker(true)}
  useEffect(()=>{
    if(!projectPicker||!client)return
    void reloadRobots(client)
    const timer=setInterval(()=>{if(!projectBusy.current)void reloadRobots(client)},2000)
    return()=>clearInterval(timer)
  },[projectPicker,client])
  useEffect(()=>{
    if(!projectPicker)return
    const previous=document.activeElement as HTMLElement|null
    const frame=requestAnimationFrame(()=>projectSheet.current?.querySelector<HTMLElement>('[data-initial-focus]')?.focus())
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||isComposingKey(event))return
      if(event.key==='Escape'){event.preventDefault();if(!projectBusy.current)setProjectPicker(false)}
      if(event.key==='Tab'){
        const elements=Array.from(projectSheet.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')||[]).filter(element=>element.tabIndex>=0&&element.getClientRects().length)
        const first=elements[0],last=elements.at(-1)
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
      }
    }
    window.addEventListener('keydown',key)
    return()=>{cancelAnimationFrame(frame);window.removeEventListener('keydown',key);if(previous?.isConnected)previous.focus()}
  },[projectPicker,projectSection])

  return <LocaleProvider language={settings.language}><LayoutGroup id={motionScope}>
    <div className={`app atil-shell ${settings.compact ? 'compact' : ''} ${canEditRobot && ['overview','system','editor','runtime','records'].includes(workspace) ? 'app-studio atil-workspace' : ''}`}>
      <header className="titlebar">
        <div className="brand-mini"><Icon name="association" /><strong>ATIL Robot Studio</strong></div>
        <span className="title-center">{selectedRobot?.name || text.brand}<span className="title-connection" title={observation ? text.connected : text.offline}><span className={`dot ${observation ? 'live' : ''}`} /></span></span>
        <div className="title-actions"><button disabled={pending} className="title-button" aria-label={text.appearance} onClick={() => setSettings({ ...settings, theme: document.documentElement.dataset.theme === 'light' ? 'dark' : 'light' })}><Icon name="sun" /></button>
          <button disabled={pending} className="title-button" aria-label={text.openSettings} onClick={() => navigate('settings')}><Icon name="settings" /></button>
          {window.agroDesktop && <div className="window-controls">
            <button className="title-button" aria-label={text.minimizeWindow} onClick={() => void window.agroDesktop?.minimize()}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10" /></svg></button>
            <button className="title-button" aria-label={text.maximizeWindow} onClick={() => void window.agroDesktop?.maximize()}><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1" /></svg></button>
            <button className="title-button window-close" aria-label={text.closeWindow} onClick={async() => {if(await requestNavigation())void window.agroDesktop?.close()}}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" /></svg></button>
          </div>}</div>
      </header>
      <div className="shell" inert={pending}>
        <aside className="sidebar">
          <button className="sidebar-project project-picker-trigger" aria-label={t("选择机器人")} aria-haspopup="dialog" aria-expanded={projectPicker} onClick={()=>openRobotManager()}><Icon name="association"/><span>{selectedRobot?.name || t("选择机器人")}</span><Icon name="chevron-down"/></button>
          <div className="sidebar-robot-actions"><button className="sidebar-new-robot" aria-label={t("新建机器人")} title={t("新建机器人")} onClick={()=>openRobotManager('create')}><Icon name="plus"/><span>{t("新建机器人")}</span></button></div>
          <p className="nav-caption">{text.workflow}</p>
          <nav aria-label={text.workflow}>
            {(['overview', 'system', 'editor', 'runtime'] as const).map(item => <button className="nav-item" key={item} title={text[item]} aria-label={text[item]} aria-current={workspace === item ? 'page' : undefined} onClick={() => navigate(item)}>
              {workspace===item&&<motion.span className="navigation-selection" layoutId="main-navigation" transition={springs.quick}/>}<Icon name={item==='overview'?'association':item==='system'?'network':item==='editor'?'git-branch':'play-circle'} /><span>{text[item]}</span>
            </button>)}
          </nav>
          <div className="sidebar-spacer" />
          <p className="nav-caption">{text.application}</p>
          <button className="nav-item" aria-label={text.settings} title={text.settings} aria-current={workspace === 'settings' ? 'page' : undefined} onClick={() => navigate('settings')}>{workspace==='settings'&&<motion.span className="navigation-selection" layoutId="main-navigation" transition={springs.quick}/>}<Icon name="settings" /><span>{text.settings}</span></button>

          <div className="runtime-card"><span className={`dot ${observation ? 'live' : ''}`} />{observation ? text.connected : text.offline}<small>{t("Studio 服务")}</small><small>{selectedRobot?.name||t("未选择机器人系统")}</small></div>
        </aside>
        <section className="content-wrap">
          <div className="top-status"><span className="breadcrumb">{text.subtitle} / {text[workspace]}</span><span className="pill">{text.localOnly}</span><span className="pill"><span className={`dot ${observation ? 'live' : ''}`} />{observation ? text.connected : text.offline}</span></div>
          <main className="content"><motion.div initial={{opacity:0}} animate={{opacity:1}} transition={fade} key={workspace+':'+(robotDirectory?.selected_id||'none')} className="page page-enter">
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
          </motion.div></main>
        </section>
      </div>
    </div>
    <AnimatePresence>{projectPicker&&<PresenceLayer initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0,pointerEvents:'none'}} transition={fade} className="project-sheet-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!projectBusy.current)setProjectPicker(false)}}><motion.section ref={projectSheet} layout initial={{opacity:0,y:10,scale:.985}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:6,scale:.99}} transition={springs.panel} className="project-sheet" role="dialog" aria-modal="true" aria-label={t("机器人管理")}><RobotLibrary initialSection={projectSection} client={client} directory={robotDirectory} onRefresh={refreshProjects} onReconnect={reconnectLocal} onBusyChange={value=>{projectBusy.current=value}} onClose={()=>{if(!projectBusy.current)setProjectPicker(false)}} onNavigate={next=>{setProjectPicker(false);navigate(next)}}/></motion.section></PresenceLayer>}</AnimatePresence>
    <PendingDialog open={pending} text={text} error={error ? text[error] : undefined} onClose={() => setPending(false)} actions={<span className="muted">{text.futureActions}</span>} />

    <DialogHost/>
  </LayoutGroup></LocaleProvider>
}
