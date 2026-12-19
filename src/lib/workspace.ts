import { extractResearch } from './research'
import { splitSymbols, type TradeNote } from './notes'
import type { ChartLevel } from '../components/PriceCanvas'
export function readLocal<T>(key:string, defaultValue:T):T{
  try {return JSON.parse(localStorage.getItem('ct.v2.'+key)??'null')??defaultValue} catch{return defaultValue}
}
export function putLocal<T>(key:string,v:T){
  localStorage.setItem('ct.v2.'+key,JSON.stringify(v))
  window.dispatchEvent(new CustomEvent('ct-workspace',{detail:key}))
}
export function dayOf(ts:number=Date.now()) {
  return new Date(ts+8*3600000).toISOString().slice(0,10)
}
export function displayTime(ts:number, full=false){
  if(!ts || !Number.isFinite(ts))return '—'
  const v=new Date(ts+8*3600000).toISOString()
  return (!full && dayOf(ts)===dayOf()?'':v.slice(full?0:5,10)+' ')+v.slice(11,16)
}
export const stages = ['等待触发','已触发','执行中','已失效','已完成'] as const
export type PlanStatus = typeof stages[number]
export interface Plan {
  id:string; symbol:string; title:string; status: PlanStatus; sourceId?: string; period:string
  background:string; structure:string; zone:string; trigger:string; invalid:string; direction:string
  entry:string; stop:string; target:string; review:string; created:number; updated:number
  versions?:PlanSnapshot[]
  sourceIds?:string[]
  changes:{time:number; status:PlanStatus; summary:string}[]
}
export type PlanSnapshot=Omit<Plan,'versions'|'changes'>
export function snapshotPlan(p:Plan):PlanSnapshot {
  const {versions:_,changes:__,...base}=p
  return structuredClone(base)
}
export function planSnapshots(p:Plan):PlanSnapshot[]{
  return p.versions?.length?p.versions:[snapshotPlan(p)]
}
export function savePlanVersion(p:Plan,previous:Plan|undefined,now=Date.now()):Plan{
  now=Math.max(now,(previous?.updated||0)+1)
  const clean={...p,symbol:p.symbol.trim().toUpperCase(),title:p.title.trim(),updated:now}
  return {...clean,versions:[...(previous?planSnapshots(previous):[]),snapshotPlan(clean)],
    changes:[...(previous?.changes??[]),{time:now,status:p.status,summary:(previous?.status===p.status?'更新计划 · ':'')+p.trigger+' / '+p.invalid}]}
}
export function planPeriod(raw?:string) {
  const aliases:Record<string,string>={'周线':'1w','日线':'1d','4小时':'4h','1小时':'1h','15分钟':'15m'}
  const parts=(raw??'').trim().split(/[\s,，、/]+/).map(t=>aliases[t]||t.toLowerCase())
  return ['4h','1h','15m','8h','1d','3d','1w'].find(t=>parts.includes(t))??'4h'
}
export function createPlan(symbol:string,note?:TradeNote):Plan {
  const now=Date.now()
  const data=note?.body??''
  const parts=extractResearch(data)
  const markets=splitSymbols(note?.symbol)
  const selected=markets.includes(symbol)||markets.includes(symbol.replace(/USDT$/,''))?symbol:markets[0]||symbol
  return {id:crypto.randomUUID(),title:note?.title??'',symbol:selected,sourceId:note?.id,
    status:'等待触发',period:planPeriod(note?.timeframe),direction:parts.direction||'观察',
    background:parts.background||parts.summary||data.slice(0,380),structure:parts.structure,zone:parts.zone,
    trigger:parts.trigger,invalid:parts.invalid,entry:parts.entry,stop:parts.stop,target:parts.target,
    review:'',created:now,updated:now,changes:[]}
}
export function planLevels(p?:Plan):ChartLevel[]{
  if(!p)return []
  const levels:ChartLevel[]=[{price:Number(p.entry),label:'计划入场',tone:'accent'}, {price:Number(p.target),label:'目标',tone:'up'},{price:Number(p.stop),label:'止损',tone:'down'}]
  return levels.filter(l=>Number.isFinite(l.price)&&l.price>0)
}
export function latestPlan(plans:Plan[],symbol:string) {
  return plans.filter(p=>p.symbol===symbol && !['已失效','已完成'].includes(p.status)).sort((a,b)=>b.updated-a.updated)[0]
}
export function recentNotes(notes:TradeNote[],symbol:string){
  const active=notes.filter(n=> {
    const symbols=splitSymbols(n.symbol)
    return !n.trainingLink && n.marketTs <= Date.now() && (!symbols.length || symbols.includes(symbol) || symbols.includes(symbol.replace(/USDT$/,'')))
  }).sort((a,b)=>b.marketTs-a.marketTs||b.updatedTs-a.updatedTs)
  const other = [...new Set([...active.map(n=>n.source.trim()), '研报', '观察'].filter(n=>n&&n!=='我'))].slice(0,2)
  return [...other,'我'].map(source=>({source,note:active.find(n=>n.source.trim().toLowerCase()===source.toLowerCase())}))
}
export function latestPlans(){ return readLocal<Plan[]>('plans',[]) }
export type DailySummary={done:number;goal:number;active:boolean;mode?:string;focus?:string}
export function dailySummary():DailySummary {
  const progress=readLocal<{day:string;done:number}>('progress',{day:'',done:0})
  const session=readLocal<{mode:string;focus?:string} | null>('activeTraining',null)
  return {goal:readLocal('dailyGoal',20),done:progress.day===dayOf()?progress.done:0,active:!!session,mode:session?.mode,focus:session?.focus}
}

export function chartSymbolOf(symbol: string): string {
  let x = symbol.trim().toUpperCase().replace(/-SWAP$/, '').replace(/-/g, '').replace(/USD_[A-Z0-9]+$/, 'USD')
  if (x.endsWith('USD')) x += 'T'
  return x
}
