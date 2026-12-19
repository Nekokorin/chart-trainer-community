import catalog from '../history.json'
import { TF_MS } from '../lib/timeframes'
import type { Kline } from '../lib/binance'

// A cursor counts CLOSED 15m bars. The first unseen index is always cursor.
// The display period and the advance interval are intentionally independent.
export const periods = ['1w','1d','4h','1h','15m'] as const
export type Period = typeof periods[number]
export const stepKeys = ['15m','1h','4h','1d'] as const
export type Step = typeof stepKeys[number]
export const names: Record<Period,string> = {'1w':'周线','1d':'日线','4h':'4 小时','1h':'1 小时','15m':'15 分钟'}
export const barMs = TF_MS['15m']
export const maxSteps = 28*96
export const minBackground = 70*7*96
export const profile = {symbols:catalog.length, bars:catalog.reduce((a,x)=>a+x.count,0)}
export type Spec = {symbol:string;start:number;fingerprint:string}
export interface Snapshot {bars:Kline[]; partial:boolean;elapsed:number;total:number}
export interface Tape {
  spec:Spec; base:number; limit:number
  bar:(index:number)=>Kline
  candles:(period:Period,cursor:number,max?:number)=>Snapshot
  clock:(cursor:number)=>number
}

export function periodOpen(time:number, tf:Period){
  // UTC weeks start on Monday, four days after 1970-01-01.
  const width=TF_MS[tf],shift=tf==='1w'?4*86400000:0
  return Math.floor((time-shift)/width)*width+shift
}
export function randomSpec(previous?:Spec):Spec{
  const entry=catalog.filter(c=>catalog.length<2||c.symbol!==previous?.symbol)
  const pair=entry[Math.floor(Math.random()*entry.length)]
  const count=pair.count-maxSteps-minBackground
  if(count<=0)throw Error('连续历史区间不足')
  return {symbol:pair.symbol,start:minBackground+Math.floor(Math.random()*count),fingerprint:pair.sha256}
}

export function createTape(data:Float64Array, spec:Spec):Tape{
  const length=data.length/6, first=data[0]
  if(!Number.isInteger(length)||!Number.isSafeInteger(spec.start)||spec.start<1||spec.start>=length||!Number.isSafeInteger(first)||first%barMs)throw Error('训练区间或起点损坏')
  for(let i=0;i<length;i++){
    const j=i*6,o=data[j+1],h=data[j+2],l=data[j+3],c=data[j+4],v=data[j+5]
    if(data[j]!==first+i*barMs || !(l>0&&h>=Math.max(o,c)&&l<=Math.min(o,c)&&v>=0&&Number.isFinite(h+v)))throw Error('K 线时间不连续或量价异常，已停止加载。')
  }
  const base=data[6*(spec.start-1)+4]
  let sum=0
  const from=Math.max(0,spec.start-96)
  for(let i=from;i<spec.start;i++)sum+=data[i*6+5]
  const volumeBase=sum/(spec.start-from)||1
  const limit=Math.min(length,spec.start+maxSteps)
  const clock=(cursor:number)=>first+cursor*barMs
  function bar(i:number):Kline{
    if(!Number.isInteger(i)||i<0||i>=limit)throw Error('行情游标越界')
    const j=6*i
    return {timestamp:data[j],open:data[j+1]/base*100,high:data[j+2]/base*100,low:data[j+3]/base*100,close:data[j+4]/base*100,volume:data[j+5]/volumeBase*100}
  }
  // Every completed bucket is immutable. Only the current bucket may be read
  // partially, and that bucket is never cached as a completed candle.
  const closed=new Map<Period,Map<number,Kline>>()
  function candles(tf:Period,cursor:number,max=700):Snapshot{
    if(!Number.isInteger(cursor)||cursor<spec.start||cursor>limit||!Number.isInteger(max)||max<1)throw Error('无效回放时刻')
    const width=TF_MS[tf],total=width/barMs
    const now=clock(cursor)
    const last=periodOpen(now-1,tf)
    const start=Math.max(Math.ceil((first-periodOpen(first,tf))/width)*width+periodOpen(first,tf),last-(max-1)*width)
    let cached=closed.get(tf)
    if(!cached){cached=new Map();closed.set(tf,cached)}
    const bars:Kline[]=[]
    for(let t=start;t<=last;t+=width){
      const full=t+width<=now
      const known=full?cached.get(t):undefined
      if(known){bars.push(known);continue}
      const begin=(t-first)/barMs, end=Math.min(begin+total,cursor)
      const agg=bar(begin)
      for(let i=begin+1;i<end;i++){
        const j=6*i
        agg.high=Math.max(agg.high,data[j+2]/base*100)
        agg.low=Math.min(agg.low,data[j+3]/base*100)
        agg.close=data[j+4]/base*100
        agg.volume+=data[j+5]/volumeBase*100
      }
      if(full)cached.set(t,agg)
      bars.push(agg)
    }
    const elapsed=(now-last)/barMs
    return {bars,partial:elapsed<total,elapsed,total}
  }
  return {spec,base,limit,clock,bar,candles}
}

let lastPack: {hash:string;data:Float64Array}|undefined
export async function loadPack(symbol:string,hash?:string){
  const pack=catalog.find(e=>e.symbol===symbol&&(!hash||e.sha256===hash))
  if(!pack)throw Error('存档与当前历史数据版本不一致，请保留存档并检查行情包。')
  if(lastPack?.hash===pack.sha256)return lastPack.data
  const read=window.trainerNative?.trainingHistory
  const bytes=read ? new Uint8Array(await read(pack.symbol)) :
    new Uint8Array(await (await fetch('./history/'+pack.symbol+'.bin.gz')).arrayBuffer())
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
  if(digest!==pack.sha256)throw Error('训练行情包校验失败，未开始训练。')
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  const data=new Float64Array(await new Response(stream).arrayBuffer())
  if(data.length!==pack.count*6||data[0]!==pack.start||data[data.length-6]+barMs!==pack.until)throw Error('历史数据长度错误')
  lastPack={hash:pack.sha256,data}
  return data
}
export async function loadTape(spec:Spec):Promise<Tape>{
  if(!spec.fingerprint)throw Error('存档缺少行情版本。')
  const data=spec.fingerprint.startsWith('replay:')?await (await import('./customTape')).replayData(spec):await loadPack(spec.symbol,spec.fingerprint)
  return createTape(data,spec)
}
