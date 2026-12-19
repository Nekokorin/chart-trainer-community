import { useEffect, useRef, useState, type ReactNode } from 'react'
import { WorkspaceIcon as Icon } from '../components/WorkspaceNav'
import { dailySummary } from '../lib/workspace'
import { loadTape, profile, type Tape } from './market'
import { begin, complete, focusList, indexOf, modeName, uniqueCompletion, type Config, type Mode, type RecordV2, type Session } from './session'
import { checkpoint, currentSession, downloadHistory, getConfig, history, recordRound, rememberProgress, saveConfig } from './storage'
import { nextSpec, type DrillIntent } from './drills'
import TrainingRoom from './TrainingRoom'
import { Result, TrainingRecords, Summary } from './TrainingRecords'
import './training.css'

type Route='lobby'|'room'|'records'|'result'|'detail'
const message=(e:unknown)=>e instanceof Error?e.message:String(e)
export default function TrainingCenter({legacy,resume,onAi,onRoom,intent,onReview}:{intent?:DrillIntent;onReview:(id?:string)=>void;legacy:ReactNode;resume:boolean;onAi:()=>void;onRoom:(active:boolean)=>void}){
  const [route,go]=useState<Route>('lobby')
  const [session,set]=useState<Session|null>(null)
  const [cfg,configure]=useState(getConfig)
  const [edit,settings]=useState<Config>()
  const [tape,attach]=useState<Tape>()
  const [rows,list]=useState<RecordV2[]>([])
  const [selected,view]=useState<RecordV2>()
  const [error,warn]=useState('')
  const [busy,wait]=useState(true)
  const [locked,block]=useState(false)
  const [cancelAsk,ask]=useState(false)
  const mounted=useRef(false)
  const [queued,queue]=useState(intent)
  const attempted=useRef(false)
  useEffect(()=>{
    let alive=true
    mounted.current=true
    history().then(async r=>{
      if(!alive)return
      list(r)
      const saved=currentSession()
      set(saved)
      if(saved&&resume){
        const currentTape=await loadTape(saved.spec)
        if(!alive)return
        attach(currentTape);go('room')
      }
    }).catch(e=>{if(alive){warn(message(e));block(true)}}).finally(()=>{if(alive)wait(false)})
    return ()=>{alive=false;mounted.current=false}
  },[])
  useEffect(()=>{onRoom(route==='room');return ()=>onRoom(false)},[route,onRoom])
  const update=(next:Session)=>{
    try {checkpoint(next);set(next);warn('')}
    catch{warn('未能保存。请保留当前窗口，检查本机存储空间后再试。')}
  }
  const launch=async (mode:Mode,previous?:RecordV2,replay?:RecordV2,request?:DrillIntent)=>{
    if(busy||locked)return
    wait(true);warn('')
    try{
      const last=rows[0]
      // Resume a partially completed batch even if the app was closed between rounds.
      const focus=request?.focus??replay?.focus??previous?.focus??cfg.focus
      const batch=previous??rows.find(r=>r.mode===mode&&r.focus===focus&&!r.reattemptOf)
      const next=session??begin(mode,{...cfg,focus},request?.sample??replay?.spec??await nextSpec(focus,last?.spec),
        replay||request?undefined:batch,replay?.id??(request?.repeat?request.origin:undefined))
      if(request?.reason)next.exerciseSource=request.reason
      const feed=await loadTape(next.spec)
      if(!mounted.current)return
      if(next.cursor>feed.limit||next.cursor<next.spec.start)throw Error('进度与行情不匹配。')
      checkpoint(next)
      if(request)queue(undefined)
      attach(feed);set(next);go('room')
    }catch(e){warn(message(e));go('lobby')}
    finally{if(mounted.current)wait(false)}
  }
  useEffect(()=>{
    if(busy||locked||!queued||attempted.current||route!=='lobby')return
    attempted.current=true
    if(!session)void launch(queued.mode,undefined,undefined,queued)
  },[busy,locked,queued,route,session])
  const save=async()=>{
    if(!session||!tape||busy)return
    wait(true)
    try{
      const r=uniqueCompletion(complete(session,tape),rows)
      await recordRound(r)
      if(!mounted.current)return
      const next=[r,...rows.filter(item=>item.id!==r.id)]
      if(r.spec.fingerprint.startsWith('replay:')){
        const key=JSON.stringify([r.ended,r.spec.symbol,'15m',Math.floor(r.t0/60000),Math.floor(r.t1/60000)])
        try{localStorage.setItem('ct.v2.prepared:'+key,JSON.stringify(r.spec))}catch{/* The complete record also has this reference. */}
      }
      rememberProgress(next);checkpoint(null)
      list(next);set(null);attach(undefined);view(r);warn('');go('result')
    }catch(e){warn(message(e))}
    finally{if(mounted.current)wait(false)}
  }
  const commitSettings=()=>{
    if(!edit)return
    try{saveConfig(edit);configure(edit);settings(undefined);warn('')}catch(e){warn(message(e))}
  }
  const home=()=>{go('lobby');warn('')}
  const daily=dailySummary()
  if(route==='room'&&session&&tape)return <TrainingRoom key={session.id} s={session} tape={tape} update={update} pause={home} save={save} busy={busy} error={error}/>
  if((route==='result'||route==='detail')&&selected)return <Result onReview={onReview} r={selected} history={rows} detail={route==='detail'} back={()=>route==='result'?home():go('records')}
    next={()=>launch(selected.mode,selected)} onAi={onAi} allowStart={!session&&!busy&&!locked} retry={()=>launch(selected.mode,undefined,selected)}/>
  if(route==='records')return <TrainingRecords onReview={onReview} onAi={onAi} rows={rows} back={home} select={r=>{view(r);go('detail')}}/>
  return <section className="v2 train-route lobby" aria-label="训练中心">
    <header className="spread">
      <div className="row"><span className="guard">仅模拟</span><span className="sub">币安 U 本位永续 · {profile.symbols} 个交易对 · 2022–2025 年离线行情</span></div>
      <div className="row">
        <button onClick={()=>go('records')} disabled={busy}>训练记录</button>
        <button onClick={()=>{warn('');settings(cfg)}} disabled={busy||locked}><Icon name="settings"/>训练设置</button>
      </div>
    </header>
    {error&&!edit&&<p role="alert">{error}</p>}
    {busy&&<div className="row" role="status"><i className="spinner"/>正在校验本地数据…</div>}
    {queued&&!busy&&<article className="panel resume-row"><div><h3>待练习 · {queued.focus}</h3>
      <p>{queued.reason} {session?'请先完成当前一局，已有进度不会被覆盖。':''}</p></div>
      <div className="row"><button onClick={()=>queue(undefined)}>取消排队</button><button className="solid" disabled={!!session||locked} onClick={()=>launch(queued.mode,undefined,undefined,queued)}>开始专项</button></div></article>}
    {session&&<article className="panel resume-row">
      <div><h3>继续{modeName[session.mode]} · 第 {session.round} / {session.batchSize} 局</h3>
        <p>已推进 {indexOf(session)} 根 15 分钟 K 线 · {session.book.fills.length} 笔成交 · {session.stage==='review'?'待自评':'进度已保存'}</p></div>
      <div className="row">
        {session.stage!=='review'&&!session.book.fills.length&&!session.book.pending&&<button className="link" onClick={()=>ask(true)}>放弃未成交练习</button>}
        <button className="solid" disabled={busy||locked} onClick={()=>launch(session.mode)}>恢复本局 <Icon name="arrow"/></button>
      </div>
    </article>}
    <div className="mode-grid">
      {(['free','wyckoff'] as const).map(m=><article className={'panel mode-tile '+m} key={m}>
        <div className="mode-art" aria-hidden><svg viewBox="0 0 220 84" fill="none" stroke="currentColor">
          {m==='free'?[29,33,22,29,41,30,23,31,47,42,55,53,64,58,67].map((v,i,arr)=>{const u=arr[i-1]??21;return <g key={i} opacity={i/20+.3}><path d={'M'+(i*14+10)+' '+(75-Math.max(v,u)-7)+'v'+(Math.abs(u-v)+14)}/><rect x={i*14+6} y={75-Math.max(v,u)} width="8" height={Math.max(Math.abs(v-u),1.5)} fill={v>=u?'currentColor':'none'}/></g>}):
          <><path d="M5 26 H211 M5 61 H211" opacity=".35" strokeDasharray="4 4"/><path d="M1 3 25 60 47 29 65 50 87 30 103 67 118 48 130 54 149 27 158 36 175 15 189 26 214 4" strokeWidth="2"/><circle cx="103" cy="67" r="8"/><circle cx="189" cy="26" r="6"/></>}
        </svg></div>
        <span className="eyebrow">{m==='free'?'自由盲测':'多周期验证'}</span>
        <h2>{modeName[m]}</h2>
        <p>{m==='free'?'直接看图、推进和模拟下单。可以观望，也可以随时记录交易理由。':'周线定背景，日线辨结构。锁定思路后，用 4 小时验证、1 小时执行。'}</p>
        <div className="row route-tags">{(m==='free'?['不强制填表','自由切换周期','连续练习']:['判断','计划','执行','自评']).map(t=><span key={t}>{t}</span>)}</div>
        <button className={m==='free'?'outline':'solid'} disabled={busy||!!session||locked} onClick={()=>launch(m)}>开始{modeName[m]} <Icon name="arrow"/></button>
      </article>)}
    </div>
    <section className="panel outcome">
      <div className="spread">
        <h2>今日进度 · {daily.done} / {daily.goal} 局</h2>
        <div className="row"><small>{cfg.batchSize} 局一场　·　{cfg.focus}</small>
          <button className="link" onClick={()=>onReview()}>裸 K 复盘 <Icon name="external"/></button>
        </div>
      </div>
      <progress aria-label="当天局数" max={daily.goal} value={Math.min(daily.goal,daily.done)}/>
      {rows.length>0?<><b>本机双模式训练</b><Summary rows={rows}/></>:<p className="sub">完成第一局后，这里会展示成交局胜率、观察次数、执行纪律和风险倍数。</p>}
      <div className="row wrap"><button onClick={()=>go('records')} disabled={busy}>查看统计与重练</button>
        <button disabled={!rows.length} onClick={()=>downloadHistory(rows)}>导出全部记录 · JSON</button>
        <small>包含已完成的观望和未成交局，仅按成交局计算胜率。</small></div>
    </section>
    <details className="panel old-training"><summary>更多练习与学习　<span>指定起点回放、多市场盲测、方向快练、学习系统</span></summary>
      {legacy}
    </details>
    {edit&&<div className="v2-shade"><section className="panel dialog" role="dialog" aria-label="训练设置">
      <header><h2>训练设置</h2><button className="bare" aria-label="关闭设置" onClick={()=>{settings(undefined);warn('')}}><Icon name="close"/></button></header>
      <div className="two-fields">
        <label>每日目标（局）<input type="number" min={1} max={200} value={edit.goal||''} onChange={e=>settings({...edit,goal:+e.target.value})}/></label>
        <label>每场局数<input type="number" min={1} max={200} value={edit.batchSize||''} onChange={e=>settings({...edit,batchSize:+e.target.value})}/></label>
        <label>初始模拟资金（U）<input type="number" min={100} value={edit.capital||''} onChange={e=>settings({...edit,capital:+e.target.value})}/></label>
        <label>训练专项<select value={edit.focus} onChange={e=>settings({...edit,focus:e.target.value})}>{focusList.map(f=><option key={f}>{f}</option>)}</select></label>
        <label>手续费（bp）<input type="number" min="0" max="50" value={edit.costs.feeBps} onChange={e=>settings({...edit,costs:{...edit.costs,feeBps:+e.target.value}})}/></label>
        <label>市价滑点（bp）<input type="number" min="0" max="100" value={edit.costs.slipBps} onChange={e=>settings({...edit,costs:{...edit.costs,slipBps:+e.target.value}})}/></label>
      </div>
      <small>每场局数从下一场生效。结构专项只按开局前的行情抽样，执行纪律专项保留随机抽样。1 bp = 0.01%，维持保证金率按 0.5% 简化模拟。其余交易设置仅对新一局生效。</small>
      {error&&<p role="alert">{error}</p>}
      <button className="solid" onClick={commitSettings}>保存训练设置</button>
    </section></div>}
    {cancelAsk&&<div className="v2-shade"><section className="panel dialog" role="dialog"><h2>放弃未成交练习？</h2><p>这会移除正在进行的判断、计划和画线，不计入已完成局数。</p>
      <div className="row"><button onClick={()=>ask(false)}>保留</button><button onClick={()=>{checkpoint(null);set(null);attach(undefined);ask(false)}}>确定放弃</button></div>
    </section></div>}
  </section>
}
