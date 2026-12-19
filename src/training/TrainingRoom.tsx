import { useEffect, useMemo, useRef, useState } from 'react'
import PriceCanvas,{type ChartLevel,type MarkTool} from '../components/PriceCanvas'
import { WorkspaceIcon as Icon } from '../components/WorkspaceNav'
import { names,periods,stepKeys,type Period,type Step,type Tape,type Snapshot } from './market'
import DecisionPanel,{showNum,sideName,signed} from './DecisionPanel'
import { changePeriod,finish,indexOf,modeName,step,type Session } from './session'
import { displayTime } from '../lib/workspace'

interface Props {
  s:Session; tape:Tape; update:(s:Session)=>void; pause:()=>void; save:()=>void; busy:boolean; error:string
}
function Status({snapshot}:{snapshot:Snapshot}){
  return snapshot.partial?<span className="partial" title="只累计已揭示的 15 分钟 K 线">未收盘 · {Math.floor(snapshot.elapsed/snapshot.total*100)}%</span>:<span className="closed">已收盘</span>
}
function smallPeriod(p:Period){return p==='1w'?'周线':p==='1d'?'日线':p.toUpperCase()}
export function Ledger({s,real=false}:{s:Session;real?:boolean}){
  const [tab,show]=useState<'成交明细'|'操作记录'|'周期记录'>('成交明细')
  return <section className="ledger">
    <div className="row chip-row">{(['成交明细','操作记录','周期记录'] as const).map(t=><button key={t} onClick={()=>show(t)} aria-pressed={tab===t}>{t}</button>)}</div>
    {tab==='成交明细'?s.book.fills.length?<table><thead><tr><th>第几根</th><th>成交</th><th>归一价</th><th>名义金额</th><th>费用</th><th>毛盈亏</th></tr></thead>
      <tbody>{[...s.book.fills].reverse().map((f,i)=><tr key={i}><td>{f.i}</td><td>{f.tag} · {f.type}</td><td>{showNum(f.price,4)}</td><td>{showNum(f.n)}</td><td>{showNum(f.fee,4)}</td><td>{signed(f.pnl)}</td></tr>)}</tbody></table>:<p className="sub">本局暂无成交。</p>
      :tab==='操作记录'?<>{!s.book.log.length&&<p className="sub">尚未操作。</p>}{[...s.book.log].reverse().map((e,i)=><p key={i}>第 {e.i} 根　{e.action}　{e.detail}</p>)}</>:
        [...s.changes].reverse().map((e,i)=><p key={i}>第 {e.i} 根　查看{names[e.period]}</p>)}
    <small>第 0 根为开局，之后每根按 15 分钟计。{real?'导出的价格为真实合约价格。':'价格以开局为 100。'}</small>
  </section>
}
export function currentLevels(s:Session){
  const levels:ChartLevel[]=[...s.marks]
  const p=s.book.position, order=s.book.pending
  if(p)levels.push({price:p.avg,label:'持仓均价 '+showNum(p.avg,3),tone:'accent'})
  if(order?.limit)levels.push({price:order.limit,label:'限价委托 '+order.limit,tone:'muted'})
  const stop=p?.stop??order?.stop, target=p?.target??order?.target
  if(stop)levels.push({price:stop,label:'止损 '+stop,tone:'down'})
  if(target)levels.push({price:target,label:'止盈 '+target,tone:'up'})
  return levels
}

export default function TrainingRoom({s,tape,update,pause,save,busy,error}:Props) {
  const [playing,play]=useState(false)
  const [tool,draw]=useState<MarkTool>()
  const [full,expand]=useState(false)
  const [log,openLog]=useState(false)
  const [confirm,ask]=useState<'finish'|'peek'>()
  const [settings,config]=useState(false)
  const stop=()=>play(false)
  const current=useRef(s)
  current.current=s
  const latestUpdate=useRef(update)
  latestUpdate.current=update
  const ended=s.stage==='review'
  const canStep=s.stage==='execute'&&s.cursor<tape.limit&&!error
  const pos=s.book.position
  const price=tape.bar(s.cursor-1).close
  const i=indexOf(s)
  const main=useMemo(()=>tape.candles(s.period,s.cursor),[s.period,s.cursor,tape])
  const aux=useMemo(()=>[...periods.slice(0,3)].filter(x=>x!==s.period).slice(0,2).map(period=>({period,snap:tape.candles(period,s.cursor,145)})),[s.cursor,tape,s.period])
  const marks=useMemo(()=>currentLevels(s),[s.marks,pos,s.book.pending])
  const fills=useMemo(()=>s.book.fills.map(f=>({time:tape.clock(s.spec.start+f.i-1),price:f.price,buy:f.side===1})),[s.book.fills,s.spec.start,tape])
  const last=s.book.log.at(-1)
  const shown=last&&i-last.i<=12?last:undefined
  const advance=()=>{
    const active=current.current
    if(active.stage!=='execute'||active.cursor>=tape.limit){stop();return}
    const next=step(active,tape)
    if(next.cursor===tape.limit||next.book.log.length>active.book.log.length)stop()
    current.current=next
    latestUpdate.current(next)
  }
  const advanceRef=useRef(advance)
  advanceRef.current=advance
  useEffect(()=>{
    if(!playing||!canStep)return
    const timer=setInterval(()=>advanceRef.current(),1000/s.speed)
    const blur=()=>play(false)
    document.addEventListener('visibilitychange',blur)
    window.addEventListener('blur',blur)
    return ()=>{clearInterval(timer);document.removeEventListener('visibilitychange',blur);window.removeEventListener('blur',blur)}
  },[playing,s.speed,canStep])
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){ask(undefined);config(false);expand(false);openLog(false);draw(undefined);stop();return}
      if(e.repeat||!canStep||log||settings||confirm||(e.target as HTMLElement)?.closest('input,textarea,select,button,[contenteditable]'))return
      if(e.code==='Space'){e.preventDefault();stop();advanceRef.current()}
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[canStep,log,settings,confirm])
  const end=(peek=false)=>{
    stop()
    if(peek||s.book.position||s.book.pending)ask(peek?'peek':'finish')
    else update(finish(s,tape))
  }
  const change=(p:Period)=>{stop();draw(undefined);update(changePeriod(s,p))}
  const buttonTool=(k:MarkTool,text:string)=><button aria-pressed={tool===k} title={k==='price'?'单击标记水平价位':'依次点两个位置'} onClick={()=>{stop();draw(tool===k?undefined:k)}}>{text}</button>
  function add(m:ChartLevel){
    update({...s,marks:[...s.marks,m],book:{...s.book,log:[...s.book.log,{i,action:'标记',detail:m.label+' · '+showNum(m.price,4)}]}})
    draw(undefined)
  }
  return <div className={'v2 training-room'+(full?' main-only':'')}>
    <div className="room-bar">
      <div className="row"><button className="bare" aria-label="保存并返回训练" onClick={pause}>←</button>
        <h2>{modeName[s.mode]}</h2><span className="guard">仅模拟</span>
        <b>第 {s.round} / {s.batchSize} 局</b><progress aria-label="本场局数" value={s.round-1+(ended?1:0)} max={s.batchSize}/>
      </div>
      <div className="row">
        <small>{error?'存档异常':'已自动保存'}</small>
        <button className="link" onClick={()=>{stop();config(true)}}>模拟规则</button>
        <button className="outline" onClick={()=>{stop();pause()}}>暂停并退出</button>
      </div>
    </div>
    {error&&<p role="alert">{error}</p>}
    <div className="room-grid">
      <section className="panel charts">
        <div className="plots">
          <div className="main-plot">
            <div className="row chart-periods chip-row">
              <strong>{ended?s.spec.symbol:'隐藏标的'}</strong>
              {periods.map(p=><button key={p} aria-label={'主图'+names[p]} onClick={()=>change(p)} aria-pressed={s.period===p}>{smallPeriod(p)}</button>)}
              <Status snapshot={main}/>
              <button className="bare main-expand" aria-label={full?'还原主图':'最大化主图'} onClick={()=>expand(!full)}><Icon name={full?'close':'enlarge'}/></button>
            </div>
            <div className="plot-controls row">
              <strong className={price>=100?'gain':'loss'}>{showNum(price,4)}</strong>
              <small>{ended?'开局价 '+showNum(tape.base,4):'开局 = 100'}</small>
              <div className="row chip-row">
                {buttonTool('price','水平线')}{buttonTool('range','区间')}{buttonTool('line','趋势线')}
                <button disabled={!s.marks.length} onClick={()=>{draw(undefined);update({...s,marks:s.marks.slice(0,-1),book:{...s.book,log:[...s.book.log,{i,action:'撤销标记',detail:s.marks.at(-1)?.label??''}]}})}} aria-label="撤销画线">↶</button>
              </div>
            </div>
            <div className="canvas-box">
              <PriceCanvas key={s.id} label={'训练主图 '+names[s.period]} period={s.period} bars={main.bars} precision={3} blind={!ended} levels={marks} fills={fills} tool={tool} onAdd={add} initialBars={s.period==='1w'?68:86}/>
              {tool&&<span className="draw-hint">{tool==='price'?'单击标记关键位':'依次单击两个位置'} · Esc 取消</span>}
            </div>
          </div>
          {s.aux&&!full&&<div className="aux-plots">{aux.map(({period:p,snap})=>
            <button key={p} className="aux-plot" aria-label={'切到'+names[p]+'主图'} onClick={()=>change(p)}>
              <div className="spread"><b>{names[p]}</b><Status snapshot={snap}/></div>
              <div className="canvas-box"><PriceCanvas label={names[p]+'辅助图'} period={p} bars={snap.bars} compact precision={3} blind={!ended} levels={marks} fills={fills}/></div>
              <small>高 {showNum(snap.bars.at(-1)!.high,2)} · 低 {showNum(snap.bars.at(-1)!.low,2)}</small>
            </button>)}</div>}
        </div>
        <div className="chart-summary">
          <div className="row"><strong>{pos?sideName(pos.side)+'仓 '+showNum(pos.qty*price)+' U':s.book.pending?'委托待成交':'当前空仓'}</strong>
            <small>{ended?displayTime(tape.clock(s.cursor),true)+' (UTC+8)': '已推进 '+Math.floor(i/4)+'h '+i%4*15+'m'}</small>
          </div>
          <div className="row">
            <button className="link" onClick={()=>{stop();openLog(true)}}>成交与操作 · {s.book.fills.length}</button>
            {!full&&<button className="link" onClick={()=>update({...s,aux:!s.aux})}>{s.aux?'收起辅图':'展开辅图'}</button>}
          </div>
        </div>
        {ended?<div className="room-playback"><strong>已揭晓 · {s.spec.symbol}</strong><small>币安 U 本位永续 · 收盘价 {showNum(price*tape.base/100,6)} · 图上仍为归一价格</small></div>:
          <div className="room-playback">
            <button className="solid" onClick={()=>play(!playing)} disabled={!canStep}>{playing?'Ⅱ 暂停':'▶ 播放'}</button>
            <button className="outline" disabled={!canStep} onClick={()=>{stop();advance()}}>前进 {s.step.toUpperCase()} →</button>
            <select aria-label="每步时长" value={s.step} onChange={e=>{stop();update({...s,step:e.target.value as Step})}}>
              {stepKeys.map(k=><option key={k} value={k}>每步 {k==='1d'?'1 天':names[k]}</option>)}
            </select>
            <select value={s.speed} aria-label="播放速度" onChange={e=>update({...s,speed:+e.target.value})}>{[.5,1,2,4,8].map(n=><option key={n} value={n}>{n}×</option>)}</select>
            <small>{canStep?'空格前进':s.stage!=='execute'?'锁定计划后推进':'本段已结束'}</small>
          </div>}
        {shown&&!ended&&<div className="recent-fill" role="status">第 {shown.i} 根 · {shown.action}　{shown.detail}</div>}
      </section>
      <div className="decision-holder" hidden={full} style={{display:'contents'}}><DecisionPanel s={s} price={price} update={update} stop={stop} end={end} save={save} busy={busy}/></div>
    </div>
    {(log||settings||confirm)&&<div className="v2-shade"><section role="dialog" className="panel dialog" aria-label="训练详情">
      <header><h2>{log?'本局记录':settings?'模拟规则':confirm==='peek'?'提前揭晓？':'结束本局？'}</h2>
        <button className="bare" aria-label="关闭对话框" onClick={()=>{openLog(false);ask(undefined);config(false)}}><Icon name="close"/></button></header>
      {log?<Ledger s={s}/>:settings?<Rules s={s}/>:<>
        <p>{pos?'将按当前模拟价格平掉剩余仓位并计入费用。':''}{s.book.pending?'未成交委托将自动撤销。':''}{confirm==='peek'?'提前揭晓会结束本局并单独标记，计入完成局数。':'结算后可进行自评。'}</p>
        <div className="row"><button onClick={()=>ask(undefined)}>继续观察</button><button className="solid" onClick={()=>{update(finish(s,tape,confirm==='peek'));ask(undefined)}}>确认结束</button></div>
      </>}
    </section></div>}
  </div>
}
function Rules({s}:{s:Session}){
  const c=s.book.costs
  return <>
    <p>每局使用币安 U 本位永续历史 15 分钟 K 线，按 UTC 聚合。开局归一价为 100，成交量相对开局前一天的平均量显示。切换主图不推进行情。</p>
    <p>每步逐根撮合。每笔费用为名义金额 × {c.feeBps} bp，市价及触发单按不利方向计 {c.slipBps} bp 滑点，1 bp 等于 0.01%。仅允许单向仓位及一笔挂单。</p>
    <p>同一根同时触及止损和止盈时，先按不利结果处理。限价新成交的同根止盈需收盘确认。自动播放遇到委托变化或成交时暂停。</p>
    <p>维持保证金率按 {c.maintenanceBps/100}% 估算，按成交价模拟触发并预留平仓费用。逐仓以仓位保证金、全仓以本局余额承担风险。未计资金费、阶梯费率、盘口深度和标记价差，无法复现交易所精确强平。</p>
    <p>每局独立结算，回撤按成交及每根 15 分钟收盘时的模拟净值估算。训练中隔离实盘、研究笔记与 AI，揭晓结算后才能复盘。</p>
  </>
}
