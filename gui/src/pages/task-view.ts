import {preferredScrollBehavior} from '../motion'

export type TaskPanel='editor'|'browser'|'inspector'
export type TaskViewAnchor={field:string;offset:number;editor:number;inspector:number;browser:number}

const part=(root:HTMLElement,selector:string)=>root.querySelector<HTMLElement>(selector)
export function taskAnchor(root:HTMLElement,section:string):TaskViewAnchor{
 const active=document.activeElement
 const button=active instanceof HTMLElement&&root.contains(active)?active:null
 const editor=part(root,'.ros-editor')
 return {
  field:button?.dataset.studioField||'workspace-'+section,
  offset:button&&editor?button.getBoundingClientRect().top-editor.getBoundingClientRect().top:0,
  editor:editor?.scrollTop||0,inspector:part(root,'.ros-inspector')?.scrollTop||0,browser:part(root,'.ros-browser-items')?.scrollTop||0
 }
}

export function taskField(root:HTMLElement,field:string){
 return part(root,'[data-studio-field="'+CSS.escape(field)+'"]')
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
   editor.scrollTop+=target.getBoundingClientRect().top-editor.getBoundingClientRect().top-anchor.offset
  }
  target.focus({preventScroll:true})
  if(document.activeElement===target)onRestored()
 })
}
