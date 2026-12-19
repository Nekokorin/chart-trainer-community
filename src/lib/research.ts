import {splitSymbols,type TradeNote} from './notes'

const names={
  direction:['方向','倾向','操作倾向','方向判断','多空方向'],
  background:['周线','周线背景','市场背景','背景','大级别背景','周线结构'],
  structure:['日线','日线结构','结构判断','当前结构判断','结构','市场结构','阶段'],
  zone:['关键位置','关键价位','关注位置','关注区间','关键区域','关键点位','重要价位','关键支撑与阻力'],
  trigger:['等待信号','触发条件','入场条件','入场信号','进场条件','确认条件'],
  invalid:['失效条件','失效','结构失效条件','放弃条件','失效信号','无效条件','反证'],
  entry:['计划入场价','入场价','入场','计划入场','建仓价','进场价'],
  stop:['止损价','止损','计划止损'],
  target:['目标','止盈','目标价','止盈价'],
  summary:['核心结论','一句话结论','定调','主要判断','观点','核心观点','近期结论','我的判断'],
  action:['操作计划','应对计划','交易计划','操作','计划与执行'],
} as const
export const extractedKeys=Object.keys(names) as (keyof typeof names)[]
export type ThesisCard=Record<keyof typeof names,string>
const aliases=new Map<string,keyof typeof names>()
for(const key of extractedKeys)for(const name of names[key])aliases.set(name,key)
export function extractResearch(text:string):ThesisCard {
  const fields:Partial<Record<keyof typeof names,string[]>>={}
  let block:keyof typeof names|undefined
  for(const raw of text.replace(/\r/g,'').split('\n')){
    if(!raw.trim())continue
    const cleaned=raw.replace(/^\s*(?:[>#]+|[·•✦◦*+\-]|\d+[)、.．])\s*/,'').replace(/[*_]+/g,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').trim()
    if(!cleaned)continue
    const label=cleaned.match(/^(?:【([^】]{1,22})】|([\u4e00-\u9fa5a-zA-Z0-9 ]{1,18})\s*[：:])\s*(.*)$/)
    const name=(label?.[1]??label?.[2]??cleaned).trim()
    const key=aliases.get(name)
    if(key){
      fields[key]??=[]
      const value=(label?.[3]??'').replace(/^[：:\s]+/,'').trim()
      if(value)fields[key]!.push(value)
      block=(!value||/^#+\s/.test(raw))?key:undefined
    }else if(/^#+\s|^【|^\s*---/.test(raw)||label&&!/^\s*[-*•]/.test(raw)){
      block=undefined
    }else if(block&&fields[block]!.length<5)fields[block]!.push(cleaned)
  }
  return Object.fromEntries(extractedKeys.map(key=>[key,[...new Set(fields[key]??[])].join(' · ').slice(0,480)])) as ThesisCard
}
export function availableNotes(notes:TradeNote[],symbol:string,at=Date.now()){
  const asset=symbol.toUpperCase(),base=asset.replace(/USDT$/,'')
  return notes.filter(n=>{
    if(n.trainingLink||n.marketTs>at)return false
    const list=splitSymbols(n.symbol)
    return !asset||!list.length||list.includes(asset)||list.includes(base)
  }).sort((a,b)=>b.marketTs-a.marketTs||b.updatedTs-a.updatedTs)
}
export const researchLabels:([keyof ThesisCard,string])[]=[
  ['summary','核心观点'],['direction','方向'],['background','周线背景'],['structure','日线结构'],['zone','关键价位'],
  ['trigger','触发条件'],['invalid','失效条件'],['action','操作计划'],['entry','入场价'],['stop','止损价'],['target','目标价']
]
