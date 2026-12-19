// The archive stores 4h timestamps as UTC epoch milliseconds. Only display labels
// use UTC+8. Daily/weekly/monthly boundaries always follow the exchange in UTC.
export const stepMs = 14_400_000
export const dayBars = 6
export const clamp = (x:number, min:number, max:number) => Math.max(min, Math.min(x, max))
const money = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const units = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
export const price = (p:number) => money.format(p)
export const rounded = (p:number) => units.format(p)
export function stamp(epoch:number) {
  return new Date(epoch + 8 * 3_600_000).toISOString().slice(0,16).replace('T',' ')
}
export type Candle = {o:number; h:number; l:number; c:number; v:number}
export type Series = { bars:Candle[]; at:(index:number)=>number; source:string; unit:string }
export type Mark = {
  bar:number; known:number; name:string; label:string; high:boolean; line:boolean; tone:number; price:number
}
export type Event = {label:string; bar:number|null}
export type Example = {
  id:string; anchor:number; signal:number; focus:number; tag:string; question:string
  marks:Mark[]; events:Event[]; compare:Mark[]
}
export type Topic = {
  id:string; title:string; source:Series; examples:Example[]
  signalName:string; method:{title:string; text:string}[]
}
export type Interval = '4h' | 'day' | 'week' | 'month'
export type View = Interval | 'auto'
export const periods:Record<Interval,string> = { '4h':'4 小时',day:'日线',week:'周线',month:'月线' }
export const windows = [2,7,14,21,30,35,45,60,90,120,180,365,730,0]
export type Span = {lo:number;hi:number}
export type Bucket = Span & Candle & {partial:boolean}

export function summarize(bars:Candle[],lo:number,hi:number):Candle {
  let h=-Infinity,l=Infinity,v=0
  for (let j=lo;j<=hi;j++) {
    h=Math.max(h,bars[j].h)
    l=Math.min(l,bars[j].l)
    v+=bars[j].v
  }
  return {o:bars[lo].o,h,l,c:bars[hi].c,v}
}
export function trailing(bars:Candle[],bar:number) {
  const {h,l,v}=summarize(bars,Math.max(0,bar-dayBars+1),bar)
  return {volume:v,range:h-l}
}
export function aggregate(feed:Series,span:Span,frame:Interval):Bucket[] {
  const rows:Bucket[]=[]
  let start=span.lo
  while(start<=span.hi) {
    let a=start,b=start
    if(frame!=='4h') {
      const time=feed.at(start), d=new Date(time)
      const utc=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())
      const month=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1)
      const monday=utc-((d.getUTCDay()+6)%7)*dayBars*stepMs
      const first=frame==='month'?month:frame==='week'?monday:utc
      const next=frame==='month'?Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1):first+dayBars*stepMs*(frame==='week'?7:1)
      a=(first-feed.at(0))/stepMs
      b=(next-feed.at(0))/stepMs-1
    }
    // Never aggregate through an unrevealed part of a higher-period candle.
    const end=Math.min(b,span.hi)
    rows.push({...summarize(feed.bars,start,end),lo:start,hi:end,partial:start!==a||end!==b})
    start=end+1
  }
  return rows
}
export function sortedExamples(data:Example[]) {
  return data.slice().sort((a,b)=>a.anchor-b.anchor||a.id.localeCompare(b.id))
}
export function bounds(e:Example, before:number, after:number, total:number):Span {
  return {lo:before?Math.max(0,e.anchor-dayBars*before):0,hi:after?Math.min(total-1,e.signal+after*dayBars):total-1}
}
export function fit(span:Span,from:number,amount:number):Span {
  const n=clamp(Math.round(amount),Math.min(12,span.hi-span.lo+1),span.hi-span.lo+1)
  const lo=clamp(Math.round(from),span.lo,span.hi-n+1)
  return {lo,hi:lo+n-1}
}
export function selectInterval(view:View,n:number,width:number):Interval {
  if(view!=='auto')return view
  const target=clamp(Math.floor(width/3.6),90,320)
  return n<=target?'4h':n<=Math.max(target,190)*6?'day':n<=target*42?'week':'month'
}
export function visibleMarks(example:Example,bounds:Span) {
  return example.marks.filter(m=>m.bar>=bounds.lo&&m.known<=bounds.hi)
}
export function visibleEvents(example:Example,now:number) {
  return example.events.map(e=>({...e,bar:e.bar!==null&&e.bar<=now?e.bar:null}))
}
export function elapsed(n:number) {
  if(n===0)return '起点'
  return [n>=6?Math.floor(n/6)+' 天':'',n%6?(n%6)*4+' 小时':''].filter(Boolean).join(' ')
}
