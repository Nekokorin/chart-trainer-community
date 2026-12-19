import {useEffect,useMemo,useRef,useState} from 'react'
import PriceCanvas,{type ChartLevel} from '../components/PriceCanvas'
import type {Kline} from '../lib/binance'
import {TF_MS} from '../lib/timeframes'
import {displayTime,putLocal,readLocal} from '../lib/workspace'
import {FrozenPlan} from '../training/DecisionPanel'
import {focusOf,type DrillIntent} from '../training/drills'
import {names,periodOpen,periods,type Period} from '../training/market'
import {downloadText,errorText,exportLibrary,getMemo,reviewTags,saveMemo,type Library,type ReviewMemo} from './archive'
import {fmt,origin,pct,reviewFlags,risk,signed,tone} from './analytics'
import {eligibleMarket,exits,excursion,fillTime,isTF,lastExit,packReplay,preparedFor,priceRange} from './prices'
import {adverseAddCount,roundTradingMetrics,type Round} from './reviewData.mjs'

type Props={r:Round;lib:Library;update:(lib:Library)=>void;back:()=>void;train:(intent:DrillIntent)=>void;report:()=>void;write:()=>void}
function MemoForm({r,lib,update}:Pick<Props,'r'|'lib'|'update'>){
  const v=lib.native[r.id]
  const key='memoDraft:'+r.id
  const [m,set]=useState<ReviewMemo>(()=>readLocal(key,getMemo(lib,r.id)))
  const [message,tell]=useState(()=>readLocal(key,null)?'已恢复未提交的草稿':'')
  const [waiting,wait]=useState(false)
  function patch(change:Partial<ReviewMemo>){
    const next={...m,...change}
    set(next)
    try{putLocal(key,next);tell('草稿已保留，保存后会更新统计。')}catch{tell('未能暂存，请立即保存。')}
  }
  async function save(){
    wait(true)
    try{
      if(m.planConfirmed&&!(Number(m.risk)>0))throw Error('请填写开仓前已确定的正数风险预算。')
      if(m.unplannedAdd==='yes'&&adverseAddCount(r)===0)throw Error('完整流水未识别到浮亏加仓，请在补记中说明或修正选项。')
      const next=await saveMemo(r.id,m)
      set(getMemo(next,r.id));update(next);localStorage.removeItem('ct.v2.'+key);tell('已保存，本局统计已更新。')
    }catch(e){tell(errorText(e))}finally{wait(false)}
  }
  return <section className="panel memo-form">
    <header><h3>训练补记</h3><small>只保存在本机</small></header>
    {v?.frozen&&<><FrozenPlan s={v}/><small>锁定价以开局 100 为基准。事前计划已保留。</small></>}
    <div className="hub-grid">
      <label>价格结构<select value={m.structure} onChange={e=>patch({structure:e.target.value})}>{['','上升趋势','下降趋势','震荡','无序'].map(s=><option key={s} value={s}>{s||'未记录'}</option>)}</select></label>
      <label>执行自评<select value={m.discipline} onChange={e=>patch({discipline:e.target.value})}>{['','遵守','部分偏离','未遵守'].map(s=><option key={s} value={s}>{s||'未评价'}</option>)}</select></label>
    </div>
    {([['trigger','进场依据'],['invalidation','结构失效条件'],['addRule','加仓规则'],['exitRule','退出依据']] as const).map(([k,t])=><label key={k}>{t}<textarea rows={2} maxLength={260} readOnly={!!v?.frozen&&(k==='trigger'||k==='invalidation')} value={m[k]} onChange={e=>patch({[k]:e.target.value})}/></label>)}
    <div className="hub-grid">
      <label>整局预算（U）<input inputMode="decimal" type="number" min={0} readOnly={!!v} value={m.risk??''} onChange={e=>patch({risk:e.target.value===''?null:Number(e.target.value),planConfirmed:false})}/></label>
      <label>计划外浮亏加仓<select value={m.unplannedAdd} onChange={e=>patch({unplannedAdd:e.target.value})}><option value="">未判定</option><option value="yes">有</option><option value="no">没有</option></select></label>
    </div>
    {v?<small>{v.frozen?'只采用开局锁定的预算。':'当时未锁定预算，无法计算本局 R。'}</small>:<label className="row"><input type="checkbox" checked={m.planConfirmed} onChange={e=>patch({planConfirmed:e.target.checked})}/>我确认整局预算在开仓前已确定</label>}
    <div><b>待改进操作</b><div className="row wrap chip-row">{reviewTags.map(t=><button key={t} aria-pressed={m.tags.includes(t)} onClick={()=>patch({tags:m.tags.includes(t)?m.tags.filter(s=>s!==t):[...m.tags,t]})}>{t}</button>)}</div></div>
    <label>复盘记录<textarea rows={4} maxLength={500} value={m.notes} onChange={e=>patch({notes:e.target.value})}/></label>
    <div className="row wrap"><button className="solid" disabled={waiting} onClick={save}>保存补记</button><small role="status">{message}</small></div>
  </section>
}
function ExitAnalysis({r,index,jump,revision,supplement}:{supplement?:Float64Array;r:Round;index:number;jump:(i:number)=>void;revision:number}){
  const options=useMemo(()=>exits(r),[r])
  const exit=options.find(e=>e.index===index)??lastExit(r)??options[options.length-1]
  const [bars,load]=useState<Kline[]>([])
  const [message,tell]=useState('')
  const [pending,wait]=useState(false)
  const [request,online]=useState('')
  const consumed=useRef('')
  const tf=isTF(r.interval)?r.interval:'15m'
  const at=exit?.at
  useEffect(()=>{
    if(at==null)return
    let alive=true
    wait(true);tell('');load([])
    const remote=request!==consumed.current&&request.startsWith(String(at)+'.')
    consumed.current=request
    priceRange(r,tf,at+TF_MS[tf],at+10*TF_MS[tf],remote,supplement).then(s=>{if(alive)load(s.bars)}).catch(e=>{if(alive)tell(errorText(e))}).finally(()=>{if(alive)wait(false)})
    return ()=>{alive=false}
  },[r,at,tf,request,revision,supplement])
  if(!exit)return <section className="panel"><h3>离场分析</h3><small>没有能从完整流水确认的减仓或平仓。</small></section>
  const show=(v:number)=>fmt(v,3)+'%'
  return <section className="panel"><header className="wrap"><h3>离场分析</h3>
    <div className="row wrap"><select aria-label="分析离场成交" value={exit.index} onChange={e=>jump(Number(e.target.value))}>{options.map(e=><option key={e.index} value={e.index}>第 {e.index+1} 笔 · {e.forced?'强平':e.automatic?'结束结算':e.flat?'清仓':'减仓'} · {fmt(e.price,8)}</option>)}</select>
      {at!=null&&window.trainerNative?.contractCandles&&bars.length<10&&<button disabled={pending} onClick={()=>online(at+'.'+Date.now())}>补齐离场行情</button>}</div></header>
    <div className="hub-grid">{[5,10].map(n=>{
      const w=excursion(exit,bars,tf,n)
      return <div key={n} className="window-box"><b>后 {n} 根 · {names[tf]}</b>
        {w?<><p>顺向 {show(w.favorable)}　逆向 {show(w.adverse)}</p><small>期末收盘 {show(w.close)}</small></>:<p className="sub">{pending?'读取中…':at==null?'无法定位原 K 线':'缺少连续已收盘样本'}</p>}</div>
    })}</div>
    <small>{exit.forced||exit.automatic?'本次退出由系统执行，不计入自主清仓统计。':''}从成交后第一根完整 K 线算起，以原持仓方向为正，历史极值仅供回看。</small>
    {message&&<small role="alert">{message}</small>}
  </section>
}
export default function RoundDetail({r,lib,update,back,train,report,write}:Props){
  const v=lib.native[r.id],memo=getMemo(lib,r.id)
  const nativeTF=isTF(r.interval)?r.interval:'15m'
  const [tf,period]=useState<Period>(nativeTF)
  const [index,focus]=useState(-1)
  const [revision,change]=useState(0)
  const [hide,hideMarks]=useState(false)
  const [showPlan,plan]=useState(false)
  const [data,show]=useState<{bars:Kline[];missing:number}>({bars:[],missing:0})
  const [err,warn]=useState('')
  const [loading,wait]=useState(false)
  const [progress,tell]=useState<number>()
  const [ask,confirm]=useState(false)
  const [retryError,fail]=useState('')
  const [prepared,setPrepared]=useState(()=>preparedFor(r)??(v?.spec.fingerprint.startsWith('replay:')?v.spec:undefined))
  const [extra,attach]=useState<Float64Array>()
  const [checking,verify]=useState(!!prepared)
  useEffect(()=>{
    if(!prepared)return
    let still=true
    verify(true)
    import('../training/customTape').then(m=>m.replayData(prepared)).then(data=>{
      if(still){attach(data);fail('')}
    }).catch(e=>{if(still){attach(undefined);fail(errorText(e))}}).finally(()=>{if(still)verify(false)})
    return ()=>{still=false}
  },[prepared])
  const [attempt,selectMode]=useState(v?.mode??'wyckoff')
  const alive=useRef(true)
  const active=useRef(0)
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;active.current++}},[])
  const fills=r.list??[]
  const selected=fills[index]
  const anchor=selected&&fillTime(r,selected)
  const center=anchor??r.t1
  const width=TF_MS[tf]
  const from=periodOpen(Math.min(center-105*width,Math.max(center-3800*width,r.t0-45*width)),tf)
  const until=periodOpen(center+24*width,tf)
  const [requested,fetchNow]=useState('')
  const claimed=useRef('')
  const requestKey=[tf,from,until].join('|')
  useEffect(()=>{
    let current=true
    warn('');wait(true);show({bars:[],missing:0})
    const remote=claimed.current!==requested&&requested.startsWith(requestKey+'|')
    claimed.current=requested
    priceRange(r,tf,from,until,remote,extra).then(result=>{
      if(current){show(result);if(remote)change(n=>n+1)}
    }).catch(e=>{if(current)warn(errorText(e))}).finally(()=>{if(current)wait(false)})
    return ()=>{current=false}
  },[r,tf,from,until,requested,requestKey,extra])
  const stamp=(f:typeof fills[number])=>{
    const t=fillTime(r,f)
    if(t==null)return null
    // Larger source candles lack sub-bar timestamps, so an exact lower-TF marker
    // would falsely suggest knowledge of the intrabar execution time.
    return width<TF_MS[nativeTF]&&r.interval!==tf?null:periodOpen(t,tf)
  }
  const present=new Set(data.bars.map(b=>b.timestamp))
  const marks=fills.flatMap(f=>{
    const time=stamp(f)
    return time!=null&&present.has(time)&&f.price!=null&&f.side!=null?[{time,price:f.price,buy:f.side>0}]:[]
  })
  const levels:ChartLevel[]=[]
  if(showPlan&&v){
    const t=v.frozen?.thesis
    for(const [p,label,tone] of [[t?.entry,'计划入场','accent'],[t?.stop,'计划止损','down'],[t?.target,'目标','up']] as const){
      if(Number(p)>0)levels.push({price:Number(p)*v.base/100,label,tone})
    }
    for(const m of v.frozen?.marks??v.marks)if(m&&Number.isFinite(m.price)&&typeof m.label==='string')levels.push({...m,price:m.price*v.base/100,endPrice:m.endPrice?m.endPrice*v.base/100:undefined})
  }
  if(selected?.price&&!hide)levels.push({price:selected.price,label:'第 '+(index+1)+' 笔',tone:'accent'})
  const evidence=reviewFlags(r,memo)
  const priority=evidence[0]??(v?.focus&&v.focus!=='自由观察'?v.focus:'区间边界')
  const replaySpec=prepared&&extra?prepared:packReplay(r)
  const info=roundTradingMetrics(r)
  const open=(sample?:NonNullable<typeof replaySpec>)=>train({mode:attempt,focus:focusOf(priority),sample,origin:v?.id??r.id,repeat:!!sample,reason:sample?'原起点重练':priority})
  async function prepare(){
    const id=++active.current
    tell(0);fail('')
    try{
      const {prepareReplay}=await import('../training/customTape')
      const spec=await prepareReplay(r,p=>{if(alive.current&&id===active.current)tell(p)},()=>!alive.current||id!==active.current)
      if(!alive.current||id!==active.current)return
      putLocal('prepared:'+r.id,spec);setPrepared(spec);confirm(false)
    }catch(e){if(alive.current)fail(errorText(e))}finally{if(alive.current)tell(undefined)}
  }
  const gap=data.bars.some((b,i)=>i&&b.timestamp!==data.bars[i-1].timestamp+width)
  const valid=data.bars.filter(b=>b.timestamp<=until)
  const priceLabel=fmt(r.pnl)
  return <>
    <header className="spread wrap">
      <div className="row wrap"><button onClick={back}>← 逐局记录</button><h2>{r.symbol} · {r.interval}</h2><b className={tone(r.pnl)}>{priceLabel} U</b><small>{origin(r,lib)}　{displayTime(r.ts,true)} 完成</small></div>
      <div className="row wrap">
        <select aria-label="重练模式" value={attempt} onChange={e=>selectMode(e.target.value as typeof attempt)}><option value="free">盘感训练</option><option value="wyckoff">威科夫体系训练</option></select>
        <button onClick={()=>open()}>练同类题</button>
        {checking?<small>校验原题行情…</small>:replaySpec?<button className="solid" onClick={()=>open(replaySpec)}>原起点重练</button>:eligibleMarket(r)&&window.trainerNative?.contractCandles&&<button onClick={()=>confirm(true)}>准备原题行情</button>}
      </div>
    </header>
    {!ask&&retryError&&<small role="alert">{retryError}</small>}
    {ask&&<section className="panel"><h3>补取原题 15 分钟公开行情</h3><p>按原起点前 180 天、后最多 28 天请求币安公开合约行情，仅保存到本机。重练沿用相同起点，使用 社区版的费用与撮合设置。上市时间较短时周线背景也会缩短。</p>
      <div className="row wrap">{progress!=null?<><progress max={100} value={progress}/>{progress}%<button onClick={()=>{active.current++}}>停止下载</button></>:<><button onClick={()=>confirm(false)}>取消</button><button onClick={prepare}>下载并校验</button></>}</div>
      {retryError&&<small role="alert">{retryError}</small>}</section>}
    <div className="round-layout">
      <div className="hub-stack">
        <section className="panel round-plot">
          <header className="wrap"><h3>K 线与成交</h3><div className="row wrap">
            <div className="seg">{periods.map(p=><button aria-pressed={p===tf} key={p} onClick={()=>period(p)}>{names[p]}</button>)}</div>
            <button aria-pressed={hide} onClick={()=>hideMarks(!hide)}>纯 K 线</button>
            {v&&<button aria-pressed={showPlan} onClick={()=>plan(!showPlan)}>开局标注</button>}
          </div></header>
          <div className="canvas-box">{valid.length?<PriceCanvas label="已结算训练行情" bars={valid} fills={hide?[]:marks} levels={hide?[]:levels} period={tf} anchor={center} initialBars={100}/>:
            <div className="plot-empty">{loading?'读取本地行情…':err||'本机还没有这一段的完整合约行情。'}</div>}</div>
          <div className="spread wrap"><small>行情区间　{displayTime(r.t0,true)} 至 {displayTime(r.t1,true)}（UTC+8） · 图轴 UTC</small>
            {index>=0&&<button className="link" onClick={()=>focus(-1)}>回到结尾</button>}
            {!loading&&window.trainerNative?.contractCandles&&eligibleMarket(r)&&(data.missing>0||err)&&<button onClick={()=>fetchNow(requestKey+'|'+Date.now())}>补取公开行情</button>}</div>
          {!loading&&!!data.missing&&<small className="hub-warn">图表范围缺 {data.missing} 根。{gap?'存在时间断点，图上仅展示已知 K 线。':'背景或后续可能不完整。'}</small>}
          {width<TF_MS[nativeTF]&&<small>原流水仅精确到 {r.interval}，更小周期不标注具体成交时刻。</small>}
          {selected&&anchor==null&&<small>本笔时间偏移无法核实，仅显示成交价。</small>}
        </section>
        <section className="panel">
          <header className="wrap"><h3>逐笔成交 · {r.fills} 笔</h3><small>点击成交定位　{r.reason}　{r.peeked?'提前揭晓':''}</small></header>
          {!!fills.length?<div className="hub-table ledger-scroll"><table><thead><tr>{['序号','K 线起始（UTC+8）','动作','价格','成交额 U','费用 U','毛盈亏 U'].map(t=><th key={t}>{t}</th>)}</tr></thead>
            <tbody>{fills.map((f,i)=><tr key={i} onClick={()=>focus(i)} aria-selected={i===index}>
              <td><button className="link">{i+1}</button></td><td>{displayTime(fillTime(r,f)??0,true)}</td><td className={tone(f.side)}>{f.tag}</td><td>{fmt(f.price,8)}</td><td>{fmt(f.n)}</td><td>{fmt(f.fee,5)}</td><td className={tone(f.pnl)}>{signed(f.pnl)}</td>
            </tr>)}</tbody></table></div>:<p className="sub">{r.fills?'该文件没有逐笔流水，请导入相同记录的 JSON。':'本局没有成交。'}</p>}
          {fills.length!==r.fills&&<small>仅取得 {fills.length} / {r.fills} 笔，无法完整还原持仓变化。</small>}
          <div className="hub-facts">{[
            ['预算倍数',fmt(risk(r,memo))+' R'],['手续费',fmt(r.fees,4)+' U'],['首笔杠杆',fmt(info.openingLeverage)+' ×'],['回撤',pct(r.maxDD,2)],['浮亏加仓',fmt(adverseAddCount(r))+' 笔']
          ].map(([k,n])=><div key={k}><small>{k}</small><b>{n}</b></div>)}</div>
          {v&&<details><summary>原始判断与周期切换</summary>
            <p>{v.evaluation.structure} · {v.evaluation.discipline}　{v.evaluation.note}</p>
            <p>{v.changes.filter(c=>isTF(c?.period)&&Number.isFinite(c.i)).map(c=>'第 '+c.i+' 根 '+names[c.period]).join(' → ')}</p>
            {v.book.log.filter(e=>typeof e?.action==='string'&&typeof e.detail==='string').map((e,i)=><p key={i}>第 {fmt(e.i)} 根　{e.action}　{e.detail}</p>)}</details>}
          <div className="row wrap"><button onClick={()=>downloadText('交易助手-单局-'+r.ts+'.json',exportLibrary(lib,[r]))}>导出本局</button><button onClick={write} title="依据已保存的补记生成，可编辑后再保存">本局复盘笔记</button><button onClick={report}>本局复盘报告 →</button></div>
        </section>
        <ExitAnalysis r={r} supplement={extra} index={index} jump={focus} revision={revision}/>
      </div>
      <MemoForm r={r} lib={lib} update={update}/>
    </div>
  </>
}
