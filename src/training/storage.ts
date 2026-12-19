import { dayOf, putLocal, readLocal } from '../lib/workspace'
import { initialConfig, type Config, type Session, type RecordV2, exportRounds } from './session'

export function getConfig(){
  const cfg=readLocal<Config>('trainingSettings',initialConfig)
  return {...initialConfig,...cfg,costs:{...initialConfig.costs,...cfg.costs}}
}
export function saveConfig(next:Config){
  if(![next.batchSize,next.goal].every(x=>Number.isInteger(x)&&x>=1&&x<=200))throw Error('每场局数和每日目标为 1 至 200。')
  if(!Number.isFinite(next.capital)||next.capital<100||next.capital>100000000)throw Error('初始资金应在 100 到 1 亿 U 之间。')
  if(!Number.isFinite(next.costs.feeBps+next.costs.slipBps)||next.costs.feeBps<0||next.costs.feeBps>50||next.costs.slipBps<0||next.costs.slipBps>100)throw Error('手续费范围 0–50 bp，滑点范围 0–100 bp。')
  putLocal('trainingSettings',next)
  putLocal('dailyGoal',next.goal)
}
export function currentSession():Session|null{
  const raw=localStorage.getItem('ct.v2.activeTraining')
  if(!raw)return null
  const data=JSON.parse(raw)
  if(!data)return null
  if(data.version!==2||!data.spec||!data.book||!Number.isInteger(data.cursor)||data.cursor<data.spec.start||!Array.isArray(data.marks))throw Error('检测到旧版或损坏的进行中存档，已停止写入。')
  return data
}
export function checkpoint(s:Session|null){
  putLocal('activeTraining',s)
}
const storeName='rounds'
function database(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('chart-trainer.sim.v2',1)
    req.onupgradeneeded=()=>req.result.createObjectStore(storeName,{keyPath:'id'})
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
    req.onblocked=()=>reject(Error('训练记录正在被其他窗口占用。'))
  })
}
async function transaction<T>(mode:IDBTransactionMode,run:(s:IDBObjectStore)=>IDBRequest<T>){
  const db=await database()
  try{
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(storeName,mode)
      const req=run(tx.objectStore(storeName))
      tx.oncomplete=()=>resolve(req.result)
      tx.onabort=()=>reject(tx.error??Error('写入训练记录失败'))
      tx.onerror=()=>reject(tx.error??req.error)
    })
  }finally{db.close()}
}
export function rememberProgress(list:RecordV2[]){
  const day=dayOf()
  const external=readLocal('externalProgress',{day:'',done:0})
  putLocal('progress',{day,done:list.filter(r=>dayOf(r.ended)===day).length+(external.day===day?external.done:0)})
}
export function storedRounds():Promise<RecordV2[]>{return transaction('readonly',s=>s.getAll())}
export async function history(){
  const records=await storedRounds()
  records.sort((a,b)=>b.ended-a.ended)
  // Commit the outcome before clearing the checkpoint. An interrupted save can be
  // retried by ID, and never adds an extra round on the next launch.
  const active=currentSession()
  if(active&&records.some(r=>r.id===active.id))checkpoint(null)
  rememberProgress(records)
  return records
}
export async function recordRound(round:RecordV2) {
  await transaction('readwrite',s=>s.put(round))
}
export function downloadHistory(rows:RecordV2[]){
  if(!rows.length)throw Error('还没有已结算的训练记录。')
  const url=URL.createObjectURL(new Blob([exportRounds(rows)],{type:'application/json;charset=utf-8'}))
  const el=document.createElement('a')
  el.href=url;el.download='交易助手-裸K复盘-'+dayOf()+'-'+rows.length+'局.json'
  document.body.appendChild(el);el.click();el.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
