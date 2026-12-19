import {isSettledReviewEntry,loadJournal,mergeJournal,type JournalEntry} from '../lib/journal'
import {isExcludedReviewSymbol} from '../lib/realReviewPolicy'
import {planSnapshots,putLocal,readLocal,type Plan,type PlanSnapshot} from '../lib/workspace'
import type {Execution} from '../lib/trading'
import {parseTable} from './reviewData.mjs'

export type Audit={planId:string;tradeId:string;at:number;version:PlanSnapshot;historical:boolean;trigger:string;stop:string;decision:string;notes:string}
export const readAudits=()=>readLocal<Audit[]>('planAudits',[])
export function saveAudit(a:Audit){
  const list=[a,...readAudits().filter(v=>v.tradeId!==a.tradeId||v.planId!==a.planId)]
  putLocal('planAudits',list)
  return list
}
export function removeAudit(a:Audit){
  const list=readAudits().filter(v=>v.tradeId!==a.tradeId||v.planId!==a.planId)
  putLocal('planAudits',list)
  return list
}
export function symbolKey(symbol:string){
  return symbol.trim().toUpperCase().replace(/[\s/_-]/g,'').replace(/(USDT)(SWAP|PERP)$/,'$1')
}
export const matchable=(t:JournalEntry)=>isSettledReviewEntry(t)&&t.reviewState!=='settlement'&&t.entry>0&&t.qty>0&&t.exit>0
export function availablePlan(p:Plan,t:JournalEntry){
  if(t.entryTimeUnknown||!t.entryTs||!matchable(t))return
  const all=planSnapshots(p).filter(v=>v.updated<=t.entryTs).sort((a,b)=>b.updated-a.updated)
  const v=all[0]
  return v&&symbolKey(v.symbol)===symbolKey(t.symbol)?v:undefined
}
export function evaluation(v:PlanSnapshot,t:JournalEntry){
  const side=t.direction==='long'?'做多':'做空'
  const bias=['做多','做空'].includes(v.direction)?v.direction===side?'方向一致':'方向相反':['观望','观察'].includes(v.direction)?'计划观察，实际成交':'未指定明确方向'
  const price=(s:string)=>/^\d+(\.\d+)?$/.test(s.trim())&&Number(s)>0?Number(s):null
  const planned=price(v.entry),stop=price(v.stop),target=price(v.target)
  const spread=planned!=null?(t.entry-planned)/planned:null
  const d=t.direction==='long'?1:-1
  const invalid=['已完成','已失效'].includes(v.status)
  const stopBeyond=stop!=null?(t.exit-stop)*d<0:null
  const goal=target!=null?(t.exit-target)*d>=0:null
  return {side,bias,spread,invalid,stopBeyond,goal}
}
const string=(v:unknown,n=500)=>typeof v==='string'?v.trim().slice(0,n):''
const numeric=(v:unknown)=>typeof v==='number'||typeof v==='string'&&v.trim()?Number(v):NaN
function execution(v:any):Execution {
  if(!['开仓','加仓','减仓','平仓','止损','止盈'].includes(v?.kind)||!Number.isFinite(v.price)||v.price<=0||!Number.isFinite(v.qty)||v.qty<=0||!Number.isSafeInteger(v.ts)||v.ts<=0||v.ts>8e15)throw Error('成交明细有缺失。')
  return {kind:v.kind,qty:v.qty,price:v.price,ts:v.ts,pnl:Number.isFinite(v.pnl)?v.pnl:undefined}
}
function decode(v:any,i:number,occurrences:Map<string,number>):JournalEntry{
  const csv=v&&Object.prototype.hasOwnProperty.call(v,'品种')
  const symbol=string(csv?v.品种:v?.symbol,64).toUpperCase()
  const account=string(csv?v.账户:v?.account,120)||'手动导入'
  const timeframe=string(csv?v.周期:v?.timeframe,20)||'1h'
  const dir=csv?v.方向:v?.direction
  const direction=dir==='多'||dir==='long'?'long':dir==='空'||dir==='short'?'short':null
  const qty=numeric(csv?v.数量:v?.qty),entry=numeric(csv?v.入场:v?.entry),exit=numeric(csv?v.出场:v?.exit)
  const pnl=numeric(csv?v.原始盈亏U||v.盈亏U:v?.pnl)
  const date=string(v?.平仓日期)
  const dateTs=Date.parse(date+'T00:00:00+08:00')
  const exitTs=csv&&!v.出场毫秒?dateTs:numeric(csv?v.出场毫秒:v?.exitTs)
  const rawEntry=numeric(csv?v.入场毫秒:v?.entryTs)
  const unknown=csv?!v.入场毫秒||v.入场时间未知==='是':v?.entryTimeUnknown===true||v?.entryTs==null
  const entryTs=unknown?exitTs:rawEntry
  const state=csv?v.复盘状态:v?.reviewState
  if(!symbol||!direction||![entry,exit,qty].every(n=>Number.isFinite(n)&&n>0)||!Number.isFinite(pnl)||
   ![entryTs,exitTs].every(n=>Number.isSafeInteger(n)&&n>0&&n<8e15)||entryTs>exitTs||
   (state&&!['partial','unknown','settlement','closed'].includes(state))||csv&&!v.出场毫秒&&new Date(dateTs+28800000).toISOString().slice(0,10)!==date)
    throw Error('第 '+(i+1)+' 条记录的品种、成交数值或时间无效，未导入任何记录。')
  const raw=string(csv?v.记录ID:v?.id,500)
  const surrogate=JSON.stringify([account,symbol,direction,entryTs,exitTs,qty,entry,exit,pnl])
  const serial=occurrences.get(surrogate)??0
  occurrences.set(surrogate,serial+1)
  const id=raw||'import:'+surrogate+':'+serial
  if(['__proto__','prototype','constructor'].includes(id))throw Error('记录标识无效。')
  const why=csv?v.出场原因:v?.exitReason
  return {id,account,symbol,timeframe,qty,direction,entry,exit,pnl,entryTs,exitTs,entryTimeUnknown:unknown,reviewState:state||'closed',
    r:Number.isFinite(v?.r)?v.r:0,blind:false,savedAt:Date.now(),tag:string(v?.tag)||null,note:string(csv?v.交易计划:v?.note,16000),
    exitReason:['止损','止盈','手动','减仓'].includes(why)?why:'手动',executions:Array.isArray(v?.executions)?v.executions.map(execution):undefined,
    syncKey:string(v?.syncKey)||undefined,accountId:string(v?.accountId)||undefined}
}
export function parseActual(text:string,existing=loadJournal('real')){
  const raw=text.replace(/^\uFEFF/,'').trim()
  const json=raw.startsWith('[')||raw.startsWith('{')
  const source=json?JSON.parse(raw):parseTable(raw)
  const entries=Array.isArray(source)?source:source?.entries
  if(source?.store==='sim'||!Array.isArray(entries)||!entries.length||entries.length>30000||!json&&(!('账户' in entries[0])||!('平仓日期' in entries[0])))throw Error('请选择交易助手的实盘 CSV 或包含平仓记录的实盘 JSON。')
  const occurrences=new Map<string,number>()
  const ids=new Map(existing.map(x=>[x.id,x]))
  const list:JournalEntry[]=[]
  let duplicates=0,excluded=0
  for(const [i,record] of entries.entries()){
    const item=decode(record,i,occurrences)
    if(isExcludedReviewSymbol(item.symbol)||!matchable(item)){excluded++;continue}
    const found=ids.get(item.id)
    if(found){
      if(found.symbol!==item.symbol||found.direction!==item.direction||found.exitTs!==item.exitTs||Math.abs(found.pnl-item.pnl)>.0051)throw Error('同一记录 ID 的交易内容不一致，未提交导入。')
      duplicates++;continue
    }
    list.push(item);ids.set(item.id,item)
  }
  return {list,excluded,duplicates,unknown:list.filter(e=>e.entryTimeUnknown).length}
}
export function commitActual(input:ReturnType<typeof parseActual>){
  return mergeJournal(input.list,'real')
}
