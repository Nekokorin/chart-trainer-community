import { loadPack, maxSteps, minBackground, randomSpec, type Spec } from './market'
import type { Mode, RecordV2, Session } from './session'

export type DrillIntent={mode:Mode;focus:string;sample?:Spec;origin?:string;reason?:string;repeat?:boolean}
export const exercises:Record<string,{task:string;check:string;criterion:string}>={
  '区间边界':{task:'先标记日线区间上下沿，观察靠近边界时的成交量和收盘。',check:'是否在看到后续走势前画出了有效边界？',criterion:'开局已标边界'},
  '回踩确认':{task:'区分首次冲出与缩量回测。先写可接受的回踩条件，再决定是否入场。',check:'入场时确认信号出现了吗？记录没有等待的原因。',criterion:'开局已写确认条件'},
  '量价背离':{task:'比较最近两次推动的成交量、价差和收盘位置，寻找努力与结果的差异。',check:'判断是否同时用了成交量和价格推进幅度？',criterion:'已记录量价依据'},
  '假突破':{task:'先画区间，记录突破后重新回到区间的条件，以及持续突破的反证。',check:'有没有等到收回区间或回测的证据？',criterion:'已写失效条件'},
  '耐心观望':{task:'先决定什么情形不做。没有满足计划时允许整局观望。',check:'没有信号时是否仍然下了单？',criterion:'已记录观望或入场依据'},
  '执行纪律':{task:'开局写下整局风险预算和作废条件，逐笔核对仓位变化。',check:'区分滑点、计划内亏损和主动偏离。',criterion:'净亏未超出事前预算'},
}
export function focusOf(tag:string){
  if(Object.prototype.hasOwnProperty.call(exercises,tag))return tag
  if(/过早入场|错过信号|回踩|确认|测试/.test(tag))return '回踩确认'
  if(/频繁|耐心|观望|追价/.test(tag))return '耐心观望'
  if(/量价|背离|成交量/.test(tag))return '量价背离'
  if(/突破|Spring|UTAD/.test(tag))return '假突破'
  if(/结构|区间|位置/.test(tag))return '区间边界'
  return '执行纪律'
}
export function drillCheck(r:RecordV2){
  const t=r.frozen?.thesis
  const ex=exercises[r.focus]
  if(!ex)return
  const risk=Number(t?.risk)
  const ok=r.focus==='区间边界'?!!t?.levels?.trim()||!!r.frozen?.marks.length:
    r.focus==='回踩确认'?!!t?.trigger?.trim():r.focus==='量价背离'?!!t?.reasons?.trim():
    r.focus==='假突破'?!!t?.invalid?.trim():r.focus==='耐心观望'?!!t?.reasons?.trim()||!!r.thesis.reasons?.trim():
    !r.book.fills.length||!(risk>0)?null:r.book.wallet-r.book.initial>=-risk-1e-8
  return {criterion:ex.criterion,ok:r.mode==='free'&&!t&&r.focus!=='耐心观望'?null:ok}
}
export function promptFor(s:Session){
  const item=exercises[s.focus]
  return item&&(s.stage==='review'?item.check:item.task)
}
// Score only completed 4h candles available before this decision point. Never inspect
// outcomes, labels, the next 15m candle or a full-day high that has yet to happen.
export function backgroundScore(data:Float64Array,start:number,focus:string){
  const end=start-start%16
  if(end<64*16)return -Infinity
  const bars=[]
  for(let i=end-64*16;i<end;i+=16){
    let h=-Infinity,l=Infinity,v=0
    for(let j=i*6;j<(i+16)*6;j+=6){
      h=Math.max(h,data[j+2]);l=Math.min(l,data[j+3]);v+=data[j+5]
    }
    bars.push({h,l,v,close:data[(i+15)*6+4],open:data[i*6+1]})
  }
  const base=bars.slice(0,-4),near=bars.slice(-4)
  const floor=Math.min(...base.map(b=>b.l)),ceiling=Math.max(...base.map(b=>b.h)),span=ceiling-floor
  if(!(span>0))return 0
  const latest=near[3],vMean=base.reduce((n,b)=>n+b.v,0)/base.length
  const price=(latest.close-floor)/span
  const distance=Math.min(Math.abs(1-price),Math.abs(price))
  const breach=near.some(b=>b.h>ceiling||b.l<floor)
  if(focus==='假突破')return (breach&&price>0&&price<1?3:0)+1/(.2+distance)
  if(focus==='回踩确认')return (breach?2:0)+(latest.v<vMean?1:0)+1/(.2+distance)
  if(focus==='量价背离')return Math.max(...near.map(b=>Math.min(8,b.v/(vMean||1))/(.05+Math.abs(b.close-b.open)/span)))
  if(focus==='耐心观望')return 1/(.15+Math.abs(price-.5))
  return 1/(.1+distance)
}
export async function nextSpec(focus:string,previous?:Spec){
  const choice=randomSpec(previous)
  if(!Object.prototype.hasOwnProperty.call(exercises,focus)||focus==='执行纪律')return choice
  const data=await loadPack(choice.symbol,choice.fingerprint)
  const range=data.length/6-maxSteps-minBackground
  let score=-Infinity
  for(let i=0;i<28;i++){
    const start=minBackground+Math.floor(Math.random()*range)
    const value=backgroundScore(data,start,focus)
    if(value>score){score=value;choice.start=start}
  }
  return choice
}
