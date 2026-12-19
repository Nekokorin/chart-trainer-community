import { dayOf, putLocal } from '../lib/workspace'
import { exportRow, type RecordV2 } from '../training/session'
import { storedRounds } from '../training/storage'
import { mergeRounds, normalizeNote, parseExport, type Memo, type Round } from './reviewData.mjs'

export type Report={id:string;at:number;title:string;text:string;kind:'AI'|'旧版'|'本地';keys:string[];focus?:string}
export type ReviewMemo=Memo & {tags:string[]}
type Source='裸 K'|'文件'|'本机'
export type Library={
  rows:Round[]; notes:Record<string,ReviewMemo>; native:Record<string,RecordV2>
  origins:Record<string,Source>; reports:Report[]
}
export const emptyLibrary=():Library=>({rows:[],notes:{},native:{},origins:{},reports:[]})
export const errorText=(e:unknown)=>e instanceof Error?e.message:String(e)
export const plain=(v:unknown,max=1000)=>typeof v==='string'?v.trim().slice(0,max):''
export const reviewTags=['过早入场','追价','逆势加仓','未设止损','移动止损','过早离场','频繁交易','错过信号','结构误判','超出计划']
export const normalizeMemo=(v:Partial<ReviewMemo>):ReviewMemo=>({...normalizeNote(v),tags:reviewTags.filter(t=>v?.tags?.includes?.(t))})
function original(r:RecordV2):ReviewMemo {
  const p=r.frozen?.thesis
  return normalizeMemo({trigger:p?.trigger,invalidation:p?.invalid,risk:Number(p?.risk),planConfirmed:!!p,
    discipline:r.evaluation.discipline,notes:r.evaluation.note,tags:r.evaluation.mistakes})
}
export function getMemo(lib:Library,id:string) {
  const r=lib.native[id], entry=lib.notes[id]
  if(!r)return entry??normalizeMemo({})
  const base=original(r)
  if(!entry)return base
  return {...entry,risk:base.risk,planConfirmed:base.planConfirmed,trigger:r.frozen?base.trigger:entry.trigger,
    invalidation:r.frozen?base.invalidation:entry.invalidation}
}
export function noteIndex(lib:Library) {
  return Object.fromEntries(lib.rows.map(r=>[r.id,getMemo(lib,r.id)]))
}
function safeJson(value:string){try{return JSON.parse(value)}catch{return null}}
function oldReport(key:string,raw:any,rows:Round[]):Report|null {
  if(!Number.isSafeInteger(raw?.generatedAt)||raw.generatedAt<0||raw.generatedAt>8e15||!raw.content)return null
  const c=raw.content, p=c.nextPractice, q=safeJson(key)
  const section=(a:unknown,f:(x:any)=>string)=>Array.isArray(a)?a.map(f).filter(Boolean).join('\n\n'):''
  const text=[plain(c.summary,5000),section(c.findings,x=>[x?.title,x?.evidence,x?.interpretation].map(v=>plain(v,2000)).filter(Boolean).join('\n')),
    section(c.rounds,x=>[plain(x?.id),plain(x?.observation,2000)].filter(Boolean).join('  ')),
    p&&['下次练习',plain(p.focus),plain(p.rule),plain(p.target)].filter(Boolean).join(' · '),
    section(c.missingEvidence,x=>plain(x))].filter(Boolean).join('\n\n')
  const keys=rows.filter(r=>Array.isArray(c.rounds)&&c.rounds.some((x:any)=>x?.id===r.id)).map(r=>r.id)
  if(!text)return null
  return {id:'legacy:'+raw.generatedAt+':'+key,at:raw.generatedAt,title:'裸 K 复盘 · '+(q?.period==='all'?'全部':plain(q?.end)||dayOf(raw.generatedAt)),
    text,kind:'旧版',keys,focus:plain(p?.focus)}
}
function verifiedRecord(record:RecordV2|undefined,row:Round){
  if(!record||record.version!==2||!['free','wyckoff'].includes(record.mode)||record.stage!=='review'||record.spec?.symbol!==row.symbol||
    typeof record.spec.fingerprint!=='string'||!Number.isInteger(record.spec.start)||record.t0!==row.t0||record.t1!==row.t1||record.ended!==row.ts||
    typeof record.id!=='string'||typeof record.focus!=='string'||!(record.base>0)||!Number.isFinite(record.base)||
    !record.evaluation||!Array.isArray(record.evaluation.mistakes)||!Array.isArray(record.book?.fills)||
    !Array.isArray(record.marks)||!Array.isArray(record.viewed)||!Array.isArray(record.changes)||!Array.isArray(record.book.log)||
    record.book.position||record.book.pending||record.book.fills.length!==row.fills||
    Math.abs(record.book.wallet-record.book.initial-row.pnl)>1e-6)return
  if([record.evaluation.note,record.evaluation.discipline,record.evaluation.structure,...record.evaluation.mistakes].some(x=>typeof x!=='string'))return
  if(record.frozen&&(!record.frozen.thesis||!Number.isFinite(record.frozen.at)||!Number.isSafeInteger(record.frozen.i)||
    !Array.isArray(record.frozen.thesis.events)||!record.frozen.thesis.events.every(s=>typeof s==='string')||!Array.isArray(record.frozen.marks)||
    Object.entries(record.frozen.thesis).some(([k,v])=>k!=='events'&&typeof v!=='string')))return
  if(!record.book.log.every(e=>e&&Number.isFinite(e.i)&&typeof e.action==='string'&&typeof e.detail==='string')||
     !record.changes.every(c=>c&&Number.isFinite(c.i)&&typeof c.period==='string'))return
  return record
}
export function mergeContent(lib:Library,text:string,source:Source){
  const rows=parseExport(text)
  const data=text.replace(/^\uFEFF/,'').trim().startsWith('{')?JSON.parse(text.replace(/^\uFEFF/,'')):null
  const merged=mergeRounds(lib.rows,rows)
  const next={...lib,rows:merged.rows,origins:{...lib.origins},notes:{...lib.notes},native:{...lib.native}}
  const reports=new Map(lib.reports.map(r=>[r.id,r]))
  let conflicts=0
  const old=new Map(lib.rows.map(r=>[r.id,r]))
  rows.forEach((r,i)=>{
    const before=old.get(r.id)
    if(before&&(before.fills!==r.fills||Math.abs(before.pnl-r.pnl)>1e-6))conflicts++
    if(!before)old.set(r.id,r)
    next.origins[r.id]=source==='本机'?'本机':next.origins[r.id]??source
    const v=verifiedRecord(data?.rounds[i]?.v2,r)
    if(v&&(source==='本机'||!next.native[r.id]))next.native[r.id]=v
    if(!next.notes[r.id]&&data?.notes?.[r.id])next.notes[r.id]=normalizeMemo(data.notes[r.id])
  })
  if(conflicts)throw Error('存在 '+conflicts+' 局同一时间、同品种且区间相同的冲突记录，成交笔数或盈亏不同。已取消本次导入，请检查源文件。')
  for(const [key,val] of Object.entries(data?.reviews??{})){
    const rep=oldReport(key,val,rows)
    if(rep&&!reports.has(rep.id))reports.set(rep.id,rep)
  }
  if(Array.isArray(data?.reports))for(const v of data.reports){
    if(!plain(v?.id)||!plain(v?.text)||!Number.isSafeInteger(v.at)||v.at<0||v.at>8e15||reports.has(v.id))continue
    reports.set(v.id,{id:plain(v.id,2048),text:plain(v.text,120000),at:v.at,title:plain(v.title),kind:v.kind==='旧版'?'旧版':v.kind==='AI'?'AI':'本地',
      focus:plain(v.focus),keys:rows.filter(r=>Array.isArray(v.keys)&&v.keys.includes(r.id)).map(r=>r.id)})
  }
  next.reports=[...reports.values()].sort((a,b)=>b.at-a.at)
  return {lib:next,added:merged.added,updated:merged.updated,duplicates:merged.duplicates}
}
export function exportLibrary(lib:Library,selected=lib.rows){
  const ids=new Set(selected.map(r=>r.id))
  const rounds=selected.map(r=>({...r,v2:lib.native[r.id]}))
  const notes=Object.fromEntries(Object.entries(lib.notes).filter(([id])=>ids.has(id)))
  return JSON.stringify({version:2,source:'交易助手社区版',exportedAt:Date.now(),rounds,notes,
    reports:selected.length===lib.rows.length?lib.reports:lib.reports.filter(rep=>rep.keys.length&&rep.keys.every(id=>ids.has(id)))},null,2)
}
export function downloadText(filename:string,text:string,type='application/json'){
  const url=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),20000)
}
// All changes use one serial read-modify-write transaction, so overlapping actions cannot
// revert another window's memo, a newly finished session, or an imported report.
async function snapshot(update?:(lib:Library)=>Library){
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('chart-trainer.review.v2',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('library')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
    req.onblocked=()=>reject(Error('复盘库被占用，请关闭其它交易助手窗口。'))
  })
  try{return await new Promise<Library>((resolve,reject)=>{
    const tx=db.transaction('library',update?'readwrite':'readonly')
    const store=tx.objectStore('library')
    const req=store.get('v2')
    let next:Library
    req.onsuccess=()=>{
      try{
        const before:Library=req.result??emptyLibrary()
        next=update?update(before):before
        if(update&&next!==before)store.put(next,'v2')
      }catch(e){tx.abort();reject(e)}
    }
    tx.oncomplete=()=>resolve(next)
    tx.onabort=()=>reject(tx.error??Error('复盘库写入失败。'))
    tx.onerror=()=>reject(tx.error??req.error)
  })}finally{db.close()}
}
function indexProgress(lib:Library){
  const day=dayOf()
  const legacy=lib.rows.filter(r=>dayOf(r.ts)===day&&lib.origins[r.id]!=='本机').length
  putLocal('externalProgress',{day,done:legacy})
  putLocal('progress',{day,done:lib.rows.filter(r=>dayOf(r.ts)===day).length})
}
export async function readLibrary(){
  const local=await storedRounds()
  const lib=await snapshot(before=>{
    const present=new Set(Object.entries(before.native).filter(([key])=>before.origins[key]==='本机').map(([,r])=>r.id))
    const additions=local.filter(r=>!present.has(r.id))
    return additions.length?mergeContent(before,JSON.stringify({rounds:additions.map(exportRow)}),'本机').lib:before
  })
  indexProgress(lib)
  return lib
}
export async function importFile(file:File){
  if(file.size>64*1024*1024)throw Error('请导入 64 MB 以内的训练档案。')
  const text=await file.text()
  let summary=''
  const lib=await snapshot(before=>{
    const result=mergeContent(before,text,'文件')
    summary='新增 '+result.added+' 局，补全 '+result.updated+' 局，重复 '+result.duplicates+' 局。'
    return result.lib
  })
  indexProgress(lib)
  return {lib,summary}
}
export async function saveMemo(id:string,note:ReviewMemo){
  return snapshot(before=>{
    if(!before.origins[id])throw Error('此局不存在，未保存。')
    return {...before,notes:{...before.notes,[id]:normalizeMemo(note)}}
  })
}
export async function saveReport(report:Report){
  return snapshot(before=>({...before,reports:[report,...before.reports.filter(r=>r.id!==report.id)]}))
}
