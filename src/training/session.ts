import type { ChartLevel } from '../components/PriceCanvas'
import { TF_MS } from '../lib/timeframes'
import { dayOf } from '../lib/workspace'
import { cancel, freshBook, processCandle, reduce, type Book, type Costs } from './broker'
import { barMs, type Period, type Spec, type Step, type Tape } from './market'

export type Mode = 'free'|'wyckoff'
export const modeName={free:'盘感训练',wyckoff:'威科夫体系训练'}
export type Stage='judge'|'plan'|'execute'|'review'
export const stageName={judge:'判断',plan:'计划',execute:'执行',review:'自评'}
export const eventTags=['Spring','Test','SOS','BU','LPS','UTAD','SOW','LPSY','未确认']
export const focusList=['自由观察','区间边界','回踩确认','量价背离','假突破','耐心观望','执行纪律']
export interface Thesis {
  weekly:string; daily:string; phase:string; side:string; reasons:string; events:string[]
  trigger:string; invalid:string; levels:string; entry:string; stop:string; target:string; risk:string
}
export type Evaluation={structure:string; discipline:string; note:string; mistakes:string[]}
export type Config={capital:number;costs:Costs;goal:number;batchSize:number;focus:string}
export const initialConfig:Config={capital:10000,costs:{feeBps:5,slipBps:2,maintenanceBps:50},goal:20,batchSize:20,focus:focusList[0]}
export interface Session {
  version:2; id:string; batchId:string; round:number; batchSize:number; created:number; spec:Spec; cursor:number
  mode:Mode; focus:string; stage:Stage; period:Period; step:Step; speed:number; book:Book; marks:ChartLevel[]
  thesis:Thesis; frozen?:{at:number;i:number;thesis:Thesis;marks:ChartLevel[]}; evaluation:Evaluation
  viewed:Period[]; changes:{i:number;period:Period}[]; lastOrder?:number; peeked:boolean; endReason?:string
  ended?:number; aux:boolean; reattemptOf?:string; exerciseSource?:string
}
export interface RecordV2 extends Session {ended:number; endReason:string; base:number;t0:number;t1:number}
export function begin(mode:Mode,cfg:Config,spec:Spec,previous?:RecordV2,reattemptOf?:string):Session {
  const same=previous&&previous.mode===mode&&previous.round<previous.batchSize
  const period=mode==='wyckoff'?'1w':'4h'
  return {version:2,id:crypto.randomUUID(),batchId:same?previous.batchId:crypto.randomUUID(),
    round:same?previous.round+1:1,batchSize:same?previous.batchSize:cfg.batchSize,created:Date.now(),spec,cursor:spec.start,
    mode,focus:cfg.focus,stage:mode==='free'?'execute':'judge',period,step:'1h',speed:1,
    book:freshBook(cfg.capital,cfg.costs),marks:[],peeked:false,aux:true,reattemptOf,
    thesis:{weekly:'',daily:'',phase:'',side:'',reasons:'',events:[],trigger:'',invalid:'',levels:'',entry:'',stop:'',target:'',risk:''},
    evaluation:{structure:'',discipline:'',note:'',mistakes:[]},viewed:[period],changes:[{i:0,period}]}
}
export const indexOf=(s:Session)=>s.cursor-s.spec.start
export function changePeriod(s:Session,p:Period):Session{
  if(s.period===p)return s
  return {...s,period:p,viewed:[...new Set([...s.viewed,p])],changes:[...s.changes,{i:indexOf(s),period:p}]}
}
export function validate(s:Session,stage:'judge'|'plan'){
  if (s.mode==='free')return
  const t=s.thesis
  if(!t.weekly||!t.daily||!t.phase||!t.side||!t.reasons.trim())throw Error('请记录周线背景、日线结构、阶段、倾向和量价依据。')
  if(!s.viewed.includes('1w')||!s.viewed.includes('1d'))throw Error('请在周线和日线核对结构。')
  if(stage==='plan'){
    if(!t.trigger.trim()||!t.invalid.trim())throw Error('请填写等待信号与放弃条件，观望时也可记录重新评估的条件。')
    if(t.side!=='观望'&&(!(Number(t.risk)>0)||!Number.isFinite(Number(t.risk))||Number(t.risk)>s.book.initial))throw Error('请填写大于零、且不超过初始资金的单局风险预算。')
    for(const v of [t.entry,t.stop,t.target])if(v.trim()&&(!Number.isFinite(Number(v))||Number(v)<=0))throw Error('计划价位应为正数。')
  }
}
export function lock(s:Session):Session{
  if(s.stage!=='plan'||s.frozen)throw Error('当前计划已锁定。')
  validate(s,'plan')
  const freeze={at:Date.now(),i:indexOf(s),thesis:structuredClone(s.thesis),marks:structuredClone(s.marks)}
  return changePeriod({...s,frozen:freeze,stage:'execute'},'1h')
}
export function assertExecutable(s:Session){
  if(s.stage!=='execute'||s.ended||s.mode==='wyckoff'&&!s.frozen)throw Error('请先完成计划，再开始回放。')
}
export function order(s:Session,next:Book):Session{
  assertExecutable(s)
  if(s.frozen?.thesis.side==='观望'&&(next.position||next.pending))throw Error('本局计划为观望，只记录观察过程。')
  return {...s,book:next,lastOrder:indexOf(s)}
}
export function step(s:Session,tape:Tape):Session{
  assertExecutable(s)
  const end=Math.min(tape.limit,s.cursor+TF_MS[s.step]/barMs)
  let book=s.book
  for(let i=s.cursor;i<end;i++)book=processCandle(book,tape.bar(i),i+1-s.spec.start)
  return {...s,cursor:end,book}
}
export function finish(s:Session,tape:Tape,peek=false):Session{
  assertExecutable(s)
  const i=indexOf(s)
  let book=cancel(s.book,i,'本局结束，撤销委托')
  if(book.position)book=reduce(book,1,tape.bar(s.cursor-1).close,i,'结束')
  const reason=book.liqs?'发生强平':book.fills.length?'交易结束':book.log.some(e=>e.action.startsWith('挂单'))?'未成交':'观望'
  return {...s,ended:Date.now(),peeked:peek,stage:'review',book,endReason:reason}
}
export function complete(s:Session,tape:Tape):RecordV2 {
  if(s.stage!=='review'||!s.ended||!s.endReason||s.book.position||s.book.pending)throw Error('本局尚未结算。')
  if(s.mode==='wyckoff'&&(!s.evaluation.structure||!s.evaluation.discipline||!s.evaluation.note.trim()))throw Error('请评价结构判断与执行纪律，并写下一条复盘记录。')
  return {...s,ended:s.ended,endReason:s.endReason,base:tape.base,
    t0:tape.clock(s.spec.start-1),t1:tape.clock(s.cursor-1)}
}
// Older importers key rounds on (finished timestamp, symbol, interval, t0, t1).
// Allocate once, before persistence: repeated exports must produce identical keys.
export function uniqueCompletion(r:RecordV2, saved:RecordV2[]):RecordV2{
  const same=saved.find(x=>x.id===r.id)
  if(same)return {...r,ended:same.ended}
  const taken=new Set(saved.filter(x=>x.spec.symbol===r.spec.symbol&&x.t0===r.t0&&x.t1===r.t1).map(x=>x.ended))
  let ended=r.ended
  while(taken.has(ended))ended++
  return {...r,ended}
}
export const net=(s:Session)=>s.book.wallet-s.book.initial
export const traded=(s:Session)=>s.book.fills.length>0
export function riskMultiple(s:Session){
  const r=Number(s.frozen?.thesis.risk)
  return traded(s)&&Number.isFinite(r)&&r>0?net(s)/r:null
}
export function summarize(list:RecordV2[]){
  const deals=list.filter(traded),wins=deals.filter(x=>net(x)>0)
  const graded=list.filter(r=>r.evaluation.discipline)
  const rate=graded.filter(r=>r.evaluation.discipline==='遵守').length
  const tagCounts:Record<string,number>={}
  for(const r of list)for(const m of r.evaluation.mistakes)tagCounts[m]=(tagCounts[m]??0)+1
  const measured=deals.map(riskMultiple).filter((v):v is number=>v!=null)
  return {total:list.length,today:list.filter(x=>dayOf(x.ended)===dayOf()).length,deals:deals.length,winRate:deals.length?wins.length/deals.length:null,
    won:wins.length,watched:list.filter(x=>x.endReason==='观望').length,missed:list.filter(x=>x.endReason==='未成交').length,
    peeked:list.filter(x=>x.peeked).length,fees:deals.reduce((sum,r)=>sum+r.book.fees,0),pnl:deals.reduce((sum,r)=>sum+net(r),0),
    discipline:graded.length?rate/graded.length:null,graded:graded.length,
    meanR:measured.length?measured.reduce((a,b)=>a+b,0)/measured.length:null,
    mistakes:Object.entries(tagCounts).sort((a,b)=>b[1]-a[1])}
}

// KKING-compatible core, using actual exchange prices and original 15m offsets.
// Normalized prices and the complete, untruncated audit trail live in v2.
export function exportRow(r:RecordV2){
  return {id:r.id,ts:r.ended,symbol:r.spec.symbol,interval:'15m',t0:r.t0,t1:r.t1,market:'crypto',
    pnl:net(r),fills:r.book.fills.length,list:r.book.fills.map(f=>({...f,qty:f.qty*100/r.base,price:f.price*r.base/100})),
    fees:r.book.fees,startW:r.book.initial,endW:r.book.wallet,maxDD:r.book.maxDD,bars:indexOf(r),liqs:r.book.liqs,
    reason:r.endReason,peeked:r.peeked,v2:r}
}
export function exportRounds(rows:RecordV2[]){
  return JSON.stringify({version:2,source:'交易助手',exportedAt:Date.now(),rounds:rows.map(exportRow)},null,2)
}
