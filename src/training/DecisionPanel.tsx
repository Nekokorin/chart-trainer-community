import { useState } from 'react'
import { amend, available, cancel, enter, equity, floating, liquidation, reduce, type MarginMode, type Side } from './broker'
import { promptFor } from './drills'
import { changePeriod, eventTags, indexOf, lock, net, order, riskMultiple, stageName, validate, type Session, type Stage, type Thesis } from './session'
import { displayTime } from '../lib/workspace'
export const showNum=(n:number,d=2)=>n.toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d})
export const signed=(n:number)=>(n>0?'+':'')+showNum(n)
export const sideName=(s:Side)=>s>0?'多':'空'

interface Props { s:Session; price:number; update:(s:Session)=>void; stop:()=>void; end:(peek?:boolean)=>void; save:()=>void; busy:boolean }
export function Choices({title,items,value,onChange,multi=false}:{title:string;items:readonly string[];value:string|string[];onChange:(t:string)=>void;multi?:boolean}){
  return <fieldset className={'study-choices'+(multi?' multi':'')}><legend>{title}</legend><div>{items.map(x=><button key={x} type="button"
    aria-pressed={Array.isArray(value)?value.includes(x):value===x} onClick={()=>onChange(x)}>{x}</button>)}</div></fieldset>
}
const toggle=(xs:string[],v:string)=>xs.includes(v)?xs.filter(x=>x!==v):[...xs,v]
function numeric(v:string){return v.trim()?Number(v):undefined}
export function StageSteps({s}:{s:Session}){
  if(s.mode==='free')return null
  const stages=Object.keys(stageName) as Stage[]
  return <div className="steps">{stages.map((k,i)=><span key={k} aria-current={s.stage===k?'step':undefined} className={i<stages.indexOf(s.stage)?'done':''}>
    <b>{i<stages.indexOf(s.stage)?'✓':i+1}</b>{stageName[k]}</span>)}</div>
}
export function FrozenPlan({s,open=false}:{s:Session;open?:boolean}){
  if(!s.frozen)return null
  const t=s.frozen.thesis
  return <details className="frozen" open={open||undefined}>
    <summary>已锁定 · {t.side} {t.risk&&' / 预算 '+t.risk+' U'}</summary>
    <p>周线 {t.weekly} · 日线 {t.daily} · {t.phase}</p>
    <p>{t.events.join(' / ')}　{t.reasons}</p>
    {t.levels&&<p>位置　{t.levels}</p>}
    <p>等待　{t.trigger}</p><p>放弃　{t.invalid}</p>
    <p>计划价 {t.entry||'—'}　止损 {t.stop||'—'}　目标 {t.target||'—'}</p>
    <small>锁定于第 {s.frozen.i} 根 · {displayTime(s.frozen.at,true)}</small>
  </details>
}
function JournalForm({s,update,save,busy}:Props){
  const ev=s.evaluation
  const r=riskMultiple(s)
  const patch=(v:Partial<Session['evaluation']>)=>update({...s,evaluation:{...ev,...v}})
  return <>
    <div className="study-group">
      <div className="spread"><h3>{s.peeked?'提前揭晓':s.endReason}</h3><b className={net(s)>=0?'gain':'loss'}>{signed(net(s))} U</b></div>
      <p>{s.spec.symbol} · {s.book.fills.length} 笔成交 · 费用 {showNum(s.book.fees)} U{r!=null?' · '+showNum(r)+' R':''}</p>
      <FrozenPlan s={s}/>
      <Choices title="结构判断" items={['合理','需修正','不确定']} value={ev.structure} onChange={structure=>patch({structure})}/>
      <Choices title="执行纪律" items={['遵守','部分偏离','未遵守']} value={ev.discipline} onChange={discipline=>patch({discipline})}/>
      <Choices multi title="可改进之处 · 多选" items={['过早入场','追价','逆势加仓','未设止损','移动止损','过早离场','频繁交易','错过信号','结构误判','超出计划']} value={ev.mistakes} onChange={v=>patch({mistakes:toggle(ev.mistakes,v)})}/>
      <label>复盘记录{s.mode==='free'?'（选填）':''}<textarea value={ev.note} onChange={e=>patch({note:e.target.value})} rows={3} placeholder="下次遇到同样结构，我会怎么做？"/></label>
    </div>
    <div className="study-submit"><button className="solid wide" disabled={busy} onClick={save}>保存本局复盘 →</button></div>
  </>
}
function TradeDesk({s,price,update,stop,end}:Props){
  const b=s.book, p=b.position, i=indexOf(s), t=s.frozen?.thesis
  const [side,direction]=useState<Side>(p?.side??(t?.side==='做空'?-1:1))
  const [kind,choose]=useState('市价')
  const [value,amount]=useState('1000')
  const [lev,leverage]=useState(p?.leverage||3)
  const [margin,mode]=useState<MarginMode>(p?.marginMode||'isolated')
  const [limit,limitAt]=useState(t?.entry??'')
  const [sl,stopAt]=useState(p?.stop?.toString()??t?.stop??'')
  const [tp,targetAt]=useState(p?.target?.toString()??t?.target??'')
  const [err,warn]=useState('')
  const [pct,percent]=useState(50)
  const [more,expand]=useState(false)
  const risk={stop:numeric(sl),target:numeric(tp)}
  const act=(cb:()=>Session['book'])=>{
    stop()
    try{const next=order(s,cb());update(next);warn('');expand(false)}
    catch(e){warn(e instanceof Error?e.message:'模拟下单失败。')}
  }
  const enterTrade=()=>{
    if(kind==='限价'&&!limit.trim()){warn('请填写限价。');return}
    act(()=>enter(b,{side:p?.side??side,notional:Number(value),leverage:lev,marginMode:margin,limit:kind==='限价'?Number(limit):undefined,...risk},price,i))
  }
  const obs=t?.side==='观望'
  const n=Number(value)
  const entry=kind==='市价'?price:Number(limit)
  const estimate=(entry>0&&risk.stop&&n>0)?Math.abs(entry-risk.stop)*n/entry:null
  return <>
    <div className="study-group">
      <FrozenPlan s={s}/>
      <div className="account-readout">
        <div><small>模拟权益</small><b>{showNum(equity(b,price))} U</b></div>
        <div><small>可用保证金</small><b>{showNum(available(b,price))}</b></div>
        <div><small>浮动盈亏</small><b className={floating(p,price)>=0?'gain':'loss'}>{signed(floating(p,price))}</b></div>
        <div><small>已付手续费</small><b>{showNum(b.fees)}</b></div>
      </div>
      {p&&<div className="pos-info"><div className="spread"><b>{sideName(p.side)}仓 · {p.leverage}× {p.marginMode==='cross'?'全仓':'逐仓'}</b><span>均价 {showNum(p.avg,4)}</span></div>
        <small>市值 {showNum(p.qty*price)} U　模拟强平 {liquidation(b)>0?showNum(liquidation(b),4):'—'}</small>
        <div className="trade-summary"><span>止损 {p.stop??'未设'}</span><span>止盈 {p.target??'未设'}</span></div>
        <div className="row"><input type="number" value={pct||''} min="1" max="99" aria-label="减仓百分比" onChange={e=>percent(+e.target.value)}/>
          <button disabled={pct<1||pct>=100} onClick={()=>act(()=>reduce(b,pct/100,price,i))}>减仓 {pct}%</button>
          <button className="exit" onClick={()=>act(()=>reduce(b,1,price,i))}>全部平仓</button>
        </div>
      </div>}
      {obs?<p className="observer">你选择了观望。可以继续推进，记录原判断成立或失效的位置，本局保持空仓。</p>:b.pending?
        <div className="pos-info"><b>等待成交 · {sideName(b.pending.side)}单 {b.pending.limit}</b><small>{b.pending.notional} U　{b.pending.leverage}×</small>
          <button onClick={()=>act(()=>cancel(b,i))}>撤销委托</button></div>:
        <>
          {p&&<button className="order-toggle" aria-expanded={more} onClick={()=>{expand(!more);stop()}}>{more?'收起加仓与保护价':'加仓或调整止盈止损'} {more?'−':'＋'}</button>}
          <div className="risk-tools" hidden={!!p&&!more}>
          <div className="two-picks">
            <div>{(['市价','限价'] as const).map(k=><button key={k} aria-pressed={kind===k} onClick={()=>choose(k)}>{k}</button>)}</div>
            {!p&&<div>{([1,-1] as const).map(d=><button key={d} className={d===1?'long-btn':'short-btn'} aria-pressed={side===d} onClick={()=>direction(d)}>做{sideName(d)}</button>)}</div>}
          </div>
          {!p&&<div className="two-fields"><label>保证金模式<select aria-label="保证金模式" value={margin} onChange={e=>mode(e.target.value as MarginMode)}><option value="isolated">逐仓</option><option value="cross">全仓</option></select></label>
            <label>杠杆倍数<input type="number" min="1" max="50" value={lev||''} onChange={e=>leverage(+e.target.value)}/></label></div>}
          <div className="two-fields"><label>{p?'加仓金额':'名义金额'}（U）<input inputMode="decimal" value={value} onChange={e=>amount(e.target.value)}/></label>
            {kind==='限价'?<label>限价<input aria-label="委托限价" inputMode="decimal" placeholder={String(+price.toFixed(4))} value={limit} onChange={e=>limitAt(e.target.value)}/></label>:
              <label>参考价<input value={showNum(price,4)} readOnly/></label>}</div>
          <div className="two-fields"><label>止损价<input inputMode="decimal" placeholder="可选" value={sl} onChange={e=>stopAt(e.target.value)}/></label>
            <label>止盈价<input inputMode="decimal" placeholder="可选" value={tp} onChange={e=>targetAt(e.target.value)}/></label></div>
          {estimate!=null&&Number.isFinite(estimate)&&<small className={t?.risk&&estimate>Number(t.risk)?'loss':''}>本次止损价差约 {showNum(estimate)} U，未计费用{t?.risk&&estimate>Number(t.risk)?' · 超出预算':''}</small>}
          {p&&<button onClick={()=>act(()=>amend(b,risk,price,i))}>更新持仓止盈止损</button>}
          <button className={'wide '+((p?.side??side)===1?'solid':'danger-fill')} onClick={enterTrade}>模拟{p?'加仓':'开'+sideName(side)} · {kind}</button>
          </div>
        </>}
      {err&&<p role="alert">{err}</p>}
      {s.mode==='free'&&<details className="frozen"><summary>交易理由（选填）</summary><textarea rows={2} placeholder="记录当前想法" value={s.thesis.reasons} onChange={e=>update({...s,thesis:{...s.thesis,reasons:e.target.value}})}/></details>}
      <small>按 15 分钟 K 线撮合。手续费 {b.costs.feeBps} bp，市价滑点 {b.costs.slipBps} bp。模拟规则见训练设置。</small>
    </div>
    <div className="study-submit"><button className="outline wide" onClick={()=>end(false)}>{p?'平仓并结束本局':b.fills.length?'结束本局':b.pending?'撤单并结束':'本局观望'}</button>
      <button className="link" onClick={()=>end(true)}>提前揭晓并结束</button></div>
  </>
}
export default function DecisionPanel(props:Props){
  const {s,update}=props, t=s.thesis
  const [err,warn]=useState('')
  const patch=(v:Partial<Thesis>)=>{warn('');update({...s,thesis:{...t,...v}})}
  function next(){
    try{
      if(s.stage==='judge'){
        validate(s,'judge')
        update(changePeriod({...s,stage:'plan'},'4h'))
      }else update(lock(s))
      warn('')
    }catch(e){warn(e instanceof Error?e.message:String(e))}
  }
  const judge=s.stage==='judge'
  return <aside className="panel decision">
    <div className="decision-head">
      <div className="spread"><h2>{s.stage==='review'?'本局自评':s.stage==='execute'?'模拟交易':judge?'判断市场结构':'制订执行计划'}</h2><small>{s.focus}</small></div>
      <StageSteps s={s}/>
      {promptFor(s)&&<small className="drill-prompt">{promptFor(s)}</small>}
    </div>
    {s.stage==='review'?<JournalForm {...props}/>:s.stage==='execute'?<TradeDesk {...props}/>:<>
      <div className="study-group" key={s.stage}>
        {judge?<>
          <Choices title="周线背景" items={['上升趋势','下降趋势','震荡','不明确']} value={t.weekly} onChange={weekly=>{patch({weekly})}}/>
          <Choices title="日线结构" items={['吸筹','再吸筹','派发','再派发','趋势延续','不明确']} value={t.daily} onChange={daily=>patch({daily})}/>
          <Choices title="日线阶段" items={['A','B','C','D','E','未确认']} value={t.phase} onChange={phase=>patch({phase})}/>
          <Choices title="当前倾向" items={['做多','做空','观望']} value={t.side} onChange={side=>patch({side})}/>
          <Choices title="观察到的事件 · 选填" items={eventTags} value={t.events} multi onChange={v=>patch({events:toggle(t.events,v)})}/>
          <label>量价依据<textarea rows={3} value={t.reasons} placeholder="成交量、价差、收盘位置有什么变化？" onChange={e=>patch({reasons:e.target.value})}/></label>
          <small>点击周线与日线切换主图，确认结构后再看 4 小时。</small>
        </>:<>
          <div className="observer">{t.weekly} · {t.daily} · 阶段 {t.phase} · {t.side}</div>
          <label>关键区域<input value={t.levels} placeholder="区间上下沿或关键位置" onChange={e=>patch({levels:e.target.value})}/></label>
          <label>我在等什么<textarea rows={3} value={t.trigger} placeholder="4 小时量价验证，1 小时执行信号" onChange={e=>patch({trigger:e.target.value})}/></label>
          <label>什么情况放弃<textarea rows={2} value={t.invalid} placeholder="写下失效条件" onChange={e=>patch({invalid:e.target.value})}/></label>
          {t.side!=='观望'&&<div className="two-fields">{([['entry','计划入场'],['stop','计划止损'],['target','计划止盈'],['risk','风险预算（U）']] as const).map(([k,label])=><label key={k}>{label}<input value={t[k]} inputMode="decimal" placeholder={k==='risk'?'必填':'可选'} onChange={e=>patch({[k]:e.target.value})}/></label>)}</div>}
          <p className="sub">锁定后原始判断、预算与画线保留快照。后续调整会记录在操作日志里。</p>
        </>}
      </div>
      <div className="study-submit">{err&&<p role="alert">{err}</p>}
        <button className="solid wide" onClick={next}>{judge?'制订计划 →':'锁定计划并开始 →'}</button>
        {!judge&&<button className="link" onClick={()=>{warn('');update({...s,stage:'judge'})}}>返回判断</button>}
      </div>
    </>}
  </aside>
}
