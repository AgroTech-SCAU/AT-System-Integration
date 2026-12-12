import {Field} from '../components/Foundation'
import DisclosureCard from '../components/DisclosureCard'
import StudioSelect from '../components/StudioSelect'
import {schemaPaths} from '../data-contracts'
import {useLocale} from '../locale'
import type {RosTask} from './RosTaskLibrary'
import SchemaMessageForm,{fallbackFields,schemaFieldAt,type MessageSchema} from './SchemaMessageForm'

type Props={disclosure:(key:string)=>{open:boolean;onOpenChange:(open:boolean)=>void};task:RosTask;schema:MessageSchema|null;update:(changes:Partial<RosTask>)=>void}
const comparisons={equals:'结果字段等于',not_equals:'结果字段不等于',greater:'结果字段大于',less:'结果字段小于'}

export default function TaskResults({task,schema,update,disclosure}:Props){
 const {t}=useLocale()
 if(task.kind!=='action'&&task.kind!=='service')return null
 const fields=schema?.output_field_schemas||(schema?.output_fields?fallbackFields(schema.output_fields):null)
 const paths=fields?schemaPaths(fields):[]
 const condition=task.success_condition||{}
 const mode=condition.operator||'auto'
 const custom=mode!=='auto'&&mode!=='any'
 const automatic=fields?.success?.kind==='boolean'?t('自动检查 success 为 true'):fields?t('无布尔 success，按通信结果判定'):t('自动检查结果中的 success')
 const options=[
  {value:'auto',label:t('自动判定'),hint:automatic},
  {value:'any',label:t('仅检查通信成功')},
  ...Object.entries(comparisons).map(([value,label])=>({value,label:t(label)})),
 ]
 const path=condition.field||''
 const field=fields&&path?schemaFieldAt(fields,path):undefined
 const invalidPath=custom&&(!path||!!fields&&!field)
 const value=typeof condition.value==='string'?condition.value:JSON.stringify(condition.value)??''
 const stopField=task.stop_confirmation_field||''
 const stopInvalid=!!stopField&&!!fields&&schemaFieldAt(fields,stopField)?.kind!=='boolean'
 const errorField=task.error_message_field||''
 const errorInvalid=!!errorField&&!!fields&&schemaFieldAt(fields,errorField)?.kind!=='string'
 const summary=mode==='auto'?automatic:mode==='any'?t('仅检查通信成功'):[path,options.find(item=>item.value===mode)?.label,value].join(' ')
 const warning=<span className="ros-invalid">{t('配置待核对')}</span>
 return <>
  <DisclosureCard {...disclosure('completion')} title={t('完成判定')} summary={summary} status={invalidPath?warning:undefined}>
   <Field label={t('成功条件')}><StudioSelect field="success_condition" label={t('成功条件')} value={mode} options={options}
    onChange={operator=>update({success_condition:operator==='auto'?{}:operator==='any'?{operator}:{...condition,operator}})}/></Field>
   {custom&&<div className="ros-form-grid">
    <Field label={t('结果字段路径')}>
     <input data-studio-field="success_condition.field" aria-invalid={invalidPath} list="ros-result-field-options" value={path} placeholder="success" onChange={event=>update({success_condition:{...condition,field:event.target.value}})}/>
     <datalist id="ros-result-field-options">{paths.map(item=><option key={item.path} value={item.path}/>)}</datalist>
    </Field>
    <Field label={t('成功值')}>
     <input data-studio-field="success_condition.value" value={value} placeholder="true" onChange={event=>{
      let next:unknown=event.target.value
      if(field?.kind!=='string')try{next=JSON.parse(event.target.value)}catch{}
      update({success_condition:{...condition,value:next}})
     }}/>
    </Field>
   </div>}
   <p className="ros-field-hint">{t(mode==='auto'?'自动判定会检查顶层布尔字段 success，返回 false 时任务失败':mode==='any'?'即使响应中 success 为 false，也会按通信成功处理':'仅在返回结果满足上述条件时完成')}</p>
   <p className="ros-field-hint">{t(task.kind==='action'?'还需 Action 返回成功状态，请单独配置停止确认':'收到响应不代表设备动作完成，需要跟踪运动时请使用 Action')}</p>
  </DisclosureCard>
  <DisclosureCard {...disclosure('stop')} title={t('设备停止确认')} summary={[stopField,task.stop_recovery_service].filter(Boolean).join(' · ')||t('未配置停止确认字段或服务')} status={stopInvalid||errorInvalid?warning:undefined}>
   <p className="ros-field-hint">{t(task.kind==='action'?'收到取消请求不代表设备已停，请只选择能确认设备停止的布尔字段':'服务超时后，需独立确认设备已停')}</p>
   {task.kind==='action'&&<div className="ros-form-grid">
    <Field label={t('停止确认结果字段')}>
     <input data-studio-field="stop_confirmation_field" list="ros-stop-fields" aria-invalid={stopInvalid} value={stopField} placeholder="stop_confirmed" onChange={event=>update({stop_confirmation_field:event.target.value})}/>
     <datalist id="ros-stop-fields">{paths.filter(item=>item.schema.kind==='boolean').map(item=><option key={item.path} value={item.path}/>)}</datalist>
    </Field>
    <Field label={t('错误说明结果字段')}>
     <input data-studio-field="error_message_field" list="ros-error-fields" aria-invalid={errorInvalid} value={errorField} placeholder="message" onChange={event=>update({error_message_field:event.target.value})}/>
     <datalist id="ros-error-fields">{paths.filter(item=>item.schema.kind==='string').map(item=><option key={item.path} value={item.path}/>)}</datalist>
    </Field>
   </div>}
   <Field label={t('设备停止确认服务')}><input data-studio-field="stop_recovery_service" value={task.stop_recovery_service||''} placeholder="/robot/reset_stop" onChange={event=>update({stop_recovery_service:event.target.value})}/></Field>
   <p className="ros-field-hint">{t('使用 std_srvs/srv/Trigger，服务返回 success 为 true 后才解除资源占用')}</p>
   {task.stop_observation&&Object.keys(task.stop_observation).length>0&&<div data-schema-root="stop_observation"><h4>{t('关节停止观测')}</h4><SchemaMessageForm fields={fallbackFields(task.stop_observation)} value={task.stop_observation} onChange={stop_observation=>update({stop_observation})}/></div>}
  </DisclosureCard>
 </>
}
