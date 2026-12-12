import {useEffect, useRef, useState} from 'react'
import {requestNavigation} from './components/StudioDialogs'
import type {Workspace} from './types'

function current():Workspace{
 const path=location.pathname.split('/')[2]
 return path==='system'||path==='runtime'||path==='settings'||path==='records'||path==='editor'?path:'overview'
}

// Track just the entries made by this renderer; a desktop back button must stay in Studio
export function useWorkspaceHistory(){
 const [workspace,setWorkspace]=useState(current)
 const [position,setPosition]=useState(0)
 const end=useRef(0),committed=useRef(0),epoch=useRef(0)
 useEffect(()=>{
  history.replaceState({studio:0},'')
  async function traverse(){
   const index=history.state?.studio
   if(index===committed.current)return
   const ticket=++epoch.current
   const accepted=await requestNavigation()
   if(ticket!==epoch.current)return
   if(!accepted){
    if(Number.isInteger(index))history.go(committed.current-index)
    else history.forward()
    return
   }
   committed.current=index??0
   setPosition(committed.current)
   setWorkspace(current())
  }
  window.addEventListener('popstate',traverse)
  return()=>{window.removeEventListener('popstate',traverse);epoch.current++}
 },[])
 function enter(page:Workspace,replace=false){
  const index=replace?committed.current:committed.current+1
  if(replace)history.replaceState({studio:index},'','/ui/'+page)
  else{history.pushState({studio:index},'','/ui/'+page);end.current=index}
  committed.current=index
  setPosition(index)
  setWorkspace(page)
 }
 return {workspace,enter,epoch,canBack:position>0,canForward:position<end.current}
}
