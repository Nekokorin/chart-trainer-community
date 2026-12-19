import {useEffect, useRef, useState} from 'react'
import {putLocal, readLocal} from '../lib/workspace'
import {WorkspaceIcon} from '../components/WorkspaceNav'
import ReplayChart from './ReplayChart'
import {maxBars, restoreCamera, timeAxis, visibleSpan, type Camera} from './viewport'
import {loadTopic} from './topics'
import {
  bounds, clamp, dayBars, elapsed, fit, price, rounded, stamp, trailing, visibleEvents, visibleMarks, windows,
  type Example, type Mark, type Span, type Topic, type View
} from './model'
import './structures.css'

type Bookmark = {
  id:string; before:number; after:number; offset:number|null; show:boolean
  crop:Span|null; view:View; camera?:Camera
}
const storage=(topic:Topic)=>'structures.'+topic.id+'.v1'
const presets={auto:0,'4h':14,day:90,week:730,month:0}
function restore(topic:Topic):Bookmark {
  const saved=readLocal<Partial<Bookmark>>(storage(topic),{})
  const ex=topic.examples.find(e=>e.id===saved.id)??topic.examples[0]
  const before=windows.includes(saved.before!)?saved.before!:45
  const after=windows.includes(saved.after!)?saved.after!:90
  const full=bounds(ex,before,after,topic.source.bars.length)
  const offset=saved.offset===null?null:Number.isSafeInteger(saved.offset)?clamp(saved.offset!,0,full.hi-ex.signal):0
  const now=offset===null?full.hi:ex.signal+offset
  const s=saved.crop
  const crop=s&&Number.isInteger(s.lo)&&Number.isInteger(s.hi)&&s.lo>=full.lo&&s.hi<=now&&s.lo+11<=s.hi?s:null
  const view=crop&&saved.view&&Object.keys(presets).includes(saved.view)&&maxBars(saved.view)>=crop.hi-crop.lo+1?saved.view:'auto'
  const camera=restoreCamera(saved.camera,{lo:full.lo,hi:now},view)
  return {id:ex.id,before,after,offset,crop,view,camera,show:saved.show!==false}
}
const days=(n:number)=>n===0?'全部数据':n+' 天'
const percent=(n:number,d:number)=>d?(n/d*100).toFixed(1)+'%':'—'

function Reading({topic,ex,now,marks,jump}:{topic:Topic;ex:Example;now:number;marks:Mark[];jump:(i:number)=>void}){
  const {bars,at}=topic.source
  const compare=ex.compare.filter(m=>m.known<=now)
  const base=trailing(bars,compare[0].bar)
  const brief=(i:number)=>{
    const text=stamp(at(i))
    return text.slice(0,4)===ex.id.slice(0,4)?text.slice(5,13)+'时':text.slice(0,13)+'时'
  }
  return <aside className="panel st-reading" aria-label="案例解读">
    <div className="st-note">
      <h3>读图要点</h3>
      <p>{ex.question}</p>
    </div>
    <section>
      <header><h3>结构节点</h3><small>点击看 4 小时</small></header>
      <div className="st-marks">
        {marks.map(m=><button key={m.bar} type="button" onClick={()=>jump(m.bar)} title={stamp(at(m.bar))+' · '+m.label+' · '+price(m.price)}>
          <i style={{background:'var(--st-tone-'+m.tone+')'}}/>
          <span>{m.name==='SC?'||m.name==='SC'||m.name==='AR'||m.name==='PS'?m.name:m.label}</span>
          <time>{brief(m.bar)}</time>
          <b>{price(m.price)}</b>
        </button>)}
      </div>
    </section>
    <section>
      <header><h3>量价对照</h3><small>低点前 24 小时</small></header>
      <table aria-label="量价相对首个低点的变化"><thead><tr><th>节点</th><th>量 · {topic.source.unit}</th><th>高低差 · USDT</th></tr></thead>
        <tbody>{compare.map((m,i)=>{
          const q=trailing(bars,m.bar)
          return <tr key={m.bar}>
            <th>{m.name}</th>
            <td>{rounded(q.volume)}{i>0&&<small>{percent(q.volume,base.volume)}</small>}</td>
            <td>{rounded(q.range)}{i>0&&<small>{percent(q.range,base.range)}</small>}</td>
          </tr>
        })}</tbody>
      </table>
      <small>截至低点 K 线收盘，百分比相对首行。</small>
    </section>
    <section>
      <header><h3>反弹后首次触及</h3><small>4 小时 K 线起点</small></header>
      <div className="st-results">{visibleEvents(ex,now).map(e=><div key={e.label}>
        <span>{e.label}</span>
        {e.bar===null?<small>尚未出现</small>:<button className="link" type="button" onClick={()=>jump(e.bar!)} title={'定位到 '+stamp(at(e.bar))}>{brief(e.bar)}</button>}
      </div>)}</div>
    </section>
  </aside>
}

function Study({topic,browsing}:{topic:Topic;browsing:boolean}) {
  const {examples,source:feed}=topic
  const [state,set]=useState(()=>restore(topic))
  const [running,play]=useState(false)
  const method=useRef<HTMLDialogElement>(null)
  const index=examples.findIndex(e=>e.id===state.id)
  const ex=examples[index]
  const ext=bounds(ex,state.before,state.after,feed.bars.length)
  const now=state.offset===null?ext.hi:ex.signal+state.offset
  const shown={lo:ext.lo,hi:now}
  const selected=state.crop??shown
  const camera:Camera=state.camera??timeAxis(selected)
  const visible=visibleSpan(shown,camera)
  const n=selected.hi-selected.lo+1
  const marks=visibleMarks(ex,shown)
  const start=now===ex.signal, end=now===ext.hi
  const date=(bar:number)=>stamp(feed.at(bar))
  useEffect(()=>{try{putLocal(storage(topic),state)}catch{/* Browsing is still available with storage disabled. */}},[state,topic])
  const update=(change:Partial<Bookmark>)=>{play(false);set({...state,...change})}
  function changeRange(edit:Partial<Pick<Bookmark,'id'|'before'|'after'>>) {
    const next=examples.find(e=>e.id===edit.id)??ex
    const b=bounds(next,edit.before??state.before,edit.after??state.after,feed.bars.length)
    const offset=edit.id?0:end?null:Math.min(b.hi-next.signal,now-ex.signal)
    update({...edit,offset,view:'auto',crop:null,camera:undefined})
  }
  function moveTime(t:number,automatic=false) {
    const target=clamp(t,ex.signal,ext.hi)
    if(!automatic||target===ext.hi)play(false)
    let crop=state.crop
    if(crop&&(target<crop.hi||crop.hi===now||target>now))crop=fit({lo:ext.lo,hi:target},target-n+1,n)
    set({...state,crop,camera:undefined,offset:target===ext.hi?null:target-ex.signal})
  }
  useEffect(()=>{
    if(browsing){play(false);return}
    if(!running)return
    const advance=ext.hi-ex.signal>2190?42:ext.hi-ex.signal>180?dayBars:1
    const timer=window.setTimeout(()=>moveTime(now+advance,true),500)
    return ()=>window.clearTimeout(timer)
  },[running,state,browsing])
  function togglePlay(){
    if(running){play(false);return}
    if(end)moveTime(ex.signal)
    play(true)
  }
  function crop(span:Span,view:View='auto',camera?:Camera) {
    const all=span.lo===ext.lo&&span.hi===now
    update({view,crop:all&&view==='auto'?null:span,camera})
  }
  function navigate(next:Camera) {
    // Keep a bounded crop for the existing playback, step and bookmark controls.
    crop(fit(shown,next.start,next.size),state.view,next)
  }
  function zoom(ratio:number){
    const length=Math.round(n*ratio)
    crop(fit(shown,selected.lo+(n-length)/2,length))
  }
  function frame(view:View,anchor=state.crop?(selected.lo+selected.hi)/2:ex.focus){
    if(view==='auto'){crop(shown);return}
    const length=presets[view]*dayBars
    crop(fit(shown,anchor-length*.4,length),view)
  }
  function slide(sign:number){crop(fit(shown,selected.lo+sign*Math.round(n*.6),n),state.view)}
  const board=useRef<HTMLDivElement>(null)
  function shift(i:number){
    frame('4h',i)
    if(window.innerWidth<=1130)board.current?.scrollIntoView({block:'start'})
  }
  const tag=ex.tag.replace('跟踪中','快照未完')
  return <div className="v2 st-page">
    <div className="st-toolbar">
      <div className="st-choice">
        <div><label htmlFor="st-origin">结构起点</label><small>{index+1} / {examples.length}</small></div>
        <div className="st-pick">
          <button type="button" title="上一例" aria-label="上一例" disabled={!index} onClick={()=>changeRange({id:examples[index-1].id})}>‹</button>
          <select aria-label="结构起点" id="st-origin" value={ex.id} onChange={e=>changeRange({id:e.target.value})}>
            {examples.map(e=><option value={e.id} key={e.id}>{e.id}</option>)}
          </select>
          <button type="button" title="下一例" aria-label="下一例" disabled={index===examples.length-1} onClick={()=>changeRange({id:examples[index+1].id})}>›</button>
        </div>
      </div>
      {(['before','after'] as const).map(key=><label key={key}>{key==='before'?'起点之前':'反弹之后'}
        <select aria-label={key==='before'?'起点之前':'反弹之后'} value={state[key]} onChange={e=>changeRange({[key]:Number(e.target.value)})}>
          {windows.map(w=><option value={w} key={w}>{days(w)}</option>)}
        </select>
      </label>)}
      <button type="button" className="st-help" onClick={()=>{play(false);method.current?.showModal()}}>判定口径</button>
    </div>
    <div className={'st-grid'+(state.show?'':' st-clean')}>
      <div className="panel st-board" ref={board}>
        <header>
          <div>
            <h2>{feed.source} <span>· {state.show?tag:'历史回放'}</span></h2>
            <small>{date(visible.lo).slice(0,10)} — {date(visible.hi).slice(0,10)}　UTC+8</small>
          </div>
          <label className="st-switch"><input type="checkbox" checked={state.show} onChange={e=>update({show:e.target.checked})}/>结构标记</label>
        </header>
        <div className="st-zoom">
          <div className="st-segments" role="group" aria-label="主图周期">
            {([['auto','全段'],['4h','4 小时'],['day','日线'],['week','周线']] as const).map(([key,label])=>
              <button type="button" key={key} onClick={()=>frame(key)} aria-pressed={state.view===key&&(key!=='auto'||(visible.lo===shown.lo&&visible.hi===shown.hi))}>{label}</button>)}
          </div>
          <div className="st-segments" role="group" aria-label="图表视野">
            <button type="button" title="向前平移" aria-label="向前平移" disabled={selected.lo===shown.lo} onClick={()=>slide(-1)}>←</button>
            <button type="button" title="向后平移" aria-label="向后平移" disabled={selected.hi===now} onClick={()=>slide(1)}>→</button>
            <button type="button" title="拉长时间" aria-label="拉长时间" disabled={selected.lo===shown.lo&&selected.hi===now} onClick={()=>zoom(1.8)}>−</button>
            <button type="button" title="放大局部" aria-label="放大局部" disabled={n<=12} onClick={()=>zoom(.55)}>＋</button>
          </div>
        </div>
        <ReplayChart key={ex.id} feed={feed} signal={ex.signal} window={shown} selected={visible} camera={camera} navigate={navigate} view={state.view} marks={marks} show={state.show} change={crop}/>
        <div className="st-player">
          <div className="st-clock"><strong>{start?topic.signalName+'收线':topic.signalName+'后 '+elapsed(now-ex.signal)}</strong>
            <span>截至 {date(now+1)}</span></div>
          <input type="range" min={0} max={ext.hi-ex.signal} value={now-ex.signal} step={1} aria-label="回放进度" aria-valuetext={date(now+1)} onChange={e=>moveTime(ex.signal+e.target.valueAsNumber)}/>
          <div className="st-actions">
            <button type="button" disabled={start} onClick={()=>moveTime(ex.signal)}>回到回测</button>
            <button type="button" disabled={start} onClick={()=>moveTime(now-1)}>−4h</button>
            <button type="button" className="solid" disabled={ext.hi===ex.signal} onClick={togglePlay}>{running?'暂停':'播放'}</button>
            <button type="button" disabled={end} onClick={()=>moveTime(now+1)}>＋4h</button>
            <button type="button" disabled={end} onClick={()=>moveTime(now+6)}>＋1天</button>
            <button type="button" disabled={end} onClick={()=>moveTime(ext.hi)}>到末尾</button>
          </div>
        </div>
      </div>
      {state.show&&<Reading key={ex.id} topic={topic} ex={ex} now={now} marks={marks} jump={shift}/>}
    </div>
    <footer className="st-footer"><span>{topic.signalName}收线 {date(ex.signal+1)}</span><span>本地历史快照 · 截至 {date(feed.bars.length)}（UTC+8）</span></footer>
    <dialog className="st-method" ref={method} aria-label="判定口径">
      <header><h2>{topic.title}</h2><button type="button" className="bare" aria-label="关闭口径" onClick={()=>method.current?.close()}><WorkspaceIcon name="close"/></button></header>
      {topic.method.map(q=><section key={q.title}><h3>{q.title}</h3><p>{q.text}</p></section>)}
    </dialog>
  </div>
}
export default function StructureLibrary() {
  const choices = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'DOGEUSDT']
  const [symbol, select] = useState(() => readLocal('structures.topic', 'BTCUSDT'))
  const [topic,setTopic]=useState<Topic>()
  const [error,warn]=useState('')
  useEffect(()=>{
    let live=true
    setTopic(undefined)
    warn('')
    loadTopic(symbol).then(data=>{if(live)setTopic(data)}).catch(e=>{if(live)warn(String(e))})
    return ()=>{live=false}
  },[symbol])
  return <>
    <nav className="study-switch" aria-label="结构专题">
      {choices.map(s=><button key={s} aria-pressed={s===symbol} onClick={()=>{select(s);putLocal('structures.topic',s)}}>{s.replace('USDT','')}</button>)}
      <small>{topic&&topic.title+' · '+topic.examples.length+' 例'}</small>
    </nav>
    {topic?<Study key={topic.id} topic={topic} browsing={false}/>:<p role="status">{error||'正在校验本地行情…'}</p>}
  </>
}
