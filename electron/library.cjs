const path = require('node:path')
const fs = require('node:fs')
const crypto = require('node:crypto')

function readJSON(file,empty) {
  try { return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')) }
  catch(err) {
    if(err.code==='ENOENT')return empty
    throw Error('本地文件读取失败，原文件已保留。'+path.basename(file))
  }
}
function atomicJSON(file,data) {
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const tmp=file+'.'+crypto.randomUUID()+'.tmp'
  const fd=fs.openSync(tmp,'wx')
  try {fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  fs.renameSync(tmp,file)
}
const sha=data=>crypto.createHash('sha256').update(data).digest('hex')
const validName=n=>typeof n==='string'&&/^[\w.-]{1,200}\.(?:jpg|png)$/i.test(n)
const validId=n=>typeof n==='string'&&n.length>0&&n.length<=240
const validNote=n=>n&&validId(n.id)&&typeof n.title==='string'&&typeof n.body==='string'&&Number.isFinite(n.marketTs)&&
  Array.isArray(n.images)&&n.images.every(validName)&&Array.isArray(n.tags)&&n.tags.every(x=>typeof x==='string')
function notebook(root) {
  const dir=path.join(root,'notes'),file=path.join(dir,'index.json')
  const versions=id=>path.join(dir,'history',sha(id)+'.json')
  const trash=path.join(dir,'recycle.json')
  function list(){
    const rows=readJSON(file,[])
    if(!Array.isArray(rows)||rows.some(n=>!validNote(n)))throw Error('笔记索引无效，已停止写入。')
    return rows
  }
  function history(id){
    if(!validId(id))throw Error('笔记编号不正确')
    const versionsList=readJSON(versions(id),[])
    if(!Array.isArray(versionsList))throw Error('笔记历史无效，原数据已保留。')
    return versionsList
  }
  function archive(previous,action){
    if(!previous)return
    const snapshots=history(previous.id)
    const at=Math.max(Date.now(),(snapshots[0]?.at||0)+1)
    atomicJSON(versions(previous.id),[{at,action,note:previous},...snapshots])
  }
  function save(note,action='编辑'){
    if(!validNote(note))throw Error('笔记格式无效')
    const rows=list(),idx=rows.findIndex(n=>n.id===note.id)
    if(idx>=0) {
      if(note.createdTs!==rows[idx].createdTs)throw Error('编号已存在，请重新加载笔记。')
      archive(rows[idx],action)
      rows[idx]=note
    }else rows.push(note)
    atomicJSON(file,rows)
  }
  function remove(id) {
    const rows=list(),item=rows.find(n=>n.id===id)
    if(!item)return
    archive(item,'移入回收站')
    atomicJSON(trash,[{at:Date.now(),note:item},...readJSON(trash,[]).filter(d=>d.note.id!==id)])
    atomicJSON(file,rows.filter(n=>n.id!==id))
  }
  function recycled() {
    const ids=new Set(list().map(n=>n.id))
    return readJSON(trash,[]).filter(d=>!ids.has(d.note.id))
  }
  function restore(id, at) {
    const item=at===null?recycled().find(d=>d.note.id===id):history(id).find(d=>d.at===at)
    if(!item)throw Error('找不到原版本，请刷新。')
    save({...item.note,updatedTs:Date.now()},'还原')
    if(at===null)atomicJSON(trash,readJSON(trash,[]).filter(d=>d.note.id!==id))
    return id
  }
  return {list,save,history,remove,restore,recycled}
}

const widths={'15m':900000,'1h':3600000,'4h':14400000,'1d':86400000,'1w':604800000}
function validateQuery(q){
  const tf=Object.hasOwn(widths,q?.interval)?q.interval:null
  if(!tf||typeof q.symbol!=='string'||!/^[A-Z0-9]{2,24}USDT$/.test(q.symbol)||
    !Number.isSafeInteger(q.t0)||!Number.isSafeInteger(q.t1)||q.t0<1483228800000||q.t1<q.t0||
    q.t1-q.t0>4000*widths[tf]||q.t0>Date.now())throw Error('行情查询范围无效')
  return widths[tf]
}
function readCandles(dir,q){
  validateQuery(q)
  if(!fs.existsSync(dir))return []
  const prefix='usd-m-'+q.symbol+'-'+q.interval+'-'
  const rows=new Map()
  for(const name of fs.readdirSync(dir)){
    if(!name.startsWith(prefix)||!/^\d+-\d+\.json$/.test(name.slice(prefix.length)))continue
    const file=path.join(dir,name)
    if(fs.lstatSync(file).isSymbolicLink())continue
    try{
      for(const row of readJSON(file,[])){
        const v=Array.isArray(row)?row.slice(0,6).map(Number):null
        if(v&&v.length===6&&v.every(Number.isFinite)&&v[0]>=q.t0&&v[0]<=q.t1)rows.set(v[0],v)
      }
    }catch{ /* A corrupt price cache is a cache miss, never a trading record. */ }
  }
  return [...rows.values()].sort((a,b)=>a[0]-b[0])
}
async function candles(cache,q,fetchFn) {
  const step=validateQuery(q)
  const all=new Map()
  for(const row of readCandles(cache,q))all.set(row[0],row)
  if(q.online===true){
    // Explicit, public, symbol-specific price fetch. Never attach journal fields or keys.
    for(let start=q.t0;start<=q.t1;start+=step*499){
      const until=Math.min(q.t1,start+498*step)
      let complete=true
      for(let t=start;t<=until;t+=step)if(!all.has(t)){complete=false;break}
      if(complete)continue
      const qs=new URLSearchParams({symbol:q.symbol,interval:q.interval,startTime:String(start),endTime:String(until+step-1),limit:'499'})
      const res=await fetchFn('https://fapi.binance.com/fapi/v1/klines?'+qs,{redirect:'error',signal:AbortSignal.timeout(14500)})
      if(!res.ok)throw Error('公开合约行情暂不可用，HTTP '+res.status)
      const rows=await res.json()
      if(!Array.isArray(rows))throw Error('公开合约行情返回格式异常')
      const valid=rows.map(a=>a.slice(0,6).map(Number)).filter(a=>a.length===6&&a.every(Number.isFinite)&&a[0]>=start&&a[0]<=until&&a[0]+step<=Date.now()&&a[3]>0&&a[2]>=Math.max(a[1],a[4])&&a[3]<=Math.min(a[1],a[4])&&a[5]>=0)
      if(!valid.length)continue
      atomicJSON(path.join(cache,'usd-m-'+q.symbol+'-'+q.interval+'-'+start+'-'+until+'.json'),valid)
      for(const row of valid)all.set(row[0],row)
    }
  }
  return [...all.values()].sort((a,b)=>a[0]-b[0])
}
module.exports={notebook,readJSON,atomicJSON,candles,validateQuery}
