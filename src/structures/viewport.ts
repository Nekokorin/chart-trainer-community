import {clamp, dayBars, type Bucket, type Span, type View} from './model.ts'

// Time is measured in 4h bars. The viewport may extend into empty gutters, but
// its intersection with the replay is the only range passed to aggregate().
export type TimeAxis = {start:number; size:number}
export type PriceAxis = {min:number; max:number; log:boolean; guided?:boolean} // log prices when log=true
export type Camera = TimeAxis & {price?:PriceAxis}
export const countBars=(span:Span)=>span.hi-span.lo+1
export const timeAxis=(span:Span):TimeAxis=>({start:span.lo,size:countBars(span)})
export const maxBars=(view:View)=>view==='4h'?550:view==='day'?550*dayBars:view==='week'?550*dayBars*7:Infinity

export function visibleSpan(full:Span,{start,size}:TimeAxis):Span {
  return {lo:Math.max(full.lo,Math.floor(start+1e-7)),hi:Math.min(full.hi,Math.ceil(start+size-1e-7)-1)}
}

// Keep the same instant under the pointer. Fractional starts avoid snapping to
// whole candles on slow drags, particularly on the 4h view.
export function moveTimeAxis(time:TimeAxis,full:Span,view:View,ratio:number,anchor:number,drag=0):TimeAxis {
  const total=countBars(full)
  const min=Math.min(total,view==='week'?6*7*dayBars:view==='day'?6*dayBars:12)
  const size=clamp(time.size*ratio,min,Math.min(total*1.5,maxBars(view)))
  const start=time.start+anchor*(time.size-size)-drag*time.size
  const overlap=Math.min(total,size*.5)
  return {start:clamp(start,full.lo+overlap-size,full.hi+1-overlap),size}
}

export function movePriceAxis(price:PriceAxis,ratio:number,anchor:number,drag=0):PriceAxis {
  const {min,max,log}=price
  const span=max-min
  const next=span*ratio
  const high=max+(next-span)*anchor+drag*span
  return {min:high-next,max:high,log}
}

export function priceAxis(rows:Bucket[],manual?:PriceAxis):PriceAxis {
  const high=Math.max(...rows.map(b=>b.h)),low=Math.min(...rows.map(b=>b.l))
  const log=manual?.log??(high/low>4)
  const lo=log?Math.log(low):low,hi=log?Math.log(high):high
  const pad=Math.max(hi-lo,log ? .001:high*.001)*.085
  if(!manual)return {min:Math.max(log?-Infinity:0,lo-pad),max:hi+pad,log}
  // A single outlying wick should not allow the rest of the chart to vanish.
  // Bound the view by the local range and the middle 70% of closing prices.
  const closes=rows.map(b=>log?Math.log(b.c):b.c).sort((a,b)=>a-b)
  const edge=Math.floor(closes.length*.15)
  const lower=closes[edge],upper=closes[closes.length-1-edge]
  // Combined zoom keeps the central group in view. A deliberate vertical
  // drag or wheel over the price scale allows the user to isolate an extreme.
  const focus=manual.guided?(upper-lower)/.9:0
  const minSpan=Math.max(focus,(hi-lo)*.35,log ? .0001:Math.max(.1,high*.0001))
  const span=clamp(manual.max-manual.min,minSpan,log?12:high*2)
  const from=Math.max(log?-Infinity:0,manual.guided?upper-span*.96:lower-span*.88)
  const to=manual.guided?lower-span*.04:upper-span*.12
  const min=clamp((manual.min+manual.max-span)/2,from,to)
  return {min,max:min+span,log}
}

export function restoreCamera(saved:Camera|undefined,full:Span,view:View):Camera|undefined {
  if(!saved||!Number.isFinite(saved.start)||!Number.isFinite(saved.size)||saved.size<1)return
  const time=moveTimeAxis(saved,full,view,1,0)
  const p=saved.price
  if(!p||typeof p.log!=='boolean'||!Number.isFinite(p.min)||!Number.isFinite(p.max)||p.min>=p.max)return time
  return {...time,price:{min:p.min,max:p.max,log:p.log,guided:p.guided===true}}
}
