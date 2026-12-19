import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Kline } from '../lib/binance'
import { guessPricePrecision } from '../lib/binance'
import { TF_MS, type TimeframeKey } from '../lib/timeframes'

export interface ChartLevel { price: number; label: string; tone?: 'up' | 'down' | 'accent' | 'muted'; endPrice?: number; start?: number; end?: number }
export type MarkTool = 'price' | 'line' | 'range'
export type ChartFill = { time: number; price: number; buy: boolean }

interface Props {
  bars: Kline[]; period: TimeframeKey; label: string; levels?: ChartLevel[]
  blind?: boolean; compact?: boolean; precision?: number; fills?: ChartFill[]
  tool?: MarkTool; onAdd?: (mark: ChartLevel) => void; initialBars?: number; anchor?: number
}

const fmt = (v:number, places:number) => v.toLocaleString('en-US',{minimumFractionDigits:places,maximumFractionDigits:places})
function stamp(ts: number, period: TimeframeKey) {
  const t = new Date(ts)
  const mm = String(t.getUTCMonth()+1).padStart(2,'0'), dd = String(t.getUTCDate()).padStart(2,'0')
  const hh = String(t.getUTCHours()).padStart(2,'0'), min = String(t.getUTCMinutes()).padStart(2,'0')
  return period === '1w' ? t.getUTCFullYear()+'/'+mm : TF_MS[period] < 86400000 ? mm+'/'+dd+' '+hh+':'+min : mm+'/'+dd
}
function tick(value: number) {
  const exp = 10 ** Math.floor(Math.log10(value))
  const step = [1,2,2.5,5,10].find(n=>n*exp >= value) ?? 10
  return step*exp
}

export default function PriceCanvas({bars,period,label,levels=[],blind=false,compact=false,precision,tool,onAdd,fills=[],initialBars,anchor}:Props) {
  const ref=useRef<HTMLCanvasElement>(null)
  const [version,resize] = useState(0)
  const [size,setSize] = useState(initialBars ?? (compact ? 42 : 94))
  const [skip,pan]=useState(0)
  const [mouse,setMouse]=useState<{x:number;y:number}>()
  const [first,start]=useState<{price:number;ts:number}>()
  const mouseDown=useRef<{x:number;skip:number}>()
  const convert=useRef({step:1,price:(_y:number):number=>0,time:(_x:number):number=>0,height:0,right:0})
  useLayoutEffect(()=>{
    const el=ref.current!
    const update=()=>resize(v=>v+1)
    const observer=new ResizeObserver(update)
    observer.observe(el)
    window.addEventListener('ct-theme',update)
    return ()=>{observer.disconnect();window.removeEventListener('ct-theme',update)}
  },[])
  useEffect(()=>{pan(0);start(undefined);setMouse(undefined);setSize(initialBars ?? (compact?42:94))},[period,compact,initialBars,anchor])
  useEffect(()=>{start(undefined)},[tool])
  useEffect(()=>{
    const el=ref.current!
    const wheel=(e:WheelEvent)=>{
      if (Math.abs(e.deltaY)<1) return
      e.preventDefault()
      setSize(old=>Math.max(14,Math.min(Math.max(22,Math.min(550,bars.length)),Math.round(old*(e.deltaY<0?.87:1.15)))))
    }
    el.addEventListener('wheel',wheel,{passive:false})
    return ()=>el.removeEventListener('wheel',wheel)
  },[bars.length])
  useLayoutEffect(()=>{
    const el=ref.current,ctx=el?.getContext('2d')
    if (!el||!ctx) return
    const w=el.clientWidth,h=el.clientHeight,dpr=window.devicePixelRatio || 1
    if (!w||!h) return
    if(el.width!==Math.round(w*dpr)) el.width=Math.round(w*dpr)
    if(el.height!==Math.round(h*dpr)) el.height=Math.round(h*dpr)
    ctx.setTransform(dpr,0,0,dpr,0,0)
    ctx.clearRect(0,0,w,h)
    if(!bars.length)return
    const style=getComputedStyle(el)
    const color=(k:string)=>style.getPropertyValue('--'+k).trim()
    const palette={up:color('up'),down:color('down'),accent:color('accent'),muted:color('text-3')}
    const font=compact?10:12
    ctx.font=font+'px "Inter Variable", "Microsoft YaHei",sans-serif'
    ctx.textBaseline='middle'
    const end=Math.max(Math.min(12,bars.length),bars.length-Math.min(skip,Math.max(0,bars.length-12)))
    const cut=bars.slice(Math.max(0,end-size),end)
    const last=cut[cut.length-1]
    const digits=precision ?? guessPricePrecision(last.close)
    const axis=compact?0:Math.min(112,Math.max(56,ctx.measureText(fmt(last.close,digits)).width+19))
    const right=w-axis-3, left=compact?4:10, top=compact?7:25, bottom=h-(compact?3:26)
    const bottomPrice=bottom-(bottom-top)*(compact?.18:.20)-6
    const step=(right-left)/(cut.length+(compact?.8:2))
    const x=(i:number)=>left+step*(i+.5)
    let hi=Math.max(...cut.map(k=>k.high)),lo=Math.min(...cut.map(k=>k.low))
    const pad=(hi-lo || hi*.001 || 1)*.085
    hi+=pad; lo-=pad
    const y=(v:number)=>top+(hi-v)/(hi-lo)*(bottomPrice-top)
    const price=(v:number)=>hi-(v-top)*(hi-lo)/Math.max(1,bottomPrice-top)
    const idx=(xx:number)=>Math.max(0,Math.min(cut.length-1,Math.floor((xx-left)/step)))
    const px=(ts:number)=>{
      const i=cut.findIndex(b=>b.timestamp>ts)
      return i===-1 ? x(cut.length-1)+(ts-last.timestamp)/TF_MS[period]*step :
        i===0 ? x(0)+(ts-cut[0].timestamp)/TF_MS[period]*step :
        x(i-1)+(ts-cut[i-1].timestamp)/(cut[i].timestamp-cut[i-1].timestamp)*step
    }
    convert.current={price,step,time:(xx)=>cut[idx(xx)].timestamp,height:bottomPrice,right}
    const line=(x1:number,y1:number,x2:number,y2:number,c:string,dash:number[]=[],width=1)=>{
      ctx.strokeStyle=c;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([])
    }
    const rect=(x:number,y:number,width:number,height:number,c:string,alpha=1)=>{
      ctx.fillStyle=c;ctx.globalAlpha=alpha;ctx.fillRect(x,y,width,height);ctx.globalAlpha=1
    }
    const text=(msg:string,x:number,y:number,c:string,align:CanvasTextAlign='left')=>{
      ctx.textAlign=align;ctx.fillStyle=c;ctx.fillText(msg,x,y)
    }
    const unit=tick((hi-lo)/Math.max(2,Math.floor((bottomPrice-top)/(compact?50:54))))
    if (unit>0) for (let t=Math.ceil(lo/unit)*unit,n=0; t<=hi && n++<30;t+=unit){
      line(left,y(t),right,y(t),color('chart-grid')||color('border'),[3,4])
      if(!compact && (end!==bars.length || Math.abs(y(t)-y(last.close))>18) && (!mouse||Math.abs(y(t)-mouse.y)>18))text(fmt(t,digits),right+9,y(t),palette.muted)
    }
    const gap=Math.max(1,Math.ceil((compact?55:blind?74:108)/step))
    for(let i=cut.length-1;i>=0;i-=gap){
      if(x(i)>right-24||x(i)<left+24)continue
      line(x(i),top,x(i),bottom,color('chart-grid')||color('border'),[3,4])
      if(!compact){
        const distance=bars.length-end+cut.length-i-1
        text(blind ? (distance?'−'+distance+' 根':'当前') : stamp(cut[i].timestamp,period),x(i),bottom+15,palette.muted,'center')
      }
    }
    const maxVol=Math.max(1,...cut.map(k=>k.volume))
    const bw=Math.max(.7,Math.min(step*.72,30))
    for(let i=0;i<cut.length;i++){
      const k=cut[i],c=k.close>=k.open?palette.up:palette.down
      const cy=y(k.close),oy=y(k.open)
      line(x(i),y(k.high),x(i),y(k.low),c,[],Math.min(1.4,bw))
      rect(x(i)-bw/2,Math.min(oy,cy),bw,Math.max(1,Math.abs(oy-cy)),c)
      const vol=(bottom-bottomPrice-12)*k.volume/maxVol
      rect(x(i)-bw/2,bottom-vol,bw,vol,c,.47)
    }
    ctx.save()
    ctx.beginPath();ctx.rect(left,top,right-left,bottomPrice-top);ctx.clip()
    for(const m of levels){
      const c=palette[m.tone||'accent']
      const ay=y(m.price), by=y(m.endPrice??m.price)
      if(m.start!=null && m.end!=null){
        line(px(m.start),ay,px(m.end),by,c,[],1.7)
      }else{
        if(m.endPrice!=null){rect(left,Math.min(ay,by),right-left,Math.abs(ay-by),c,.13);line(left,by,right,by,c,[6,3])}
        line(left,ay,right,ay,c,[6,3],1.1)
        if(!compact){rect(left,ay-18,ctx.measureText(m.label).width+14,17,color('bg-1'),.91);text(m.label,left+6,ay-9,c)}
      }
    }
    if(first&&mouse)line(px(first.ts),y(first.price),mouse.x,mouse.y,palette.accent,[5,3])
    for(const f of fills){
      if(f.time<cut[0].timestamp||f.time>=last.timestamp+TF_MS[period])continue
      const cx=px(f.time),cy=y(f.price),sign=f.buy?1:-1
      ctx.beginPath();ctx.moveTo(cx,cy);ctx.lineTo(cx-5,cy+sign*10);ctx.lineTo(cx+5,cy+sign*10);ctx.closePath()
      ctx.fillStyle=palette[f.buy?'up':'down'];ctx.fill();ctx.strokeStyle=color('bg-1');ctx.stroke()
    }
    ctx.restore()
    const c=last.close>=last.open?palette.up:palette.down
    if(end===bars.length){
      line(left,y(last.close),right,y(last.close),c,[4,3])
      if(!compact){rect(right,y(last.close)-10,axis+1,20,c);text(fmt(last.close,digits),right+axis/2,y(last.close),'#fff','center')}
    } else if (!compact) text('历史区间 · 双击回到最新',right-8,top+12,palette.accent,'right')
    if(!compact){
      const k=mouse?cut[idx(mouse.x)]:last
      const tag=blind?'':'UTC  '+stamp(k.timestamp,period)+'    '
      const v=[k.open,k.high,k.low,k.close].map(n=>fmt(n,digits))
      const msg=tag+'开 '+v[0]+'    高 '+v[1]+'    低 '+v[2]+'    收 '+v[3]
      text(ctx.measureText(msg).width<w-12?msg:'高 '+v[1]+'    低 '+v[2]+'    收 '+v[3],left,11,palette.muted)
      const vm='量 '+Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1}).format(k.volume)
      text(vm,left,bottomPrice+9,palette.muted)
    }
    if(mouse&&mouse.x<=right && mouse.y>=top&&mouse.y<=bottom){
      const cx=x(idx(mouse.x))
      line(cx,top,cx,bottom,palette.muted,[4,3])
      if(mouse.y<bottomPrice){
        line(left,mouse.y,right,mouse.y,palette.muted,[4,3])
        if(!compact){rect(right,mouse.y-10,axis+1,20,color('text-1'));text(fmt(price(mouse.y),digits),right+axis/2,mouse.y,color('bg-1'),'center')}
      }
    }
  },[bars,period,blind,levels,precision,compact,mouse,skip,size,version,first,fills])
  return <canvas ref={ref} aria-label={label} className="ct-canvas" role="img"
    title={tool ? (first?'点击第二个位置':'点击图表标记价位') : '滚轮缩放 · 拖动看历史 · 双击复位'}
    style={{cursor:tool?'crosshair':compact?'pointer':'crosshair'}}
    onDoubleClick={()=>{pan(0);setSize(initialBars??(compact?42:94))}}
    onPointerLeave={()=>setMouse(undefined)}
    onPointerMove={e=>{
      const {offsetX:x,offsetY:y}=e.nativeEvent
      if(mouseDown.current&&!tool&&!compact){
        const n=mouseDown.current
        pan(Math.max(0,Math.min(Math.max(0,bars.length-12),n.skip+Math.round((x-n.x)/convert.current.step))))
      }
      setMouse({x,y})
    }}
    onPointerDown={e=>{
      if(e.button!==0||!bars.length||compact)return
      const {offsetX:x,offsetY:y}=e.nativeEvent
      if(!tool){mouseDown.current={x,skip};e.currentTarget.setPointerCapture(e.pointerId);return}
      const c=convert.current
      if(y>c.height||y<20||x>c.right)return
      const price=+c.price(y).toFixed(precision??guessPricePrecision(bars[bars.length-1].close))
      const ts=c.time(x)
      if(tool==='price') onAdd?.({price,label:'关键位 '+price})
      else if(!first) start({price,ts})
      else {
        onAdd?.(tool==='range'?{label:'区间',price:first.price,endPrice:price}:{label:'趋势线',price:first.price,endPrice:price,start:first.ts,end:ts})
        start(undefined)
      }
    }}
    onLostPointerCapture={()=>{mouseDown.current=undefined}}
    onPointerUp={()=>{mouseDown.current=undefined}}
  />
}
