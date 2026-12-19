import {useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent} from 'react'
import {
  aggregate, clamp, fit, periods, price, rounded, selectInterval, stamp,
  type Bucket, type Mark, type Series, type Span, type View
} from './model'
import {
  countBars, movePriceAxis, moveTimeAxis, priceAxis, type Camera, type PriceAxis
} from './viewport'

type Props = {
  feed:Series; window:Span; selected:Span; view:View; marks:Mark[]; signal:number; show:boolean
  camera:Camera; navigate:(next:Camera)=>void; change:(span:Span)=>void
}
const color=(m:Mark)=>'var(--st-tone-'+m.tone+')'
const clock=(feed:Series,i:number)=>stamp(feed.at(i))
const left=7
function project(rows:Bucket[],width:number,height:number,camera:Camera) {
  const right=width-77,base=height-25,top=29,bottom=height-Math.max(93,height*.22)
  const vol=Math.max(1,...rows.map(b=>b.v))
  const axis=priceAxis(rows,camera.price)
  const {log,min,max}=axis
  const high=log?Math.exp(max):max,low=log?Math.exp(min):min
  const y=(v:number)=>top+(max-(log?Math.log(v):v))*(bottom-top)/(max-min)
  const unitX=(right-left)/camera.size
  const at=(i:number)=>left+unitX*(i-camera.start)
  const x=(i:number)=>at((rows[i].lo+rows[i].hi+1)/2)
  const column=(i:number)=>unitX*countBars(rows[i])
  const find=(i:number)=>rows.findIndex(b=>b.lo<=i&&b.hi>=i)
  const ticks:number[]=[]
  if(log&&high/low>4){
    for(let d=Math.floor(Math.log10(low));d<=Math.ceil(Math.log10(high));d++){
      for(const factor of [1,1.5,2,3,5,7]){
        const p=factor*10**d
        if(p>=low&&p<=high&&(!ticks.length||y(ticks[ticks.length-1])-y(p)>32))ticks.push(p)
      }
    }
  }else{
    const delta=(high-low||1)/Math.max(4,Math.floor((bottom-top)/48))
    const unit=10**Math.floor(Math.log10(delta))
    const pitch=unit*([1,1.5,2,2.5,3,4,5,6,8,10].find(u=>u*unit>=delta)??10)
    for(let i=Math.ceil(low/pitch)*pitch;i<=high;i+=pitch) {
      if(!ticks.length||y(ticks[ticks.length-1])-y(i)>28)ticks.push(i)
    }
  }
  const candles=rows.map((b,i)=>({x:x(i),width:column(i),top:y(b.h),bottom:y(b.l)}))
  return {x,y,at,unitX,find,low,high,vol,log,axis,base,top,bottom,right,column,ticks,candles}
}

// Put labels near the exact 4h anchor, even when one weekly candle contains
// several different events. The price is never replaced by a weekly extreme.
function place(marks:Mark[],chart:ReturnType<typeof project>,span:Span) {
  const {x,y,find,low,high,right,bottom}=chart
  const anchors=marks.filter(m=>m.bar<=span.hi&&(m.line||m.bar>=span.lo)&&m.price>=low&&m.price<=high)
    .map(m=>({m,u:m.bar<span.lo?left:clamp(x(find(m.bar)),left,right),v:y(m.price)}))
  const used:{tx:number;ty:number}[]=[]
  return anchors.map(a=>{
    let best=Infinity,pos:{tx:number;ty:number}|undefined
    for(const dy of [24,50,76,-24,-50,-76,102,-102])for(const dx of [0,24,-24,48,-48,72,-72,96,-96,144,-144]){
      const tx=clamp(a.u+dx,left+21,right-21)
      const ty=clamp(a.v+(a.m.high?-1:1)*dy,13,bottom+11)
      let cost=Math.abs(tx-a.u)+Math.abs(ty-a.v)+(dy<0?36:0)+(Math.abs(ty-a.v)<15?37:0)
      if(cost>=best||used.some(p=>Math.abs(p.tx-tx)<46&&Math.abs(p.ty-ty)<24))continue
      if(anchors.some(b=>a!==b&&Math.abs(b.u-tx)<23&&Math.abs(b.v-ty)<14))continue
      if(chart.candles.some(c=>Math.abs(c.x-tx)<22+c.width*.32&&c.top<ty+12&&c.bottom>ty-12))cost+=115
      if(cost>=best)continue
      best=cost
      pos={tx,ty}
    }
    if(pos)used.push(pos)
    return {...a,pos}
  })
}
function overview(feed:Series,bounds:Span,width:number) {
  const n=bounds.hi-bounds.lo+1,step=Math.max(1,Math.ceil(n/(width*1.5)))
  const points:{index:number;value:number}[]=[]
  for(let i=bounds.lo;i<=bounds.hi;i+=step){
    const index=Math.min(bounds.hi,i+step-1)
    points.push({index,value:feed.bars[index].c})
  }
  const low=Math.min(...points.map(q=>q.value)),high=Math.max(...points.map(q=>q.value))
  const scale=high/low>4?Math.log:(v:number)=>v
  const x=(i:number)=>left+(width-left*2)*(i-bounds.lo)/n
  const line=points.map(q=>x(q.index+.5).toFixed(1)+','+(7+33*(scale(high)-scale(q.value))/(scale(high)-scale(low)||1)).toFixed(1)).join(' ')
  return {line,x,dx:(width-left*2)/n}
}
type PlotDrag={kind:'plot';x:number;y:number;id:number;time:Camera;price:PriceAxis;moveX:boolean;moveY:boolean}
type MapDrag={kind:'left'|'right'|'pan'|'select';x:number;start:Span;index:number;id:number}
export default function ReplayChart({feed,window:full,selected,camera,navigate,view,signal,marks,show,change}:Props) {
  const box=useRef<HTMLDivElement>(null)
  const plot=useRef<SVGSVGElement>(null)
  const drag=useRef<PlotDrag|MapDrag>()
  const clip=useId()
  const [size,resize]=useState({width:780,height:385})
  const [hover,point]=useState<number>()
  const [moving,setMoving]=useState(false)
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(([e])=>{
      const {width,height}=e.contentRect
      if(width&&height)resize({width:Math.max(280,Math.floor(width)),height:Math.max(275,Math.floor(height))})
    })
    observer.observe(box.current!)
    return ()=>observer.disconnect()
  },[])
  const {width,height}=size
  const n=countBars(selected)
  const period=selectInterval(view,Math.min(countBars(full),camera.size),width-84)
  const rows=useMemo(()=>aggregate(feed,selected,period),[feed,selected.lo,selected.hi,period])
  const chart=useMemo(()=>project(rows,width,height,camera),[rows,width,height,camera.start,camera.size,camera.price])
  const {x,y,at,unitX,find,vol,axis,base,top,bottom,right,column,ticks}=chart
  const positions=useMemo(()=>place(marks,chart,selected),[chart,marks,selected.lo,selected.hi])
  const map=useMemo(()=>overview(feed,full,width),[feed,full.lo,full.hi,width])
  const a=map.x(selected.lo),b=map.x(selected.hi+1)
  const x0=find(signal),split=x0<0?left:clamp(at(rows[x0].hi+1),left,right)
  const target=hover===undefined||hover<left||hover>=right?-1:find(Math.floor(camera.start+(hover-left)/unitX))
  const current=rows[target]??rows[rows.length-1]
  const tradeDate=(i:number)=>clock(feed,i).slice(0,10)
  const withHour=period==='4h'&&unitX*6>=54
  const label=(i:number)=>n>365*6?tradeDate(i).slice(0,7):withHour?clock(feed,i).slice(5,13)+'时':tradeDate(i).slice(5)
  // Leave room for the first and last date even on a partially clipped candle.
  const timeTicks=useMemo(()=>{
    const half=withHour?39:n>365*6?30:23
    const tx=(i:number)=>clamp(x(i),left+half,right-half)
    const last=rows.length-1
    const indices=[0]
    for(let i=1;i<last;i++){
      if(tx(i)-tx(indices[indices.length-1])>=Math.max(96,2*half+12)&&tx(last)-tx(i)>=2*half+12)indices.push(i)
    }
    if(last&&tx(last)-tx(0)>=2*half+8)indices.push(last)
    return indices.map(i=>({i,u:clamp(x(i),left,right),tx:tx(i)}))
  },[chart,rows,withHour,n])
  // A non-passive listener keeps the page stationary, including at zoom limits.
  useLayoutEffect(()=>{
    const el=plot.current!
    // Several native wheel events can arrive before React commits a frame.
    let pending={...camera,price:axis}
    function wheel(event:WheelEvent) {
      if(!event.deltaY)return
      event.preventDefault()
      if(drag.current)return
      const bounds=el.getBoundingClientRect()
      const u=event.clientX-bounds.left,v=event.clientY-bounds.top
      const ticks=event.deltaMode===0?clamp(event.deltaY/100,-1,1):Math.sign(event.deltaY)
      const ratio=1.15**ticks
      const priceOnly=u>=right,timeOnly=!priceOnly&&v>=bottom+16
      const time=priceOnly?pending:moveTimeAxis(pending,full,view,ratio,clamp((u-left)/(right-left),0,1))
      const vertical=priceOnly?ratio:time.size/pending.size
      const price=timeOnly?pending.price:{
        ...movePriceAxis(pending.price,vertical,clamp((v-top)/(bottom-top),0,1)),
        guided:!priceOnly
      }
      pending={...time,price}
      point(priceOnly?undefined:u)
      navigate(pending)
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  })
  function start(event:PointerEvent<SVGSVGElement>,main:boolean) {
    if(event.button!==0||drag.current)return
    const bounds=event.currentTarget.getBoundingClientRect()
    const u=event.clientX-bounds.left,v=event.clientY-bounds.top
    if(main){
      drag.current={kind:'plot',x:u,y:v,id:event.pointerId,time:camera,price:axis,moveX:u<right,moveY:u>=right||v<bottom+16}
      setMoving(true)
      point(undefined)
    }else{
      const index=clamp(full.lo+Math.floor((u-left)/map.dx),full.lo,full.hi)
      const edge=Math.min(Math.abs(u-a),Math.abs(u-b))<=12
      const all=selected.lo===full.lo&&selected.hi===full.hi
      const kind=edge?(Math.abs(u-a)<=Math.abs(u-b)?'left':'right'):all?'select':'pan'
      const original=!edge&&(u<a||u>b)?fit(full,index-n/2,n):selected
      if(original!==selected)change(original)
      drag.current={kind,x:u,start:original,index,id:event.pointerId}
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function move(event:PointerEvent<SVGSVGElement>,main:boolean) {
    const bounds=event.currentTarget.getBoundingClientRect()
    const u=event.clientX-bounds.left,v=event.clientY-bounds.top
    const d=drag.current
    if(!d){
      if(main)point(u)
      return
    }
    if(event.pointerId!==d.id)return
    if(d.kind==='plot'){
      const time=d.moveX?moveTimeAxis(d.time,full,view,1,0,(u-d.x)/(right-left)):d.time
      const price=d.moveY?movePriceAxis(d.price,1,0,(v-d.y)/(bottom-top)):d.price
      navigate({...time,price})
      return
    }
    const delta=Math.round((u-d.x)/map.dx)
    const span=d.start
    if(d.kind==='left')change({lo:clamp(span.lo+delta,full.lo,span.hi-11),hi:span.hi})
    else if(d.kind==='right')change({lo:span.lo,hi:clamp(span.hi+delta,Math.min(span.lo+11,full.hi),full.hi)})
    else if(d.kind==='select'){
      const i=clamp(d.index+delta,full.lo,full.hi)
      change(fit(full,Math.min(i,d.index),Math.abs(i-d.index)+1))
    }else change(fit(full,span.lo+delta,countBars(span)))
  }
  function finish(event:PointerEvent<SVGSVGElement>){
    if(drag.current?.id!==event.pointerId)return
    drag.current=undefined
    setMoving(false)
    point(undefined)
  }
  const bind=(main:boolean)=>({
    onPointerDown:(event:PointerEvent<SVGSVGElement>)=>start(event,main),
    onPointerMove:(event:PointerEvent<SVGSVGElement>)=>move(event,main),
    onPointerUp:finish,onPointerCancel:finish,onLostPointerCapture:finish,onPointerLeave:()=>point(undefined)
  })
  // Keep the full candlestick layer stable on crosshair movement.
  const candles=useMemo(()=>rows.map((r,i)=>{
    const col=r.c>=r.o?'var(--up)':'var(--down)'
    const size=(base-bottom-22)*r.v/vol
    const body=Math.max(.85,column(i)*.68)
    return <g key={r.lo} fill={col}>
      <g clipPath={'url(#'+clip+'-price)'}>
        <line x1={x(i)} y1={y(r.h)} x2={x(i)} y2={y(r.l)} stroke={col} strokeWidth={Math.min(1.1,column(i)*.72)}/>
        <rect x={x(i)-body/2} y={Math.min(y(r.o),y(r.c))} width={body} height={Math.max(1,Math.abs(y(r.o)-y(r.c)))}/>
      </g>
      <rect x={x(i)-body/2} y={base-size} width={body} height={size} opacity={r.partial ? .32 : .61}/>
    </g>
  }),[rows,chart,clip])
  return <>
    <div className="st-quote" data-testid="ohlcv">
      <b>{period==='4h'?clock(feed,current.lo):tradeDate(current.lo)}{current.partial?' · 局部':''}</b>
      <span>开 {price(current.o)}</span><span>高 {price(current.h)}</span><span>低 {price(current.l)}</span>
      <span className={current.c>=current.o?'gain':'loss'}>收 {price(current.c)}</span>
      <span>量 {rounded(current.v)} {feed.unit}</span>
      <span className="st-pitch">{periods[period]} · {rows.length} 根{chart.log?' · 对数':''}</span>
    </div>
    <div className="st-plot" ref={box}>
      <svg ref={plot} className={'st-main-plot'+(moving?' is-panning':'')} {...bind(true)}
        onDoubleClick={event=>{
          point(undefined)
          if(event.clientX-event.currentTarget.getBoundingClientRect().left>=right)navigate({start:camera.start,size:camera.size})
          else change(full)
        }}
        width={width} height={height} role="img" aria-label={feed.source+' '+tradeDate(selected.lo)+' 至 '+tradeDate(selected.hi)+' '+periods[period]+'与成交量'}>
        <title>滚轮缩放 · 左键拖动 · 双击复位</title>
        <defs>
          <clipPath id={clip+'-price'}><rect x={left} y={top} width={right-left} height={bottom-top}/></clipPath>
          <clipPath id={clip+'-plot'}><rect x={left} y={top} width={right-left} height={base-top}/></clipPath>
        </defs>
        {show&&x0>=0&&x0<rows.length-1&&<g>
          <rect x={split} y={top} width={Math.max(0,right-split)} height={base-top} fill="var(--st-tone-3)" opacity=".042"/>
          <line x1={split} x2={split} y1={top} y2={base} stroke="var(--st-tone-3)" opacity=".7" strokeDasharray="2 4"/>
        </g>}
        {ticks.map(t=><g key={t}><line x1={left} x2={right} y1={y(t)} y2={y(t)} stroke="var(--border)"/><text x={width-1} y={y(t)+4} textAnchor="end">{chart.high-chart.low<10?price(t):rounded(t)}</text></g>)}
        {timeTicks.map(({i,u,tx})=><g key={i} className="st-date">
          <line x1={u} x2={u} y1={top} y2={base} stroke="var(--border)" strokeDasharray="2 5"/>
          <text x={tx} y={height-5} textAnchor="middle">{label(rows[i].lo)}</text>
        </g>)}
        <line x1={left} x2={right} y1={bottom+16} y2={bottom+16} stroke="var(--border)"/>
        <text x={width-1} y={bottom+31} textAnchor="end">{rounded(vol)}</text>
        <text x={width-1} y={base-2} textAnchor="end">量 {feed.unit}</text>
        <g className="st-bars" clipPath={'url(#'+clip+'-plot)'}>{candles}</g>
        {show&&positions.map(({m,u,v,pos})=><g key={m.bar} className="st-annotation" data-marker={m.name}>
          {m.line&&<line x1={u} x2={right} y1={v} y2={v} stroke={color(m)} strokeWidth="1.25" strokeDasharray={m.tone<=2?'8 3':'3 3'} opacity=".86"/>}
          {m.bar>=selected.lo&&<circle cx={u} cy={v} r={3.4} fill={color(m)}/>}
          {pos&&<>
            <line x1={u} x2={pos.tx} y1={v} y2={pos.ty} stroke={color(m)}/>
            <rect x={pos.tx-20} y={pos.ty-11} width="40" height="22" rx="5" fill="var(--bg-1)"/>
            <rect x={pos.tx-20} y={pos.ty-11} width="40" height="22" rx="5" fill={color(m)} opacity=".18"/>
            <text x={pos.tx} y={pos.ty+4} textAnchor="middle" fontWeight="650" fill="var(--text-1)">{m.name}</text>
          </>}
        </g>)}
        {target>=0&&<g clipPath={'url(#'+clip+'-plot)'} stroke="var(--text-2)" strokeDasharray="3 4">
          <line x1={x(target)} x2={x(target)} y1="6" y2={base}/>
          <g clipPath={'url(#'+clip+'-price)'}>
            <line x1={left} x2={right} y1={y(current.c)} y2={y(current.c)}/>
            <circle stroke="var(--bg-1)" strokeDasharray="none" cx={x(target)} cy={y(current.c)} r={4} fill="var(--text-1)"/>
          </g>
        </g>}
        <rect className="st-time-axis" x={left} y={base} width={right-left} height={height-base} fill="transparent">
          <title>滚轮缩放时间 · 左右拖动</title>
        </rect>
        <rect className="st-price-axis" x={right} width={width-right} height={base} fill="transparent">
          <title>滚轮缩放价格 · 上下拖动 · 双击恢复自动缩放</title>
        </rect>
      </svg>
    </div>
    <div className="st-span"><span>{tradeDate(full.lo)}</span><span>滚轮缩放 · 左键拖动 · 双击复位</span><span>{tradeDate(full.hi)}</span></div>
    <svg width={width} height={47} className="st-minimap" {...bind(false)} role="img" aria-label="全段收盘价与当前视野">
      <title>全段收盘价 · 拖动选区或两端调整视野</title>
      <rect width={width} height="47" rx="7" fill="var(--bg-2)"/>
      <polyline points={map.line} fill="none" stroke="var(--text-2)" strokeWidth="1.25"/>
      <rect x={a} y="1" width={b-a} height="45" fill="var(--accent)" opacity=".12"/>
      {show&&<line x1={map.x(signal)} x2={map.x(signal)} y1={2} y2={45} stroke="var(--st-tone-3)" strokeDasharray="4 2"/>}
      {[a,b].map(p=><g key={p}>
        <rect x={p-5} y={1} width={10} height={45} rx={3} fill="var(--accent)"/>
        <path d={'M'+(p-1.5)+' 17v13m3 0V17'} stroke="var(--bg-1)"/>
      </g>)}
    </svg>
  </>
}
