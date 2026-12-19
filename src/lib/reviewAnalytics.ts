import { JournalEntry, isSettledReviewEntry } from './journal'
import { isExcludedReviewSymbol } from './realReviewPolicy'

export interface ReviewPoint { ts: number; pnl: number; capital: number | null; roi: number | null }
export interface MonthlyPoint { ts: number; label: string; pnl: number; roi: number | null }
const monthKey = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}` }
export function reviewAnalytics(entries: JournalEntry[], startingCapital: number | null, now = Date.now()) {
  const ordered = entries.filter(e => !isExcludedReviewSymbol(e.symbol) && Number.isFinite(e.pnl) && Number.isFinite(e.exitTs) && e.exitTs > 0 && e.exitTs <= now).sort((a,b) => a.exitTs-b.exitTs)
  const settlements=ordered.flatMap(e=>{
    const events=e.realizedEvents
    return events?.length&&events.every(p=>Number.isFinite(p.ts)&&p.ts>0&&p.ts<=e.exitTs&&Number.isFinite(p.pnl))&&Math.abs(events.reduce((s,p)=>s+p.pnl,0)-e.pnl)<0.0001
      ? events.map(p=>({exitTs:p.ts,pnl:p.pnl})):[{exitTs:e.exitTs,pnl:e.pnl}]
  }).sort((a,b)=>a.exitTs-b.exitTs)
  const base = startingCapital != null && Number.isFinite(startingCapital) && startingCapital > 0 ? startingCapital : null
  const points: ReviewPoint[] = [], months = new Map<string, { ts: number; pnl: number; start: number | null }>()
  let pnl = 0, peak = base ?? 0, drawdown: number | null = base == null ? null : 0
  const point = (ts: number): ReviewPoint => ({ ts, pnl, capital: base == null ? null : base+pnl, roi: base == null ? null : pnl/base*100 })
  if (settlements.length) points.push(point(settlements[0].exitTs-1))
  for (const e of settlements) {
    const key = monthKey(e.exitTs), d = new Date(e.exitTs)
    const m = months.get(key) ?? { ts: new Date(d.getFullYear(),d.getMonth(),1).getTime(), pnl: 0, start: base == null ? null : base+pnl }
    m.pnl += e.pnl; months.set(key,m); pnl += e.pnl
    const p = point(e.exitTs)
    if (points[points.length-1]?.ts === p.ts) points[points.length-1] = p; else points.push(p)
  }
  // Evaluate drawdown after grouping simultaneous settlements so arbitrary input order cannot change it.
  if (base != null) for (const p of points) { peak=Math.max(peak,p.capital!); drawdown=Math.max(drawdown!,peak>0?(peak-p.capital!)/peak*100:0) }
  if (points.length && points[points.length-1].ts < now) points.push(point(now))
  const monthly: MonthlyPoint[] = [...months].map(([label,m]) => ({ts:m.ts,label,pnl:m.pnl,roi:m.start!=null && m.start>0?m.pnl/m.start*100:null}))
  const thisMonth = monthly.find(m => m.label === monthKey(now))
  return { ordered, points, monthly, pnl, capital: base==null?null:base+pnl, roi: base==null?null:pnl/base*100, maxDrawdown: drawdown, monthRoi: thisMonth ? thisMonth.roi : (base!=null&&base+pnl>0?0:null), wins: ordered.filter(e=>isSettledReviewEntry(e)&&e.pnl>0).length }
}

export function rangeCutoff(months: 1 | 3 | 12 | 0, now: number): number {
  if (months===0) return 0
  const d=new Date(now), day=d.getDate(); d.setDate(1); d.setMonth(d.getMonth()-months)
  const last=new Date(d.getFullYear(),d.getMonth()+1,0).getDate(); d.setDate(Math.min(day,last));return d.getTime()
}

export interface ChartPoint { ts: number; value: number; label?: string }
export function visibleReviewPoints(points: ChartPoint[], since: number): ChartPoint[] {
  const visible=points.filter(p=>p.ts>=since)
  const previous=[...points].reverse().find(p=>p.ts<since)
  if(previous && (!visible.length||visible[0].ts>since))visible.unshift({...previous,ts:since})
  return visible
}
