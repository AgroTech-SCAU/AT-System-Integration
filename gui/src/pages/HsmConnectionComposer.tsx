import {useEffect,useState} from 'react'
import {AnchoredPopover} from '../components/AnchoredPopover'
import {useLocale} from '../locale'
import type {ConnectionIntent} from './HsmCanvas'
import {eventBranches,isFallback,isIdentifier,statePath,transitionPlan,type MachineDocument,type MachineState,type Scalar,type Transition} from './hsm-model'
import {guardSummary} from './hsm-routing'

export function ScalarInput({value,onChange,label,onValidity}:{value:Scalar;onChange:(value:Scalar)=>void;label:string;onValidity?:(valid:boolean)=>void}){
 const {t}=useLocale()
 const textValue=typeof value==='object'&&value!==null?JSON.stringify(value,null,2):String(value??'null')
 const [text,setText]=useState(textValue),[invalid,setInvalid]=useState(false)
 useEffect(()=>{setText(textValue);setInvalid(false);onValidity?.(true)},[textValue])
 if(typeof value==='boolean')return <select aria-label={label} value={String(value)} onChange={event=>onChange(event.target.value==='true')}><option value="false">false</option><option value="true">true</option></select>
 if(value===null)return <input aria-label={label} disabled value="null"/>
 if(typeof value==='object')return <div className="wb-json-field"><textarea aria-label={label} aria-invalid={invalid} rows={3} value={text} onChange={event=>{setText(event.target.value);try{const next=JSON.parse(event.target.value);if(next===null||typeof next!=='object')throw Error();setInvalid(false);onValidity?.(true);onChange(next)}catch{setInvalid(true);onValidity?.(false)}}}/>{invalid&&<small>{t("需要有效的 JSON 对象或数组")}</small>}</div>
 return <input aria-label={label} type={typeof value==='number'?'number':'text'} step="any" value={typeof value==='number'?text:value} aria-invalid={invalid} onChange={event=>{if(typeof value==='number'){setText(event.target.value);if(event.target.value===''||!Number.isFinite(Number(event.target.value))){setInvalid(true);onValidity?.(false);return}setInvalid(false);onValidity?.(true);onChange(Number(event.target.value))}else onChange(event.target.value)}}/>
}

export function guardDefault(document:MachineDocument,key:string):Scalar{
 const type=document.variable_contracts?.[key]?.type
 return document.variables[key]??(type==='boolean'?true:type==='integer'||type==='number'?0:type==='json'?{}:'')
}

// Match the runtime's value comparisons, including unordered JSON object keys
function equalValue(a:Scalar|undefined,b:Scalar|undefined):boolean{
 if(a===b)return true
 if((typeof a==='boolean'||typeof a==='number')&&(typeof b==='boolean'||typeof b==='number'))return Number(a)===Number(b)
 if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((value,i)=>equalValue(value,b[i]))
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(b))return false
 return Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([key,value])=>Object.hasOwn(b,key)&&equalValue(value,b[key]))
}

function matches(branch:Transition,values:Record<string,Scalar>){
 if(isFallback(branch))return true
 const guard=branch.guard!,left=values[guard.key||''],right=guard.value
 if(guard.operator==='equals'||guard.operator==='not_equals'){
  const equal=equalValue(left,right)
  return guard.operator==='equals'?equal:!equal
 }
 if(typeof left!=='number'||typeof right!=='number')return false
 return guard.operator==='greater'?left>right:guard.operator==='less'&&left<right
}

// Preview values stay local to the panel and never change the workflow's initial values
export function BranchPreview({document,edge,showLocal=false}:{document:MachineDocument;edge:Transition;showLocal?:boolean}){
 const {t}=useLocale()
 const [samples,setSamples]=useState<Record<string,Scalar>>({})
 const [invalid,setInvalid]=useState<Record<string,boolean>>({})
 const groups=statePath(document,edge.source).reverse().map(source=>({source,branches:eventBranches(document,{...edge,source})})).filter(group=>group.branches.length)
 const candidates=groups.flatMap(group=>group.branches.map(item=>item.edge))
 const keys=[...new Set(candidates.flatMap(item=>!isFallback(item)&&item.guard?.key?[item.guard.key]:[]))]
 const values=Object.fromEntries(keys.map(key=>[key,Object.hasOwn(samples,key)?samples[key]:guardDefault(document,key)]))
 const matched=keys.some(key=>invalid[key])?undefined:candidates.find(item=>matches(item,values))
 const plan=matched?transitionPlan(document,matched,matched.source===edge.source?undefined:statePath(document,edge.source)):null
 const label=(id:string)=>document.states.find(item=>item.id===id)?.label||id
 if(!showLocal&&!keys.length&&groups.length<2)return null
 return <div className="wb-match-preview">
  {groups.map(({source,branches})=>(showLocal||source!==edge.source)&&<div key={source}>
   <strong>{source!==edge.source?t('父层规则')+' · '+label(source):edge.event}</strong>
   {branches.map(({edge:item,index})=><div key={index} className="wb-match-row" aria-current={item===matched?'step':undefined}>
    <code>{isFallback(item)?t('其他情况'):guardSummary(item)}</code><span>→ {label(item.target)}</span>
   </div>)}
  </div>)}
  {keys.length>0&&<><strong>{t('试算条件')}</strong>{keys.map(key=><label key={key}><code>{key}</code>
   <ScalarInput label={t('试算值 {0}',{0:key})} value={values[key]} onValidity={valid=>setInvalid(previous=>!!previous[key]===!valid?previous:{...previous,[key]:!valid})} onChange={value=>setSamples(old=>({...old,[key]:value}))}/>
  </label>)}</>}
  <div className="wb-match-result" aria-live="polite">{matched?t('命中 {0}',{0:label(matched.target)}):t('没有匹配的转换')}
   {plan&&plan.entered.length>1&&<small>{t('依次进入')} {plan.entered.map(label).join(' → ')}</small>}
  </div>
 </div>
}

type Mode='branch'|'completed'|'failed'|'custom'
type Props={intent:ConnectionIntent;document:MachineDocument;onConfirm:(edge:Transition,state?:MachineState)=>void;onCancel:()=>void}

export function ConnectionComposer({intent,document,onConfirm,onCancel}:Props){
 const {t}=useLocale()
 const [other,setOther]=useState(''),[created,setCreated]=useState<MachineState>()
 const [choosing,setChoosing]=useState(!intent.point)
 const [mode,setMode]=useState<Mode|null>(intent.event?'branch':null)
 const [group,setGroup]=useState(intent.event||''),[custom,setCustom]=useState('')
 const [operator,setOperator]=useState('equals'),[key,setKey]=useState(''),[value,setValue]=useState<Scalar>(''),[valid,setValid]=useState(true)
 const {point}=intent,source=intent.source||other,target=intent.target||other
 const states=created?[...document.states,created]:document.states
 const label=(id:string)=>states.find(item=>item.id===id)?.label||id
 const events=[...new Set(document.transitions.filter(item=>item.source===source).map(item=>item.event))]
 const event=mode==='custom'?custom:mode==='branch'?group||events[0]:mode||'completed'
 const same=mode==='branch',fallback=operator==='otherwise',numeric=operator==='greater'||operator==='less'
 const edge:Transition={source,target,event,guard:same?(fallback?{operator}:{operator,key,value}):{operator:'always'}}
 const branches=eventBranches(document,edge),hasFallback=branches.some(({edge})=>isFallback(edge))
 const duplicate=!!mode&&!same&&branches.length>0
 const canCreate=point&&states.length<48&&!states.find(item=>item.id===point.parent)?.outcome
 const ready=source&&target&&(!events.length||mode)&&isIdentifier(event)&&!duplicate&&(!same||(fallback?!hasFallback:key&&valid&&(!numeric||typeof value==='number')))
 const needsChoice=!source||!target
 const choose=(id:string,newState?:MachineState)=>{
  const from=intent.source||id,to=intent.target||id
  if(!document.transitions.some(item=>item.source===from)){
   onConfirm({source:from,target:to,event:'completed',guard:{operator:'always'}},newState);return
  }
  setCreated(newState);setOther(id)
 }
 const options:{mode:Mode;label:string}[]=[
  {mode:'branch',label:t('同一事件加条件')},
  ...(!events.includes('completed')?[{mode:'completed' as const,label:t('行为完成')}]:[]),
  {mode:'failed',label:t('行为失败')},{mode:'custom',label:t('自定义事件')}
 ]
 return <AnchoredPopover anchor={intent.anchor} className="wb-connect-menu" label={t('添加事件转换')} align="start" onClose={onCancel} positionKey={[choosing,needsChoice,mode,key,group,operator].join(':')}>
  <strong>{source?label(source):t('来源状态')} → {target?label(target):t('目标状态')}</strong>
  {needsChoice&&point&&!choosing&&<>
   <small>{t('父状态')} · {label(point.parent)}</small>
   <button disabled={!canCreate} onClick={()=>{const id='state_'+crypto.randomUUID().slice(0,8);choose(id,{id,parent:point.parent,label:t('新状态')})}}>{t('新建并连接')}</button>
   {!canCreate&&<small>{states.length>=48?t('最多可添加 48 个状态'):t('终态不能添加子状态')}</small>}
   <button onClick={()=>setChoosing(true)}>{t('选择已有状态')}</button>
  </>}
  {needsChoice&&choosing&&<div className="wb-connect-states">
   {states.map(item=><button key={item.id} disabled={!intent.source&&!!item.outcome} onClick={()=>choose(item.id)}>
    {item.label}{item.parent&&<small>{label(item.parent)}</small>}
   </button>)}
  </div>}
  {!needsChoice&&<>
   <div className="wb-event-choices">
    {options.map(item=><button key={item.mode} aria-pressed={mode===item.mode} onClick={()=>{
     if(item.mode==='failed'&&events.includes('failed')){setMode('branch');setGroup('failed');setOperator('equals')}
     else{setMode(item.mode);if(item.mode==='branch')setGroup(intent.event||events[0])}
    }}>{item.label}{item.mode!=='custom'&&<code>{item.mode==='branch'?group||events[0]:item.mode}</code>}</button>)}
   </div>
   {mode==='custom'&&<>
    <label>{t('事件标识')}<input aria-label={t('事件标识')} maxLength={64} value={custom} onChange={e=>setCustom(e.target.value)}/></label>
    <small>{t('自定义事件需显式发送，error 不会自动代表行为失败')}</small>
    {!isIdentifier(event)&&<small>{t('事件标识需以小写字母开头，仅包含字母、数字和下划线')}</small>}
    {duplicate&&<small>{t('事件已存在，请选择同一事件加条件')}</small>}
   </>}
   {same&&<>
    {events.length>1&&<label>{t('触发来源')}<select value={event} onChange={e=>{setGroup(e.target.value);setOperator('equals')}}>{events.map(name=><option key={name}>{name}</option>)}</select></label>}
    <label>{t('比较方式')}<select value={operator} onChange={e=>setOperator(e.target.value)}>
     <option value="equals">{t('等于')}</option><option value="not_equals">{t('不等于')}</option><option value="greater">{t('大于')}</option><option value="less">{t('小于')}</option>
     <option value="otherwise" disabled={hasFallback}>{t('其他情况')}</option>
    </select></label>
    {!fallback&&<>
     <label>{t('状态变量')}<select value={key} onChange={e=>{setKey(e.target.value);setValue(guardDefault(document,e.target.value));setValid(true)}}>
      <option disabled value="">{t('选择变量')}</option>
      {Object.keys(document.variables).map(name=><option key={name} disabled={numeric&&typeof guardDefault(document,name)!=='number'}>{name}</option>)}
     </select></label>
     {key&&<label>{t('比较值')}<ScalarInput key={key} label={t('条件比较值')} value={value} onChange={setValue} onValidity={setValid}/></label>}
     {!Object.keys(document.variables).length&&<small>{t('请先添加状态变量')}</small>}
     {numeric&&key&&typeof value!=='number'&&<small>{t('大小比较需要数值变量')}</small>}
    </>}
   </>}
   {mode&&<BranchPreview key={event} document={{...document,states,transitions:ready?[...document.transitions,edge]:document.transitions}} edge={edge} showLocal/>}
  </>}
  <footer><button onClick={onCancel}>{t('取消')}</button>{!needsChoice&&<button disabled={!ready} onClick={()=>onConfirm(edge,created)}>{t('确认连接')}</button>}</footer>
 </AnchoredPopover>
}
