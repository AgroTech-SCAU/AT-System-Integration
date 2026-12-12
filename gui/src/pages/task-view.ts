import {preferredScrollBehavior} from '../motion'

export type TaskPanel='editor'|'browser'|'inspector'
export type TaskViewAnchor={field:string;offset:number;editor:number;inspector:number;browser:number}

const part=(root:HTMLElement,selector:string)=>root.querySelector<HTMLElement>(selector)
export function taskAnchor(root:HTMLElement,section:string):TaskViewAnchor{
 const active=document.activeElement
 const button=active instanceof HTMLElement&&root.contains(active)&&active.dataset.studioField?.startsWith('workspace-')?
  active:taskField(root,'workspace-'+section)
 const editor=part(root,'.ros-editor')
 return {
  field:button?.dataset.studioField||'workspace-'+section,
  offset:button&&editor?button.getBoundingClientRect().top-editor.getBoundingClientRect().top:0,
  editor:editor?.scrollTop||0,inspector:part(root,'.ros-inspector')?.scrollTop||0,browser:part(root,'.ros-browser-items')?.scrollTop||0
 }
}

function taskField(root:HTMLElement,field:string){
 return part(root,'[data-studio-field="'+CSS.escape(field)+'"]')
}

export function fieldPath(control:HTMLElement){
 const schema=control.closest<HTMLElement>('[data-schema-path]')
 const scope=schema?.closest<HTMLElement>('[data-schema-root]')?.dataset.schemaRoot||'payload'
 return schema?scope+'.'+schema.dataset.schemaPath:control.closest<HTMLElement>('[data-studio-field]')?.dataset.studioField
}

export function taskControl(root:HTMLElement,section:string,field?:string){
 const area=part(root,'[data-task-section="'+CSS.escape(section)+'"]')
 let target=field&&taskField(root,field)
 if(!target&&field){
  const [scope,...path]=field.split('.')
  if(['payload','stop_payload','stop_observation'].includes(scope)){
   const form=scope==='payload'?area:part(root,'[data-schema-root="'+scope+'"]')
   target=form&&(part(form,'[data-schema-path="'+CSS.escape(path.join('.'))+'"]')||part(form,'.schema-field'))
  }else target=taskField(root,scope)
 }
 const controls='input:not([type=hidden]),select,textarea,button'
 if(target)return target.matches(controls)?target:part(target,controls)
 if(!area)return null
 return part(area,'[aria-invalid=true],.ros-port-row input,.schema-field input,textarea')||part(area,controls)
}

// Wait for the requested field, including any expanding panels above it
export function focusWhenVisible(root:HTMLElement,resolve:()=>HTMLElement|null,restored?:(target:HTMLElement)=>void){
 let frame=0
 const observer=new MutationObserver(schedule)
 const sizes=new ResizeObserver(schedule)
 function finish(){cancelAnimationFrame(frame);observer.disconnect();sizes.disconnect()}
 function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(check)}
 function check(){
  if(!root.isConnected){finish();return}
  if(root.closest('[hidden],[inert]'))return
  const target=resolve()
  if(!target||target.matches(':disabled'))return
  const details=target.closest('details:not([open])')
  if(details){details.setAttribute('open','');return}
  const card=target.closest('.disclosure-card-collapse[inert]')
  if(card){
   const toggle=card.closest('.disclosure-card')?.querySelector<HTMLButtonElement>(':scope > header .disclosure-card-toggle')
   if(toggle&&!toggle.disabled&&toggle.getAttribute('aria-expanded')==='false')toggle.click()
   return
  }
  if(!target.getClientRects().length)return
  for(let node=target.parentElement;node&&node!==root;node=node.parentElement){
   if(node.classList.contains('disclosure-card-collapse')&&node.clientHeight+1<node.scrollHeight){
    sizes.observe(node)
    return
   }
  }
  finish()
  if(restored)restored(target)
  else{
   target.focus({preventScroll:true})
   target.scrollIntoView({block:'center',behavior:preferredScrollBehavior()})
  }
 }
 observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','disabled','inert','data-task-ready','open']})
 sizes.observe(root)
 schedule()
 return finish
}

export function restoreTaskAnchor(root:HTMLElement,anchor:TaskViewAnchor,onRestored:()=>void){
 return focusWhenVisible(root,()=>{
  if(part(root,'[data-task-ready="false"]'))return null
  return taskField(root,anchor.field)||part(root,'[data-task-section="provider"] .disclosure-card-toggle')
 },target=>{
  const editor=part(root,'.ros-editor'),inspector=part(root,'.ros-inspector'),browser=part(root,'.ros-browser-items')
  if(inspector)inspector.scrollTop=anchor.inspector
  if(browser)browser.scrollTop=anchor.browser
  if(editor){
   editor.scrollTop=anchor.editor
   const box=target.getBoundingClientRect()
   // The window may have narrowed or the provider may have changed while the task was away
   const offset=Math.max(0,Math.min(anchor.offset,editor.clientHeight-box.height))
   editor.scrollTop+=box.top-editor.getBoundingClientRect().top-offset
  }
  target.focus({preventScroll:true})
  if(document.activeElement===target)onRestored()
 })
}
