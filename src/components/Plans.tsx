import { useState } from 'react'
import { createPlan, displayTime, latestPlans, savePlanVersion, putLocal, readLocal, stages, type Plan, type PlanStatus } from '../lib/workspace'
import { TIMEFRAMES } from '../lib/timeframes'
import { WorkspaceIcon as Icon } from './WorkspaceNav'
import { chatCompletion } from '../lib/aiClient'
import { activeProfile, loadAiConfig } from '../lib/aiConfig'

const fields = [
 ['background','周线背景','趋势、区间与更大级别的供需'],
 ['structure','日线结构','当前阶段和反向证据'],
 ['zone','关注位置','区间上下沿、关键支撑或阻力'],
 ['trigger','触发条件','4H 量价确认，1H 出现什么再执行'],
 ['invalid','失效条件','哪些变化会推翻原判断'],
 ['review','执行复盘','实际操作、偏差和下一次改进'],
] as const

export default function Plans({symbol,initial,onNote,onChart,onReview}:{symbol:string;initial?:Plan;onNote:(id:string)=>void;onChart:(p:Plan)=>void;onReview:(id:string)=>void}){
  const [list,setList]=useState(latestPlans)
  const [drafts,setDrafts]=useState(()=>readLocal<Record<string,Plan>>('planDrafts',{}))
  const [p,set]=useState<Plan>(()=>initial && drafts[initial.id] || initial || Object.values(drafts)[0] || list[0] || createPlan(symbol))
  const [filter,choose]=useState('全部')
  const [error,warn]=useState('')
  const [saving,work]=useState(false)
  const [message,tell]=useState('')
  const [evaluation,display]=useState('')
  function change(v:Partial<Plan>){
    const next={...p,...v}
    set(next);tell('');warn('')
    const copy={...drafts,[p.id]:next}
    setDrafts(copy)
    try{putLocal('planDrafts',copy)}catch{warn('存储空间不足，请先导出或清理缓存。')}
  }
  function select(next:Plan){set(drafts[next.id]??next); warn('');tell('');display('')}
  function save(){
    if(!p.title.trim()||!p.symbol.trim()||!p.trigger.trim()||!p.invalid.trim()){warn('请填写品种、计划标题、触发条件与失效条件。');return}
    const now=Date.now()
    const last=list.find(item=>item.id===p.id)
    const next=savePlanVersion(p,last,now)
    const updated=[next,...list.filter(item=>item.id!==p.id)]
    const copy={...drafts};delete copy[p.id]
    try {putLocal('plans',updated);putLocal('planDrafts',copy)}
    catch{warn('无法写入本地存储。草稿仍在当前页面。');return}
    setDrafts(copy);setList(updated);set(next);tell('已保存 · '+displayTime(now));warn('');choose('全部')
  }
  async function reflect(){
    const profile=activeProfile(loadAiConfig())
    if(!profile?.apiKey){warn('先在系统设置选择可用的 AI 模型。');return}
    work(true);warn('')
    try{display(await chatCompletion(profile,[{role:'system',content:'根据交易计划和用户写的实际过程总结执行偏差。区分结果和纪律，只用用户已提供的事实，不推断未提供的成交。给出一个改进练习，限 260 字。'},{role:'user',content:JSON.stringify({...p,versions:undefined,changes:undefined})}]))}
    catch(e){warn(String(e))}finally{work(false)}
  }
  const items=[...Object.values(drafts).filter(d=>!list.some(x=>x.id===d.id)),...list].filter(d=>filter==='全部'||(drafts[d.id]??d).status===filter)
  return <section className="v2 plans">
    <aside className="panel plans-list">
      <header><h2>我的计划</h2><button className="solid" onClick={()=>select(createPlan(symbol))}><Icon name="plus"/>新建</button></header>
      <select aria-label="筛选计划" value={filter} onChange={e=>choose(e.target.value)}>{['全部',...stages].map(s=><option key={s}>{s}</option>)}</select>
      {items.length===0&&<p className="sub">可从研究笔记生成计划，或在右侧直接填写。</p>}
      {items.map(d=>{const item=drafts[d.id]??d;return <button className="plan-option" key={d.id} aria-pressed={d.id===p.id} onClick={()=>select(item)}>
        <span>{item.symbol} · {item.period} <small>{drafts[d.id]?'草稿':d.status}</small></span>
        <b>{item.title||'未命名计划'}</b><small>{displayTime(d.updated,true)}</small>
      </button>})}
    </aside>
    <section className="panel plan-editor">
      <header><h2>{list.some(d=>d.id===p.id)?'跟踪计划':'制订交易计划'}</h2>
        {p.sourceId&&<button onClick={()=>onNote(p.sourceId!)}>来源笔记 <Icon name="external"/></button>}
        {p.sourceIds&&p.sourceIds.length>1&&<select aria-label="参考笔记" value="" onChange={e=>e.target.value&&onNote(e.target.value)}><option value="">对照来源 · {p.sourceIds.length} 篇</option>{p.sourceIds.map((id,i)=><option key={id} value={id}>{i?'参考笔记 '+i:'主要来源'}</option>)}</select>}
        <button disabled={!p.symbol.trim()} onClick={()=>onChart(p)}>查看行情 <Icon name="external"/></button>
      </header>
      <div className="plan-fields">
        <label className="span2">计划标题<input placeholder="给这次交易假设起个名字" value={p.title} onChange={e=>change({title:e.target.value})}/></label>
        <label>品种<input value={p.symbol} onChange={e=>change({symbol:e.target.value.toUpperCase()})}/></label>
        <label>计划状态<select value={p.status} onChange={e=>change({status:e.target.value as PlanStatus})}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
        <label>执行周期<select value={p.period} onChange={e=>change({period:e.target.value})}>{!TIMEFRAMES.some(t=>t.key===p.period)&&<option>{p.period}</option>}{TIMEFRAMES.map(t=><option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
        <label>操作倾向<select value={p.direction} onChange={e=>change({direction:e.target.value})}>{[...new Set([p.direction,'观察','做多','做空'])].map(s=><option key={s}>{s}</option>)}</select></label>
        {fields.map(([key,label,placeholder])=><label className="span2" key={key}>{label}<textarea rows={3} placeholder={placeholder} value={p[key]} onChange={e=>change({[key]:e.target.value})}/></label>)}
      </div>
      <div className="price-fields">{([['entry','计划入场价'],['stop','止损价'],['target','目标价']] as const).map(([key,t])=><label key={key}>{t}<input inputMode="decimal" placeholder="可选" value={p[key]} onChange={e=>change({[key]:e.target.value})}/></label>)}</div>
      <div className="row wrap"><button className="solid" onClick={save}>保存计划</button><button title="先将最新计划保存为一个版本" disabled={!list.some(x=>x.id===p.id)||!!drafts[p.id]} onClick={()=>onReview(p.id)}>对照实盘复盘</button>
        {p.review.trim()&&<button disabled={saving} onClick={reflect} title="将本计划和复盘文字发给已配置的模型">{saving?'整理中…':'AI 复盘执行'}</button>}
        <small>{message||(drafts[p.id]?'已暂存草稿':'仅记录计划，不会下单')}</small>
      </div>
      {error&&<p role="alert">{error}</p>}
      {evaluation&&<p className="ai-read">{evaluation}</p>}
      {!!p.changes.length&&<details className="v2-log"><summary>计划记录 · {p.changes.length} 次</summary>
        {[...p.changes].reverse().map(c=>{
          const v=p.versions?.find(v=>v.updated===c.time)
          return <details key={c.time}><summary>{displayTime(c.time,true)}　{c.status}　{c.summary}</summary>
            {v&&<><p>{v.symbol} · {v.direction} · {v.period}　{v.zone}</p><p>计划入场 {v.entry||'—'}　止损 {v.stop||'—'}　目标 {v.target||'—'}</p><p>{v.background}　{v.structure}</p><p>{v.review}</p></>}</details>
        })}</details>}
    </section>
  </section>
}
