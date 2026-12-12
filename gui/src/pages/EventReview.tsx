import {useMemo} from 'react'
import {useLocale} from '../locale'
import {metricText} from './runtime-model'
import type {Json} from './shared'
import './event-review.css'

function scalars(fields:Json){
 return Object.entries(fields).filter(([,value])=>value===null||['number','boolean','string'].includes(typeof value))
}

// A gap makes any earlier value uncertain. Later explicit changes are still evidence.
export function eventValues(run:Json,index:number):Json{
 const values=new Map(scalars(run.definition?.document?.variables||{}))
 let sequence=0
 for(let i=0;i<=index;i++){
  const event=run.events?.[i]
  const changes=event?.changes
  if(!changes||typeof changes!=='object'||Array.isArray(changes)||event.sequence!==sequence+1)values.clear()
  if(changes&&typeof changes==='object'&&!Array.isArray(changes)){
   for(const [key,value] of Object.entries(changes)){
    if(value===null||['number','boolean','string'].includes(typeof value))values.set(key,value)
    else values.delete(key)
   }
  }
  sequence=event?.sequence??i+1
 }
 return Object.fromEntries(values)
}

type Props={run:Json;index:number;onSelect:(index:number)=>void}

export default function EventReview({run,index,onSelect}:Props){
 const {t}=useLocale()
 const events:Json[]=run.events||[],event=events[index]
 const values=useMemo(()=>event?eventValues(run,index):{},[run,index,event])
 if(!events.length)return null
 const view=run.definition?.layout?.runtime_view||{}
 const specs:Json[]=[...(view.badges||[]),...(view.metrics||[])]
 const states:Json[]=run.definition?.document?.states||[]
 const label=(id:string)=>states.find(state=>state.id===id)?.label||id
 const stamp=Date.parse(event?.timestamp)
 const target=states.find(state=>state.id===event?.target)
 const task=run.dependencies?.[target?.do]?.name
 const missing=t('未记录')
 const changes=event?.changes?scalars(event.changes):[]
 return <section className="event-review" aria-label={t('事件回看')}>
  <div className="event-review-bar">
   <strong>{event?t('事件 {0} / {1}',{0:event.sequence??index+1,1:events.length}):t('最终结果')}</strong>
   {event&&<input type="range" min={1} max={events.length} value={index+1} aria-label={t('选择事件')}
    aria-valuetext={t('事件 {0} / {1}',{0:index+1,1:events.length})}
    onChange={e=>onSelect(e.currentTarget.valueAsNumber-1)}/>}
   <div className="buttons">
    {event?<><button onClick={()=>onSelect(index-1)} disabled={!index}>{t('上一事件')}</button>
     <button onClick={()=>onSelect(index+1)} disabled={index>=events.length-1}>{t('下一事件')}</button>
     <button onClick={()=>onSelect(-1)}>{t('回到最终结果')}</button></>:
     <button onClick={()=>onSelect(events.length-1)}>{t('回看最后一次转换')}</button>}
   </div>
  </div>
  {event&&<div className="event-review-detail" aria-live="polite" key={run.id+':'+(event.sequence??index)}>
   <div>
    <strong>{event.source?label(event.source)+' → ':''}{label(event.target)||missing}</strong>
    {Number.isFinite(stamp)&&<time dateTime={event.timestamp}>{new Date(stamp).toLocaleTimeString()}</time>}
    {task&&<p>{t('目标状态任务')} · {task}</p>}
    {event.reason&&<p>{event.reason}</p>}
   </div>
   {specs.length>0&&<table>
    <thead><tr><th>{t('指标')}</th><th>{t('事件发生时')}</th><th>{t('最终结果')}</th></tr></thead>
    <tbody>{specs.map((spec,i)=><tr key={i}><th scope="row">{spec.label}</th>
     <td>{metricText(values,spec,missing)}</td><td>{metricText(run.variables,spec,missing)}</td></tr>)}</tbody>
   </table>}
   {!!changes.length&&<details><summary>{t('本次变量变化')} · {changes.length}</summary>
    <dl>{changes.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value===null?t('空值'):String(value)}</dd></div>)}</dl>
   </details>}
  </div>}
 </section>
}
