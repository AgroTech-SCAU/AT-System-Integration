// Exercise the packaged renderer without a live service, ROS graph or device
const {spawnSync}=require('node:child_process')
const {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync}=require('node:fs')
const {join,extname}=require('node:path')
const {tmpdir}=require('node:os')
const assert=require('node:assert/strict')
const {setTimeout:delay}=require('node:timers/promises')

if(!process.versions.electron){
 const folder=mkdtempSync(join(tmpdir(),'agro-desktop-'))
 const env={...process.env,AGRO_GUI_DIST:join(folder,'dist'),TEST_FOLDER:folder}
 delete env.ELECTRON_RUN_AS_NODE
 delete env.DISPLAY
 delete env.WAYLAND_DISPLAY
 try{
  function run(command,args){
   const result=spawnSync(command,args,{env,stdio:'inherit',timeout:120000})
   if(result.error)throw result.error
   assert.equal(result.status,0)
  }
  run(process.execPath,[join(require.resolve('vite/package.json'),'..','bin','vite.js'),'build'])
  run(require('electron'),['--ozone-platform=headless','--screen-info={1920x1200}',__filename])
 }finally{rmSync(folder,{recursive:true,force:true})}
 return
}

const {app,BrowserWindow,session}=require('electron')
const dist=process.env.AGRO_GUI_DIST
app.setPath('userData',process.env.TEST_FOLDER)
app.disableHardwareAcceleration()

const robot={id:'robot_test',name:'演示机械臂',content:{},storage_path:'/demo/workspaces/integration/demo-arm-simulation'}
const workspace={id:'workbench',name:'工位控制',mode:'source',path:'/demo',icon:'arm',interface_count:1,available_count:1,pending_count:0,conflicts_with:[],diagnostics:[],used_by:0}
const ros_type='demo/action/Position'
const declaration={kind:'action',role:'server',ros_type,name:'/move',node:'arm',status:'resolved',source:'move.py',configuration:[],line:5}
const endpoints=[{...declaration,id:'provider'},{...declaration,id:'client',role:'client'},{...declaration,id:'third',role:'client',name:'/return'}]
const foundation='demo/action/Standard'
const machine={
 id:'machine_main',name:'工位搬运',
 document:{initial:'root',variables:{},states:[{id:'root',label:'工作流',initial:'work'},{id:'work',label:'搬运',parent:'root'},{id:'done',label:'已结束',parent:'root'}],transitions:[{source:'work',target:'done',event:'completed'}]},
 layout:{positions:{work:[80,180],done:[338,180]},runtime_view:{
  metrics:[{label:'已完成',path:'completed',unit:'件'}],
  outcomes:{done:{title:'已收尾，仍有工件缺失',description:'请查看运行附件'}},
  artifacts:{groups:'stations'}
 }}
}
const failed={id:'session_late',machine_id:machine.id,name:machine.name,definition:machine,active:'done',status:'FAILED',started_at:'2026-01-01T11:00:00Z',finished_at:'2026-01-01T11:01:00Z',variables:{completed:2},events:[],behaviors:[],operations:[]}
const other={...failed,id:'session_early',status:'STOPPED',started_at:'2026-01-01T10:58:00Z'}
const manifest={
 groups:[{label:'工位 A',status:'记录不全',message:'待复核',items:[
  {id:'a',label:'左侧',available:true,status:'已记录',metadata:{'坐标 · mm':[1,2,3]}},
  {id:'b',label:'右侧',available:false,status:'缺失',metadata:{'原因':'未返回图像'}},
 ]},{label:'工位 B',status:'已完成',items:[{id:'c',label:'正面',available:true,status:'已记录',metadata:{}}]}],
 summary:{'已记录':2,'缺失':1,'已核对':true},
}
const calls=[]
let machines=[machine,{...machine,name:'另一流程',id:'machine_alt'}]
function running(status,state){
 return {...failed,id:'session_active',status,active:'work',stop_confirmed:false,finished_at:null,
  operations:[{operation_id:'rosop_demo',state,stop_state:'UNCONFIRMED'}]}
}
let current=running('RUNNING','RUNNING')
const image='data:image/png;base64,'+readFileSync(join(dist,'brand','arm.png')).toString('base64')
function fixture(path,body){
 if(path==='/ros/interface-workspaces/resolve'){
  const types=[{ros_type,workspace_ids:[workspace.id],available:true,schema_id:'custom'}]
  if(body.foundation_types?.includes(foundation))types.push({ros_type:foundation,workspace_ids:[],foundation:true,available:true,schema_id:'standard'})
  return {workspace_ids:[workspace.id],types,foundation_types:[foundation],communications:endpoints,diagnostics:[],conflicts:[]}
 }
 return {
  '/system/status':{state:'STOPPED'},'/packages':{packages:[]},'/control/status':{},'/tasks':{tasks:[]},
  '/robot-profiles/robot_test/dependencies':{storage_path:robot.storage_path,references:[]},
  '/robot-systems':{systems:[robot],selected_id:robot.id,active:false},
  '/ros/connection':{domain_id:95,namespace:'/'},'/ros/tasks':{tasks:[]},'/ros/task-uses':{uses:{}},'/ros/resources':{resources:[]},
  '/ros/interface-workspaces':{workspaces:[workspace],default_workspace_ids:[workspace.id],foundation:{path:'/demo',candidates:[],status:'ready'}},
  '/ros/interface-workspaces/workbench/communications':{endpoints,profiles:[],profile:'',arguments:{},notices:[]},
  '/ros/interface-workspaces/workbench/environment':{setup:'/demo/setup.bash',candidates:['/demo/python'],active:null,loaded:false,report:null},
  '/ros/schema':{schema_id:'standard',fields:{},field_types:{},output_fields:{success:false,stopped:false,message:''}},
  '/deployment/modules':{modules:[]},'/deployment/status':{state:'STOPPED',modules:[]},'/deployment/readiness':{prepare_ready:true,offline_ready:true,modules:[]},
  '/state-machines':{machines},'/state-machines/status':{session:current},'/management/jobs':{jobs:[]},
  '/trees/behaviors':{definitions:[]},'/studio/task-runs':{tasks:[]},'/studio/flow-runs':{runs:[other,failed]},
  '/studio/flow-runs/session_late':failed,'/studio/flow-runs/session_early':other,
  '/studio/flow-runs/session_late/artifacts':manifest,
  '/studio/flow-runs/session_late/artifacts/a':{image},
  '/studio/flow-runs/session_late/artifacts/c':{image:'data:image/png;base64,broken'},
  '/studio/flow-runs/session_early/artifacts':{groups:[],summary:{}},
 }[path]
}
const failures=[]
const held=new Map()
function holdRequest(path){
 const arrival=Promise.withResolvers(),response=Promise.withResolvers()
 held.set(path,{arrival,response})
 return {
  wait:async()=>assert(await Promise.race([arrival.promise,delay(5000,false)]),'No request to '+path),
  reply:response.resolve,
 }
}
async function serve(request){
 const {pathname:path,origin}=new URL(request.url)
 assert.equal(origin,'http://127.0.0.1')
 if(path.startsWith('/ui/')){
  const extension=extname(path)
  if(!extension){
   const html=readFileSync(join(dist,'index.html'),'utf8').replace('<head>','<head><script>window.agroDesktop={connectLocal:async()=>"offline"}</script>')
   return new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8'}})
  }
  return new Response(readFileSync(join(dist,path.slice(4))),{headers:{'Content-Type':{'.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'}[extension]}})
 }
 const body=request.method==='GET'?null:await request.json()
 calls.push({path,body})
 if(request.headers.get('Authorization')!=='Bearer offline')failures.push('Missing credentials on '+path)
 const pending=held.get(path)
 if(pending){
  held.delete(path)
  pending.arrival.resolve(true)
  return Response.json(await pending.response.promise)
 }
 const result=fixture(path,body)
 if(!result){failures.push('Unexpected request '+path);return Response.json({}, {status:404})}
 return Response.json(result)
}
async function test(){
 session.defaultSession.protocol.handle('http',serve)
 const win=new BrowserWindow({width:1300,height:900,frame:false,show:true,webPreferences:{backgroundThrottling:false}})
 const page=win.webContents
 page.on('console-message',({level,message})=>{if(level==='error')failures.push(message)})
 const js=code=>page.executeJavaScript(code)
 async function until(condition){
  for(let i=0;i<120;i++){
   if(await js(condition))return
   await delay(50)
  }
  throw new Error('Timeout '+condition+'\n'+await js('document.body.innerText.slice(-650)'))
 }
 async function click(selector){
  const node='document.querySelector('+JSON.stringify(selector)+')'
  await until(node+' && !'+node+'.disabled')
  await js(node+'.click()')
 }
 async function pointerClick(selector){
  const point=await js(`(()=>{
   const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
   return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}
  })()`)
  page.sendInputEvent({type:'mouseMove',...point})
  for(const type of ['mouseDown','mouseUp'])page.sendInputEvent({type,...point,button:'left',clickCount:1})
 }
 async function openSection(){
  await pointerClick('.bar-section')
  await until('document.querySelector(".bar-section").ariaExpanded==="true" && document.activeElement.matches(".bar-menu:popover-open button")')
 }
 async function sectionClosed(){
  await until('document.querySelector(".bar-section").ariaExpanded==="false" && !document.querySelector(".bar-menu:popover-open")')
 }
 function press(keyCode,modifiers=[]){
  for(const type of ['keyDown','keyUp'])page.sendInputEvent({type,keyCode,modifiers})
 }
 // Verify rendered glyphs, since a Latin-only font can still pass CSS font-family checks
 async function checkMaple(...selectors){
  await js('document.fonts.ready.then(()=>true)')
  page.debugger.attach('1.3')
  try{
   const command=(method,params={})=>page.debugger.sendCommand(method,params)
   await command('DOM.enable')
   await command('CSS.enable')
   const {root}=await command('DOM.getDocument')
   for(const selector of selectors){
    const {nodeId}=await command('DOM.querySelector',{nodeId:root.nodeId,selector})
    const {fonts}=await command('CSS.getPlatformFontsForNode',{nodeId})
    assert(fonts.length&&fonts.every(f=>f.isCustomFont&&/^MapleMono-CN-.*Italic$/.test(f.postScriptName)),selector+' '+JSON.stringify(fonts))
   }
  }finally{page.debugger.detach()}
 }
 async function shot(name){
  if(!process.env.AGRO_TEST_SHOTS)return
  await delay(400)
  mkdirSync(process.env.AGRO_TEST_SHOTS,{recursive:true})
  writeFileSync(join(process.env.AGRO_TEST_SHOTS,name+'.png'),(await page.capturePage()).toPNG())
 }
 try{
  await win.loadURL('http://127.0.0.1/ui/overview')
  await js('document.documentElement.dataset.theme="dark"')
  await until('document.querySelector(".iw-provider-check")?.innerText.includes("仅客户端 1")')
  const icon='document.querySelector(".iw-overview-title img")'
  await until(icon+'.naturalWidth>0')
  assert.equal(await js(icon+'.offsetWidth'),44)
  assert.equal(await js('document.querySelector(".iw-workspaces img").offsetWidth'),28)
  assert.match(await js('document.querySelector(".iw-provider-check").innerText'),/服务端 1/)
  await shot('workspace')
  await js('document.fonts.ready.then(()=>true)')
  for(const target of ['.bar-section','.bar-space','.sidebar .nav-caption','.bar-menu [aria-current]']){
   await openSection()
   assert.equal(await js('getComputedStyle(document.querySelector(".titlebar")).webkitAppRegion'),'no-drag')
   await pointerClick(target)
   await sectionClosed()
   assert.equal(await js('location.pathname'),'/ui/overview')
  }
  assert.equal(await js('getComputedStyle(document.querySelector(".titlebar")).webkitAppRegion'),'drag')
  await openSection()
  press('Tab')
  await sectionClosed()
  await until('document.activeElement.matches(".bar-search")')
  await openSection()
  press('Tab',['shift'])
  await sectionClosed()
  await until('document.activeElement.matches(".bar-section")')
  await openSection()
  win.blur()
  await sectionClosed()
  win.focus()
  await openSection()
  win.setContentSize(720,640)
  await sectionClosed()
  win.setContentSize(1300,900)
  await until('innerWidth===1300')
  // innerWidth can change before the resize event that dismisses the menu
  await js('new Promise(resolve=>requestAnimationFrame(resolve))')
  await openSection()
  await pointerClick('.bar-robot')
  await sectionClosed()
  await until('document.querySelector(".profile-resources")?.innerText.includes("路径已就绪")')
  await checkMaple('.robot-row-description strong','.project-path>span:last-child')
  for(const [width,height] of [[1074,774],[640,480]]){
   win.setContentSize(width,height)
   await until('innerWidth==='+width)
   await js('document.fonts.ready.then(()=>true)')
   const layout=await js(`(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect()
    const dialog=rect('.project-sheet'),bar=rect('.robot-manager-toolbar'),res=rect('.profile-resources')
    const font=s=>parseFloat(getComputedStyle(document.querySelector(s)).fontSize)
    return {space:Math.min(res.left-dialog.left,dialog.right-res.right,dialog.bottom-res.bottom),
     offset:Math.max(Math.abs(bar.left-res.left),Math.abs(bar.right-res.right)),
     title:font('.robot-row-description strong'),body:font('.robot-row-description small')}
   })()`)
   assert(layout.space>=12&&layout.offset<2&&layout.title>=15&&layout.body>=13,JSON.stringify(layout))
   await shot('robot-manager-'+width)
  }
  await click('.profile-resources .disclosure-card-toggle')
  await until('document.querySelector(".profile-resources.is-open")')
  await js('document.querySelector(".profile-resources .disclosure-card-toggle").focus()')
  press('Escape')
  await until('!document.querySelector(".profile-resources.is-open")')
  assert(await js('document.activeElement.matches(".profile-resources .disclosure-card-toggle")'))
  press('Escape')
  await until('!document.querySelector(".project-sheet")')
  win.setContentSize(1300,900)
  await until('innerWidth===1300')
  press('K',['control'])
  await until('document.activeElement.matches(".studio-search input")')
  await page.insertText('搬运')
  await until('document.querySelector(".studio-search [aria-selected=true] span")?.textContent==="搬运"')
  press('Escape')
  await until('!document.querySelector(".studio-search")')
  page.debugger.attach('1.3')
  try{
   await page.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
   await until('matchMedia("(prefers-reduced-motion: reduce)").matches')
   await click('.rail-toggle')
   await until('document.querySelector(".sidebar").offsetWidth===54')
   await click('.rail-toggle')
   await until('document.querySelector(".sidebar").offsetWidth===200')
  }finally{page.debugger.detach()}
  win.setContentSize(1000,720)
  await until('innerWidth===1000')
  await shot('narrow')
  await click('.sidebar nav button:nth-of-type(2)')
  await until('document.querySelector(".ros-workbench")')
  await shot('tasks')
  await openSection()
  press('Escape')
  await sectionClosed()
  await until('document.activeElement.matches(".bar-section")')
  press('Left',['alt'])
  await until('location.pathname==="/ui/overview" && document.querySelector(".iw-content")')
  await openSection()
  await pointerClick('.bar-menu button:nth-child(2)')
  await sectionClosed()
  await until('location.pathname==="/ui/system" && document.querySelector(".ros-workbench")')
  press('Left',['alt'])
  await until('location.pathname==="/ui/overview" && document.querySelector(".iw-content")')
  press('Right',['alt'])
  await until('location.pathname==="/ui/system" && document.querySelector(".ros-workbench")')
  await click('[aria-label="接口类型"]')
  await until('document.querySelector(".ros-select-options")?.innerText.includes("基础库")')
  await click('.ros-select-options [role=option]:last-child')
  await until('document.body.innerText.includes("自动检查 success 为 true")')
  await until('!document.querySelector(".ros-select-options")')
  assert(calls.some(call=>call.body?.foundation_types?.includes(foundation)))
  await js(`const section=document.querySelector('[aria-label="成功条件"]').closest(".disclosure-card");section.querySelector("button").click();section.scrollIntoView({block:"center"})`)
  await shot('foundation')
  await click('[aria-label="成功条件"]')
  await until('document.querySelector(".ros-select-options")?.innerText.includes("仅检查通信成功")')
  await click('.ros-select-options [role=option]:nth-of-type(2)')
  await until('document.body.innerText.includes("即使响应中 success 为 false")')
  await click('.bar-trail button:first-child')
  await click('.studio-dialog-actions button:first-of-type')
  await until('location.pathname==="/ui/system" && !document.querySelector(".studio-dialog-actions")')
  assert(await js('document.body.innerText.includes("即使响应中 success 为 false")'))
  await click('.sidebar nav button:first-child')
  await click('.studio-dialog-actions button:nth-of-type(2)')
  await until(icon+'?.naturalWidth>0')
  assert.equal(await js(icon+'.offsetWidth'),44)
  win.setContentSize(1300,900)
  await click('.sidebar nav button:nth-of-type(4)')
  await until('document.querySelector(".runtime-summary-heading h2")?.innerText==="搬运"')
  assert(!await js('!!document.querySelector(".runtime-review-note,.ros-stop-message,.run-artifacts")'))
  assert(!calls.some(call=>call.path.includes('/artifacts')))
  await until('document.querySelector(".runtime-flow-graph .wb-node-title")?.getBoundingClientRect().width>0')
  await checkMaple('.runtime-flow-graph .wb-node-title')
  await shot('running')
  const cancel=holdRequest('/state-machines/stop')
  await click('.run-console-header button[title="取消活动任务并保留子系统"]')
  await cancel.wait()
  await click('.sidebar nav button:first-child')
  await until('document.querySelector(".runtime-notice")?.innerText.includes("正在提交停止请求")')
  assert.equal(await js('location.pathname'),'/ui/runtime')
  current=running('STOPPING','CANCELING')
  cancel.reply({accepted:true})
  await until('document.querySelector(".runtime-summary-heading h2")?.innerText.includes("正在停止")')
  assert(!await js('!!document.querySelector(".runtime-review-note,.ros-stop-message")'))
  current={...running('FAILED','UNKNOWN'),definition:{...machine,layout:{positions:{}}}}
  await until('document.querySelector(".runtime-review-note")&&document.querySelector(".ros-stop-message")')
  assert(await js('document.querySelector(".run-launch .primary").disabled'))
  assert(!calls.some(call=>call.path.includes('/artifacts')))
  current=failed
  await until('document.querySelector(".artifact-preview img")?.naturalWidth>0')
  assert.match(await js('document.body.innerText'),/已收尾，仍有工件缺失/)
  assert.match(await js('document.querySelector(".run-artifacts header").innerText'),/是/)
  assert(await js('document.querySelector(".runtime-flow-graph .wb-edge-line").getTotalLength()<50'))
  assert.equal(await js('Array.from(document.querySelectorAll("button")).filter(b=>b.innerText==="停止工作流与子系统").length'),1)
  await shot('runtime')
  const split=await js(`(()=>{const d=document.querySelector('.runtime-divider'),r=d.getBoundingClientRect()
   return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),width:Number(d.ariaValueNow)}})()`)
  const mouse=(type,x)=>page.sendInputEvent({type,x,y:split.y,button:'left',clickCount:1})
  mouse('mouseDown',split.x)
  mouse('mouseMove',split.x-48)
  await until('Number(document.querySelector(".runtime-divider").ariaValueNow)==='+ (split.width+48))
  press('Escape')
  mouse('mouseUp',split.x-48)
  await until('Number(document.querySelector(".runtime-divider").ariaValueNow)==='+split.width)
  await click('.runtime-dock [aria-label="停靠到底部"]')
  await until('document.querySelector(".runtime-divider").ariaOrientation==="horizontal"')
  await js('document.querySelector(\'.runtime-dock [aria-label="放大对照区"]\').focus()')
  await click('.runtime-dock [aria-label="放大对照区"]')
  await until('document.querySelector(".runtime-stage.is-focused")')
  press('Escape')
  await until('document.querySelector(".runtime-divider")')
  await click('.runtime-dock [aria-label="停靠到右侧"]')
  await until('document.querySelector(".runtime-divider").ariaOrientation==="vertical"')
  await js('document.querySelector(".run-artifacts").scrollIntoView({block:"center"})')
  await shot('attachments')
  await click('.artifact-preview button')
  await until('document.querySelector(".artifact-dialog[open]")')
  await click('.artifact-dialog button')
  await click('.artifact-missing')
  await until('document.querySelector(".artifact-preview").innerText.includes("未返回图像")')
  assert(!calls.some(call=>call.path.endsWith('/artifacts/b')))
  await click('.artifact-groups section:last-child button')
  await until('document.querySelector(".artifact-image").innerText.includes("图像无法解码")')
  await click('.run-launch input[type=checkbox]')
  await js('const selector=document.querySelector(".run-launch select");selector.value="machine_alt";selector.dispatchEvent(new Event("change",{bubbles:true}))')
  await until('!document.querySelector(".run-launch input[type=checkbox]").checked&&!document.querySelector(".run-artifacts")')
  await click('.run-console-header nav button:nth-child(3)')
  await click('.runtime-run-picker button:first-child')
  await until('document.querySelector(".artifact-preview img")?.naturalWidth>0')
  win.setContentSize(1000,720)
  await js('document.documentElement.dataset.theme="light";document.querySelector(".run-artifacts").scrollIntoView({block:"center"})')
  await shot('history')
  await click('.runtime-run-picker button:last-child')
  await until('document.querySelector(".run-artifacts")?.innerText.includes("本次运行暂无附件")')
  assert(!await js('!!document.querySelector(".artifact-preview")'))
  current=null;machines=[]
  await click('.run-console-header nav button:first-child')
  await until('document.body.innerText.includes("尚无状态流程")')
  assert(!await js('!!document.querySelector(".deployment-plan,.run-launch")'))
  await shot('empty')
  // Stop must not overtake a pending preparation or disappear with the runtime page
  machines=[machine]
  win.setContentSize(1300,900)
  const prepare=holdRequest('/deployment/prepare'),stop=holdRequest('/deployment/stop')
  const monitor=holdRequest('/management/jobs/job_stop')
  await click('.run-launch input[type=checkbox]')
  await click('.run-launch .primary')
  await prepare.wait()
  await js('Array.from(document.querySelectorAll(".run-console-header button")).find(b=>b.innerText==="停止工作流与子系统").click()')
  press('Left',['alt'])
  await until('document.querySelector(".runtime-notice")?.innerText.includes("正在提交停止请求")')
  await until('location.pathname==="/ui/runtime"')
  assert(!calls.some(call=>call.path==='/deployment/stop'))
  prepare.reply({management_job_id:'job_prepare'})
  await stop.wait()
  await click('.sidebar nav button:first-child')
  assert.equal(await js('location.pathname'),'/ui/runtime')
  stop.reply({management_job_id:'job_stop',accepted:true})
  await monitor.wait()
  await click('.sidebar nav button:first-child')
  await until('location.pathname==="/ui/overview"')
  monitor.reply({phase:'completed'})
  assert.equal(calls.filter(call=>call.path==='/deployment/stop').length,1)
  assert(!calls.some(call=>call.path.endsWith('/start')))
  assert.deepEqual(failures,[])
 }catch(error){
  console.error(failures)
  await shot('failure')
  throw error
 }finally{win.destroy()}
}
app.whenReady().then(test).then(()=>{console.log('Desktop checks passed');app.exit(0)},error=>{console.error(error);app.exit(1)})
