import {emptyNote,type TradeNote} from '../lib/notes'
import {displayTime} from '../lib/workspace'
import {readDrafts} from '../lib/noteDrafts'
import {getMemo,type Library,type Report} from './archive'
import {fmt,origin,pct,risk,signed} from './analytics'
import type {Round} from './reviewData.mjs'

export type Link={round?:string;report?:string}
export function linkedDraft(notes:TradeNote[],link:Link,create:()=>TradeNote){
  const related=(n:TradeNote)=>!!(link.report&&link.report===n.trainingLink?.report||link.round&&link.round===n.trainingLink?.round)
  const saved=notes.find(related)
  const draft=readDrafts().find(related)
  if(draft)return {draft}
  if(saved)return {id:saved.id}
  return {draft:{...create(),trainingLink:link}}
}
export function roundNote(lib:Library,r:Round):TradeNote{
  const m=getMemo(lib,r.id),v=lib.native[r.id],p=v?.frozen?.thesis
  const lines=['## 模拟训练记录',
    origin(r,lib)+'　'+displayTime(r.ts,true)+' 完成',
    '历史行情　'+displayTime(r.t0,true)+' 至 '+displayTime(r.t1,true)+'（UTC+8）',
    '成交 '+r.fills+' 笔　净盈亏 '+signed(r.pnl)+' U　最大回撤 '+pct(r.maxDD,2)+'　预算倍数 '+fmt(risk(r,m))+' R',
    r.peeked?'提前揭晓':'',p?'## 锁定判断':'## 盘后核对',
    p?'周线背景　'+p.weekly+'　日线结构　'+p.daily+'　阶段 '+p.phase:'',
    p?'倾向　'+p.side+'　'+p.events.join(' / '):'',
    p?.reasons||'',m.trigger?'触发条件　'+m.trigger:'',m.invalidation?'失效条件　'+m.invalidation:'',
    m.exitRule?'退出依据　'+m.exitRule:'','## 执行与改进',
    '结构自评　'+(v?.evaluation.structure||'未评价')+'　执行纪律　'+(m.discipline||'未评价'),m.tags.join(' · '),m.notes,'## 下次练习']
  return {...emptyNote(),symbol:r.symbol,timeframe:r.interval,marketTs:r.ts,title:'模拟复盘 · '+r.symbol+' · '+displayTime(r.ts,true),tags:['模拟训练',...m.tags],body:lines.filter(Boolean).join('\n\n')+'\n'}
}
export function reportNote(r:Report):TradeNote {
  return {...emptyNote(),marketTs:r.at,title:'训练报告 · '+r.title,tags:['模拟训练','复盘报告'],body:r.kind+' · '+displayTime(r.at,true)+'\n\n'+r.text+'\n\n## 我的补充\n'}
}
