import { dayOf } from '../lib/workspace'
import { drillCheck, focusOf } from '../training/drills'
import { modeName } from '../training/session'
import { getMemo, type Library, type ReviewMemo } from './archive'
import { adverseAddCount, summarize, type Round } from './reviewData.mjs'
export type RangeKey='all'|'day'|'7'|'30'|'custom'
export interface Filter {period:RangeKey;start:string;end:string;interval:string;blind:boolean;symbol:string;mode:string;focus:string;outcome:string}
export const shiftDay=(day:string,n:number)=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day))?new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10):''
export const initialFilter=():Filter=>({period:'all',start:shiftDay(dayOf(),-6),end:dayOf(),interval:'',blind:false,symbol:'',mode:'',focus:'',outcome:''})
export function bounds(q:Filter){
  const from=q.period==='custom'?q.start:q.period==='all'?'':q.period==='day'?q.end:shiftDay(q.end,1-Number(q.period))
  return {from,to:q.period==='all'?'':q.end}
}
export function niceRange(q:Filter){
  const {from,to}=bounds(q)
  return !from?'全部日期':from===to?to:from+' 至 '+to
}
export function byDay(rows:Round[]){
  const groups=new Map<string,Round[]>()
  for(const r of rows){
    const key=dayOf(r.ts)
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(r)
  }
  return [...groups].sort((a,b)=>a[0].localeCompare(b[0]))
}
export function risk(r:Round,m:ReviewMemo){
  return r.fills&&m.planConfirmed&&m.risk&&m.risk>0?r.pnl/m.risk:null
}
export function reviewFlags(r:Round,m:ReviewMemo){
  const flags=new Set(m.tags)
  const multiple=risk(r,m)
  if(multiple!=null&&multiple< -1)flags.add('超预算亏损')
  if(['部分偏离','未遵守'].includes(m.discipline)&&!flags.size)flags.add('计划执行偏离')
  if(m.unplannedAdd==='yes'&&adverseAddCount(r)!==0)flags.add('计划外加仓')
  if(r.liqs&&r.liqs>0)flags.add('发生强平')
  return [...flags]
}
export function priorities(rows:Round[],lib:Library){
  const map=new Map<string,Round[]>()
  for(const r of rows){
    for(const tag of reviewFlags(r,getMemo(lib,r.id))){
      if(!map.has(tag))map.set(tag,[])
      map.get(tag)!.push(r)
    }
  }
  return [...map].map(([tag,samples])=>({tag,samples,focus:focusOf(tag)})).sort((a,b)=>b.samples.length-a.samples.length||b.samples[b.samples.length-1].ts-a.samples[a.samples.length-1].ts)
}
export function select(lib:Library,q:Filter){
  const {from,to}=bounds(q)
  if(q.period!=='all'&&(!from||!to||from>to))return []
  return lib.rows.filter(r=>{
    const d=dayOf(r.ts),v=lib.native[r.id]
    if(from&&d<from||to&&d>to||q.interval&&q.interval!==r.interval||q.symbol&&q.symbol!==r.symbol||q.blind&&r.peeked||
       q.mode&&q.mode!==(v?.mode??'other')||q.focus&&q.focus!==v?.focus)return false
    const m=getMemo(lib,r.id)
    switch(q.outcome){
      case '赢':return r.fills>0&&r.pnl>0
      case '亏':return r.fills>0&&r.pnl<0
      case '观望':return !r.fills&&r.reason==='观望'
      case '未成交':return !r.fills&&r.reason!=='观望'
      case '已成交':return r.fills>0
      case '提前揭晓':return r.peeked
      case '待改进':return reviewFlags(r,m).length>0
      case '浮亏加仓':return (adverseAddCount(r)??0)>0
      case '已重练':return !!v?.reattemptOf
      default:return !q.outcome||reviewFlags(r,m).includes(q.outcome)
    }
  })
}
export const fmt=(n:number|null|undefined,places=2)=>n==null||!Number.isFinite(n)?'—':n.toLocaleString('zh-CN',{minimumFractionDigits:0,maximumFractionDigits:places})
export const pct=(n:number|null|undefined,places=1)=>n==null||!Number.isFinite(n)?'—':(100*n).toFixed(places)+'%'
export const signed=(v:number|null|undefined,places=2)=>v==null?'—':(v>0?'+':'')+fmt(v,places)
export const tone=(v:number|null|undefined)=>!v?'':v>0?'gain':'loss'
export const origin=(r:Round,lib:Library)=>lib.native[r.id]?modeName[lib.native[r.id].mode]:lib.origins[r.id]==='裸 K'?'裸 K 复盘':'文件导入'
export function metrics(rows:Round[],lib:Library){
  const notes=rows.map(r=>getMemo(lib,r.id))
  const confirmed=notes.filter(m=>!!m.discipline)
  const judged=confirmed.filter(m=>m.discipline==='遵守').length
  const checks=rows.flatMap(r=>lib.native[r.id]?[drillCheck(lib.native[r.id])]:[]).filter(c=>c?.ok!=null)
  const table=Object.fromEntries(rows.map((r,i)=>[r.id,notes[i]]))
  const stats=summarize(rows,table)
  const watched=rows.filter(r=>!r.fills&&r.reason==='观望').length
  return {...stats,days:byDay(rows).length,watched,missed:stats.n-stats.traded-watched,
    disciplined:confirmed.length?judged/confirmed.length:null,graded:confirmed.length,
    checked:checks.length,met:checks.filter(c=>c?.ok).length,notes:table,tagged:rows.filter((r,i)=>reviewFlags(r,notes[i]).length).length}
}
export function localSummary(rows:Round[],lib:Library){
  const stats=metrics(rows,lib)
  const priority=priorities(rows,lib)
  const issue=priority[0]
  const focus=issue?.focus??(stats.adverseRounds?'执行纪律':'区间边界')
  const clues=issue?priority.slice(0,4).map(p=>'· '+p.tag+'　'+p.samples.length+' 局').join('\n'):'暂无明确的自评偏差或可核对的超预算、强平记录。'
  const text=[
    '训练结果',
    [stats.n+' 局，'+stats.traded+' 局成交，'+stats.watched+' 局观望，'+stats.missed+' 局其他未成交。',stats.peeked+' 局提前揭晓。'].join(''),
    '扣费净盈亏 '+signed(stats.pnl)+' U，成交局胜率 '+pct(stats.winRate)+'，单局最大回撤 '+pct(stats.maxDD)+'。',
    '\n执行与风险',
    '有纪律自评 '+stats.graded+' 局，遵守率 '+pct(stats.disciplined)+'。'+(stats.planCoverage?'有事前预算的成交局 '+stats.planCoverage+' 局，平均 '+fmt(stats.avgR)+' R，超预算亏损 '+stats.overRiskCount+' 局。':'没有可核对的成交局事前预算，暂不计算 R。'),
    '可还原加仓过程 '+stats.addCoverage+' 局，出现浮亏加仓 '+fmt(stats.adverseRounds)+' 局。加仓价本身无法证明是否违反计划。',
    '\n待复查样本',clues,
    '\n下一项练习',focus+'。'+(issue?'优先回看带有“'+issue.tag+'”标记的样本。':'先补充判断依据、入场前预算和纪律自评。'),
  ].join('\n')
  return {focus,text}
}
