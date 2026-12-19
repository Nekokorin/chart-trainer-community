import { TF_MS } from '../lib/timeframes'
import { barMs, maxSteps, type Spec } from './market'
import type { Round } from '../integrated/reviewData.mjs'

async function cache(key:string,values?:Float64Array){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const q=indexedDB.open('chart-trainer.tapes.v2',1)
    q.onupgradeneeded=()=>q.result.createObjectStore('packs')
    q.onsuccess=()=>resolve(q.result)
    q.onerror=()=>reject(q.error)
  })
  try{return await new Promise<Float64Array>((resolve,reject)=>{
    const tx=db.transaction('packs',values?'readwrite':'readonly')
    const store=tx.objectStore('packs')
    const req=values?store.put(values,key):store.get(key)
    tx.oncomplete=()=>resolve(values??req.result)
    tx.onabort=()=>reject(tx.error??Error('无法保存复盘行情。'))
    tx.onerror=()=>reject(tx.error??req.error)
  })}finally{db.close()}
}
async function sha256(data:Float64Array){
  const hash=await crypto.subtle.digest('SHA-256',new Uint8Array(data.buffer as ArrayBuffer))
  return 'replay:'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function replayData(spec:Spec){
  const data=await cache(spec.symbol+'|'+spec.fingerprint)
  if(!data||await sha256(data)!==spec.fingerprint)throw Error('未找到本局离线行情或校验未通过。请从原始记录重新获取行情。')
  return data
}
// Only invoked by an explicit download in the completed round detail.
// Data is immutable and resumable by digest, never fetched while a blind session is running.
export async function prepareReplay(r:Round,progress:(percent:number)=>void,stopped:()=>boolean):Promise<Spec>{
  const read=window.trainerNative?.contractCandles
  if(!read||!['15m','1h','4h','1d'].includes(r.interval)||!/^([A-Z0-9]{2,24})USDT$/.test(r.symbol)||r.market&&r.market!=='crypto')throw Error('当前档案无法补取 15 分钟合约行情。')
  const start=r.t0+TF_MS[r.interval as keyof typeof TF_MS]
  if(!Number.isSafeInteger(start)||start%barMs)throw Error('原开局时间无法定位到 15 分钟 K 线。')
  const since=start-180*96*barMs
  const until=Math.min(start+maxSteps*barMs,Math.floor(Date.now()/barMs)*barMs)
  if(until<=start)throw Error('原起点之后尚无已收盘行情。')
  const all=new Map<number,number[]>()
  for(let left=since;left<until;left+=1996*barMs){
    if(stopped())throw Error('已停止，本机已保存下载完成的部分。')
    const right=Math.min(left+1996*barMs,until)-barMs
    const bars=await read({symbol:r.symbol,interval:'15m',t0:left,t1:right,online:true})
    for(const values of bars)if(values.length===6&&values[0]%barMs===0&&values[0]>=left&&values[0]<=right)all.set(values[0],values)
    progress(Math.floor((right+barMs-since)/(until-since)*100))
  }
  let first=start,last=start
  while(first>since&&all.has(first-barMs))first-=barMs
  while(last<until&&all.has(last))last+=barMs
  const index=(start-first)/barMs
  if(index<7*96||last===start)throw Error('缺少连续的 15 分钟背景或后续行情，未创建练习。可改练同类题。')
  const data=new Float64Array((last-first)/barMs*6)
  for(let t=first;t<last;t+=barMs)data.set(all.get(t)!,6*(t-first)/barMs)
  const fingerprint=await sha256(data)
  if(stopped())throw Error('已停止。')
  await cache(r.symbol+'|'+fingerprint,data)
  return {symbol:r.symbol,start:index,fingerprint}
}
