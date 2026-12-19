import catalog from '../history.json'
import type { Kline } from '../lib/binance'
import { readLocal } from '../lib/workspace'
import { TF_MS } from '../lib/timeframes'
import { barMs, loadPack, periodOpen, periods, type Period, type Spec } from '../training/market'
import type { Round, Fill } from './reviewData.mjs'

export const isTF=(tf:string):tf is Period=>periods.includes(tf as Period)
export const eligibleMarket=(r:Round)=>(!r.market||r.market==='crypto')&&/^[A-Z0-9]{2,24}USDT$/.test(r.symbol)&&isTF(r.interval)
export function fillTime(r:Round,f:Fill){
  const i=f.i, n=r.bars
  if(!eligibleMarket(r)||!isTF(r.interval)||i==null||n==null||!Number.isSafeInteger(n)||!Number.isSafeInteger(i)||i<0||i>n)return null
  const width=TF_MS[r.interval]
  return i===0?r.t0:i===n?r.t1:r.t1-r.t0===n*width?r.t0+i*width:null
}
export type Exit={at:number|null;index:number;side:number;price:number;flat:boolean;forced:boolean;automatic:boolean}
export function exits(r:Round):Exit[]{
  if(!r.list||r.list.length!==r.fills)return []
  let pos=0,error=0
  const output:Exit[]=[]
  for(const [index,f] of r.list.entries()){
    const {price,side,n,tag}=f
    if(price==null||price<=0||n==null||n<=0||!side||Math.abs(side)!==1)return []
    const dir=Math.sign(pos),qty=n/price
    const close=dir>0?tag.endsWith('平多'):dir<0&&tag.endsWith('平空')
    error+=.0051/price+qty*.0000001
    pos+=side*qty
    if(Math.abs(pos)<=error){pos=0;error=0}
    if(!close||side===dir||pos!==0&&Math.sign(pos)!==dir)continue
    output.push({at:fillTime(r,f),index,side:dir,price,flat:pos===0,forced:tag.includes('强平')||f.type==='强平',automatic:tag.startsWith('结束')})
  }
  return output
}
export function lastExit(r:Round){
  return exits(r).reverse().find(e=>e.flat&&e.index===r.fills-1&&!e.automatic&&!e.forced&&e.at!=null)
}
export function excursion(e:Exit,bars:Kline[],tf:Period,n:number,now=Date.now()){
  if(e.at==null)return null
  const width=TF_MS[tf]
  const index=new Map(bars.map(b=>[b.timestamp,b]))
  let favorable=0,adverse=0,close=0
  for(let i=1;i<=n;i++){
    const stamp=e.at+i*width,b=index.get(stamp)
    if(!b||stamp+width>now)return null
    const high=100*(b.high/e.price-1),low=100*(b.low/e.price-1)
    favorable=Math.max(favorable,e.side>0?high:-low)
    adverse=Math.max(adverse,e.side>0?-low:high)
    close=e.side*100*(b.close/e.price-1)
  }
  return {favorable,adverse,close}
}
export function packReplay(r:Round):Spec|undefined {
  if(!eligibleMarket(r)||!isTF(r.interval))return
  const pack=catalog.find(p=>p.symbol===r.symbol)
  if(!pack)return
  const start=(r.t0+TF_MS[r.interval]-pack.start)/barMs
  if(!Number.isSafeInteger(start)||start<96*7||start>=pack.count)return
  return {symbol:r.symbol,fingerprint:pack.sha256,start}
}
export function packBars(data:Float64Array,tf:Period,t0:number,t1:number){
  const width=TF_MS[tf], size=width/barMs*6
  const start=periodOpen(Math.max(t0,data[0]),tf)
  const output:Kline[]=[]
  for(let t=start;t<=t1;t+=width){
    const j=(t-data[0])/barMs*6
    if(j<0||j+size>data.length||t<t0)continue
    let h=-Infinity,l=Infinity,v=0,valid=true
    for(let k=j;k<j+size;k+=6){
      if(data[k]!==t+(k-j)/6*barMs){valid=false;break}
      h=Math.max(h,data[k+2]);l=Math.min(l,data[k+3]);v+=data[k+5]
    }
    if(valid&&l>0&&Number.isFinite(v+h))output.push({timestamp:t,open:data[j+1],high:h,low:l,close:data[j+size-2],volume:v})
  }
  return output
}
export function preparedFor(r:Round){
  if(typeof localStorage==='undefined')return
  return readLocal<Spec|undefined>('prepared:'+r.id,undefined)
}
export async function priceRange(r:Round,tf:Period,t0:number,t1:number,online=false,supplement?:Float64Array){
  if(!eligibleMarket(r))throw Error('仅能定位有完整时间信息的 USDT 合约档案。')
  const width=TF_MS[tf]
  const until=Math.min(periodOpen(Date.now(),tf)-width,periodOpen(t1,tf))
  const since=Math.max(periodOpen(t0,tf),until-3999*width)
  const pack=catalog.find(p=>p.symbol===r.symbol&&p.start<=until&&p.until>since)
  const values=pack?packBars(await loadPack(pack.symbol),tf,since,until):[]
  const all=new Map(values.map(b=>[b.timestamp,b]))
  let saved=supplement
  if(!saved){
    const spec=preparedFor(r)
    if(spec?.fingerprint?.startsWith('replay:')&&spec.symbol===r.symbol){
      try{saved=await (await import('../training/customTape')).replayData(spec)}catch{ /* Always try the price cache too. */ }
    }
  }
  if(saved)for(const bar of packBars(saved,tf,since,until))if(!all.has(bar.timestamp))all.set(bar.timestamp,bar)
  const read=window.trainerNative?.contractCandles
  const total=Math.max(0,(until-since)/width+1)
  if(read&&all.size<total){
    const gaps=[]
    for(let t=since;t<=until;t+=width)if(!all.has(t))gaps.push(t)
    const extra=await read({interval:tf,symbol:r.symbol,t0:gaps[0],t1:gaps[gaps.length-1],online})
    for(const [timestamp,open,high,low,close,volume] of extra){
      if([timestamp,open,high,low,close,volume].every(Number.isFinite)&&timestamp>=since&&timestamp<=until&&
        (timestamp-since)%width===0&&low>0&&high>=Math.max(open,close)&&low<=Math.min(open,close)&&volume>=0&&!all.has(timestamp))
        all.set(timestamp,{timestamp,open,high,low,close,volume})
    }
  }
  return {bars:[...all.values()].sort((a,b)=>a.timestamp-b.timestamp),total,missing:total-all.size}
}
export async function exitSummary(rows:Round[],online=false,progress?:(done:number,of:number)=>void,stopped?:()=>boolean){
  const considered=rows.filter(r=>r.fills)
  const selected=considered.flatMap(r=>{
    const e=lastExit(r)
    return e&&e.at!=null&&isTF(r.interval)?[{r,e,tf:r.interval,at:e.at}]:[]
  })
  const five=[],ten=[]
  let unavailable=0
  for(const [i,{r,e,tf,at}] of selected.entries()){
    if(stopped?.())throw Error('已停止统计。')
    progress?.(i+1,selected.length)
    const w=TF_MS[tf]
    try{
      const data=await priceRange(r,tf,at+w,at+w*10,online)
      const a=excursion(e,data.bars,tf,5),b=excursion(e,data.bars,tf,10)
      if(a)five.push(a)
      if(b)ten.push(b)
    }catch{unavailable++}
  }
  function median(values:number[]){
    values.sort((a,b)=>a-b)
    const n=values.length
    return n?(values[Math.floor(n/2)]+values[Math.ceil(n/2)-1])/2:null
  }
  return {traded:considered.length,eligible:selected.length,unavailable,fiveCount:five.length,tenCount:ten.length,positiveClose10:ten.filter(e=>e.close>0).length,
    favorable5:median(five.map(e=>e.favorable)),adverse5:median(five.map(e=>e.adverse)),favorable10:median(ten.map(e=>e.favorable)),adverse10:median(ten.map(e=>e.adverse))}
}
