import {useEffect,useMemo,useRef,useState} from 'react'
import {dayOf} from '../lib/workspace'
import type {DrillIntent} from '../training/drills'
import {exercises,focusOf} from '../training/drills'
import {names,periods} from '../training/market'
import {focusList} from '../training/session'
import type {Library} from './archive'
import {bounds,byDay,fmt,initialFilter,metrics,pct,priorities,select,shiftDay,signed,tone,type Filter,type RangeKey} from './analytics'
import {adverseAddCount,cumulativeFillPnlPoints,summarizeTradingMetrics,type Round} from './reviewData.mjs'
import {exitSummary} from './prices'

type Update=(p:Partial<Filter>)=>void
type Shared={rows:Round[];lib:Library}
type Practice={train:(request:DrillIntent)=>void;inspect:(tag:string,period?:Filter)=>void}
type Point={label:string;value:number|null;day:string;detail?:string}
export const rangeOptions:[RangeKey,string][]=[['all','全部'],['day','单日'],['7','7 天'],['30','30 天'],['custom','自定义']]
export function Filters({q,update,lib,comparison=false}:{q:Filter;update:Update;lib:Library;comparison?:boolean}){
  const syms=[...new Set(lib.rows.map(r=>r.symbol))].sort()
  const intervals=[...new Set([...periods,...lib.rows.map(r=>r.interval)])]
  const invalid=q.period!=='all'&&(!q.end||q.period==='custom'&&(!q.start||q.start>q.end))
  return <div className="filter-row row wrap">
    {!comparison&&<><div className="seg">{rangeOptions.map(([key,label])=><button key={key} aria-pressed={key===q.period} onClick={()=>update({period:key})}>{label}</button>)}</div>
      {q.period==='custom'&&<input aria-label="开始日期" type="date" value={q.start} onChange={e=>update({start:e.target.value})}/>}
      {q.period!=='all'&&<input aria-label="截止日期" type="date" value={q.end} onChange={e=>update({end:e.target.value})}/>}</>}
    <select aria-label="筛选训练模式" value={q.mode} onChange={e=>update({mode:e.target.value})}><option value="">全部模式</option><option value="free">盘感训练</option><option value="wyckoff">威科夫体系训练</option><option value="other">裸 K 和其他导入</option></select>
    <select aria-label="筛选记录周期" value={q.interval} onChange={e=>update({interval:e.target.value})}><option value="">全部记录周期</option>{intervals.map(tf=><option key={tf} value={tf}>{names[tf as keyof typeof names]??tf}</option>)}</select>
    <select aria-label="筛选训练品种" value={q.symbol} onChange={e=>update({symbol:e.target.value})}><option value="">全部品种</option>{syms.map(s=><option key={s}>{s}</option>)}</select>
    <select aria-label="筛选专项" value={q.focus} onChange={e=>update({focus:e.target.value})}><option value="">全部专项</option>{focusList.map(s=><option key={s}>{s}</option>)}</select>
    <label className="row"><input type="checkbox" checked={q.blind} onChange={e=>update({blind:e.target.checked})}/>排除提前揭晓</label>
    {q.outcome&&<button type="button" className="link" onClick={()=>update({outcome:''})}>{q.outcome} ×</button>}
    <button className="link" onClick={()=>update(initialFilter())}>重置</button>
    {invalid&&<small role="alert">请选择有效的起止日期。</small>}
  </div>
}
function Plot({points,bars=false,rate=false,openDay}:{points:Point[];bars?:boolean;rate?:boolean;openDay:(d:string)=>void}){
  const [at,set]=useState<number>()
  const count=points.length
  if(!count||!points.some(p=>p.value!=null))return <div className="plot-empty">暂无可绘制样本</div>
  const width=668,height=184,left=9
  const vals=points.map(p=>p.value??0)
  const high=vals.reduce((n,v)=>Math.max(n,v),0),low=vals.reduce((n,v)=>Math.min(n,v),0)
  const span=(high-low)||1
  const step=width/(bars?count:Math.max(count-1,1))
  const x=(i:number)=>left+step*(i+(bars?0.5:0))
  const y=(v:number)=>12+(high-v)*height/span
  const index=at!=null&&at<count?at:count-1
  const point=points[index]
  const coords=points.map((p,i)=>x(i)+','+y(p.value??0)).join(' ')
  const number=(v:number|null)=>rate?pct(v,2):signed(v)+' U'
  return <div className="hub-plot">
    <div className="spread"><small>{point.label}　{point.detail}</small><b className={tone(point.value)}>{point.value==null?'无数据':number(point.value)}</b></div>
    <div className="plot-zone">
      <div className="plot-axis"><span>{rate?pct(high):fmt(high,1)}</span><span>{rate?pct(low):fmt(low,1)}</span></div>
      <svg viewBox="0 0 686 208" preserveAspectRatio="none" aria-label={bars?'训练日柱状图':'累计净盈亏图'} tabIndex={0} role="img"
        onMouseMove={e=>{const rect=e.currentTarget.getBoundingClientRect();const pos=((e.clientX-rect.left)*686/rect.width-left)/step;set(Math.max(0,Math.min(count-1,bars?Math.floor(pos):Math.round(pos))))}}
        onMouseLeave={()=>set(undefined)} onClick={()=>point.day&&openDay(point.day)}
        onKeyDown={e=>{if(e.key==='ArrowLeft')set(Math.max(0,index-1));if(e.key==='ArrowRight')set(Math.min(count-1,index+1));if(e.key==='Enter'&&point.day)openDay(point.day)}}>
        {[0,.25,.5,.75,1].map(k=><path key={k} d={'M0 '+(12+k*height)+'h686'} stroke="var(--border)" strokeDasharray="4 4"/>)}
        <path d={'M0 '+y(0)+'h686'} stroke="var(--text-3)" opacity=".65"/>
        {bars?points.map((p,i)=>p.value==null?null:<rect key={i} x={x(i)-Math.min(24,step*.34)} width={Math.min(48,step*.68)} y={Math.min(y(p.value),y(0))} height={Math.max(1,Math.abs(y(0)-y(p.value)))} rx="2" opacity={at===i?1:.8} fill={p.value>=0?'var(--up)':'var(--down)'}/>):<>
          <polygon points={x(0)+','+y(0)+' '+coords+' '+x(count-1)+','+y(0)} fill="var(--accent)" opacity=".07"/>
          <polyline fill="none" strokeWidth={2.5} points={coords} stroke="var(--accent)" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/></>}
        <path d={'M'+x(index)+' 7V202'} stroke="var(--text-3)" strokeDasharray="3 4" opacity=".7"/>
        {point.value!=null&&!bars&&<circle cx={x(index)} cy={y(point.value)} r={5} fill="var(--accent)" stroke="var(--bg-1)" strokeWidth="2"/>}
      </svg>
    </div>
    <div className="spread plot-dates"><small>{points[bars?0:1]?.day}</small><small>选择日期查看当日记录</small><small>{points[count-1].day}</small></div>
  </div>
}
export function Performance({rows,lib,openDay}:{openDay:(d:string)=>void}&Shared){
  const [rate,change]=useState(false)
  const [fills,switchMode]=useState(true)
  const daily=useMemo(()=>byDay(rows).map(([day,list])=>({day,...metrics(list,lib)})),[rows,lib])
  const balance=useMemo(()=>{
    let pnl=0
    return [{label:'区间起点',value:0,day:''},...(fills?cumulativeFillPnlPoints(rows).map(p=>({day:p.day,label:p.day+' · '+p.symbol,value:p.cumulative,
      detail:(p.kind==='fill'?p.tag:p.kind==='adjustment'?'结算调整':'整局结算')+' '+signed(p.delta)})):
      daily.map(s=>({day:s.day,label:s.day,value:pnl+=s.pnl,detail:'当日 '+signed(s.pnl)})))]
  },[rows,daily,fills])
  return <div className="hub-grid">
    <section className="panel"><header><h3>累计净盈亏</h3><div className="seg"><button aria-pressed={fills} onClick={()=>switchMode(true)}>逐笔</button><button aria-pressed={!fills} onClick={()=>switchMode(false)}>按日</button></div></header>
      <Plot points={balance} openDay={openDay}/></section>
    <section className="panel"><header><h3>每日表现</h3><div className="seg"><button aria-pressed={!rate} onClick={()=>change(false)}>净盈亏</button><button aria-pressed={rate} onClick={()=>change(true)}>收益率</button></div></header>
      <Plot bars rate={rate} points={daily.map(s=>({day:s.day,label:s.day,value:rate?s.returnRate:s.pnl,detail:s.n+' 局'}))} openDay={openDay}/></section>
  </div>
}
export function Practice({rows,lib,train,inspect}:Shared&Practice){
  const ranked=priorities(rows,lib)
  const [chosen,pick]=useState('')
  const [mode,set]=useState<'free'|'wyckoff'>('wyckoff')
  const target=ranked.find(p=>p.tag===chosen)||ranked[0]
  const floating=rows.filter(r=>lib.notes[r.id]?.unplannedAdd!=='no'&&(adverseAddCount(r)??0)>0)
  const reason=target?target.tag+' · '+target.samples.length+' 局':floating.length?'浮亏加仓待核对 · '+floating.length+' 局':'练习识别价格区间'
  const focus=focusOf(target?.tag??(floating.length?'执行纪律':'区间边界'))
  const [manual,setFocus]=useState('')
  const selected=manual||focus
  return <section className="panel next-exercise">
    <div className="spread wrap"><div><small>下一项练习</small><h3>{selected} <span className="sub">　{reason}</span></h3></div>
      <div className="row wrap">
        <select aria-label="练习主题" value={manual} onChange={e=>setFocus(e.target.value)}><option value="">根据记录推荐</option>{Object.keys(exercises).map(s=><option key={s}>{s}</option>)}</select>
        <select aria-label="专项模式" value={mode} onChange={e=>set(e.target.value as typeof mode)}><option value="wyckoff">威科夫体系训练</option><option value="free">盘感训练</option></select>
        <button className="solid" onClick={()=>train({mode,focus:selected,reason})}>开始专项 →</button>
      </div>
    </div>
    <p>{exercises[selected].task}</p>
    <div className="row wrap">
      {ranked.slice(0,6).map(p=><button key={p.tag} aria-pressed={p===target} onClick={()=>{pick(p.tag);setFocus('')}}>{p.tag} × {p.samples.length}</button>)}
      {(target||!!floating.length)&&<button className="link" onClick={()=>inspect(target?.tag??'浮亏加仓')}>查看对应样本 →</button>}
      <small>{target?'按自评和可核对的执行偏差排序，每局可有多个标记。':floating.length?'浮亏加仓需结合事前计划判断。':'可在逐局记录中标记需要改进的操作。'}</small>
    </div>
  </section>
}
export function Numbers({rows,lib}:Shared){
  const s=metrics(rows,lib)
  return <div className="hub-kpis">{[
    ['已完成',s.n+' 局',s.traded+' 成交 · '+s.watched+' 观望 · '+s.missed+' 其他未成交',''],
    ['扣费净盈亏',signed(s.pnl)+' U','手续费 '+fmt(s.fees)+' U',tone(s.pnl)],
    ['成交局胜率',pct(s.winRate),s.wins+' 胜 · '+s.losses+' 负 · '+s.flats+' 平',''],
    ['盈亏比',fmt(s.payoff),!s.losses?'无亏损样本':!s.wins?'无盈利样本':'平均盈利 / 平均亏损',''],
    ['最大单局回撤',pct(s.maxDD,2),'可核对 '+s.drawdownCoverage+' 局',''],
    ['执行遵守率',pct(s.disciplined),'自评 '+s.graded+' 局 · 提前揭晓 '+s.peeked+' 局','']
  ].map(([title,value,hint,color])=><div key={title}><span>{title}</span><b className={color}>{value}</b><small>{hint}</small></div>)}</div>
}
export function DailyTable({rows,lib,openDay}:Shared&{openDay:(day:string)=>void}){
  const [key,sort]=useState(0),[desc,reverse]=useState(true)
  const [limit,more]=useState(15)
  const records=byDay(rows).map(([day,list])=>{
    const s=metrics(list,lib)
    return {day,s,values:[day,s.n,s.traded,s.pnl,s.returnRate,s.winRate,s.payoff,s.maxDD,s.maxDrawdown,s.avgR,s.disciplined,s.initialCapital]}
  }).sort((a,b)=>{
    const u=a.values[key],v=b.values[key]
    if(u==null||v==null)return u==null&&v==null?0:u==null?1:-1
    return (desc?-1:1)*(u>v?1:u<v?-1:0)
  })
  return <section className="panel"><header><h3>训练日对照</h3><small>共 {records.length} 个训练日 · 北京时间</small></header>
    <div className="hub-table"><table><thead><tr>{['训练日','完成','成交','净盈亏 U','收益率','胜率','盈亏比','单局回撤','结算回撤','平均 R','遵守率','初始金额 U'].map((t,i)=>
      <th key={t}><button onClick={()=>{sort(i);reverse(key===i?!desc:true)}}>{t}{key===i?desc?' ↓':' ↑':''}</button></th>)}</tr></thead>
    <tbody>{records.slice(0,limit).map(({day,s})=><tr key={day} onClick={()=>openDay(day)}>
      <td><button className="link">{day}</button></td><td>{s.n}</td><td>{s.traded}</td><td className={tone(s.pnl)}>{signed(s.pnl)}</td><td title={'资金基数 '+fmt(s.capitalBase)+' U'}>{pct(s.returnRate,2)}</td>
      <td>{pct(s.winRate)}</td><td>{fmt(s.payoff)}</td><td>{pct(s.maxDD)}</td><td>{pct(s.maxDrawdown)}</td><td>{fmt(s.avgR)}</td><td>{pct(s.disciplined)}</td><td>{fmt(s.initialCapital)}</td>
    </tr>)}</tbody></table></div>
    {limit<records.length&&<button onClick={()=>more(limit+30)}>显示更多日期</button>}
    <small>收益率按资金不连续处分段，用净盈亏除以各段起始资金之和。胜率只计算成交局。无有效数据以 — 表示。</small>
  </section>
}
export function Costs({rows,lib}:Shared){
  const t=summarizeTradingMetrics(rows),s=metrics(rows,lib)
  return <section className="panel"><header><h3>风险与交易成本</h3><small>完整成交明细 {s.completeFillDetails} / {s.traded} 局</small></header>
    <div className="hub-facts">{[
      ['估算首笔杠杆',fmt(t.avgOpeningLeverage)+' ×'],['名义成交额',fmt(t.turnover)+' U'],['每万成交净值',fmt(t.pnlPer10kTurnover)+' U'],
      ['盈利局每万净值',fmt(t.winningPnlPer10kTurnover)+' U'],['亏损局每万净值',fmt(t.losingPnlPer10kTurnover)+' U'],['平均风险倍数',fmt(s.avgR)+' R'],
      ['浮亏加仓',fmt(s.adverseAdds)+' 笔 / '+fmt(s.adverseRounds)+' 局'],['亏损超预算',fmt(s.overRiskCount)+' / '+s.planCoverage+' 局'],
      ['计划外浮亏加仓',fmt(s.unplannedAddRounds)+' / '+s.disciplineCoverage+' 局'],['结算最大回撤',pct(s.maxDrawdown)]
    ].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
    <small>首笔杠杆按名义开仓金额除以起始资金估算。成交额只计算完整流水。R 只计开仓前已确定预算的成交局，旧档案按本人确认统计。</small>
  </section>
}
export function ExitPanel({rows,changed}:{rows:Round[];changed:(s:Awaited<ReturnType<typeof exitSummary>>)=>void}){
  const [stats,set]=useState<Awaited<ReturnType<typeof exitSummary>>>()
  const [progress,tell]=useState('')
  const token=useRef(0)
  async function analyze(online:boolean){
    const key=++token.current
    tell('正在读取行情…')
    try{
      const result=await exitSummary(rows,online,(i,n)=>tell('读取 '+i+' / '+n+' 局'),()=>key!==token.current)
      if(key===token.current){set(result);changed(result)}
    }catch(e){if(key===token.current)tell(String(e))}
    finally{if(key===token.current)tell('')}
  }
  useEffect(()=>{void analyze(false);return ()=>{token.current++}},[rows])
  const val=(v:number|null)=>v==null?'—':fmt(v)+'%'
  return <section className="panel"><header><h3>离场后走势</h3><div className="row wrap"><small>{progress}</small>
    {progress?<button onClick={()=>{token.current++;tell('')}}>停止读取</button>:<button disabled={!window.trainerNative?.contractCandles||!stats||stats.tenCount>=stats.eligible} onClick={()=>analyze(true)}>补齐离场行情</button>}</div></header>
    {stats&&<><div className="hub-facts">{[
      ['可定位自主清仓',stats.eligible+' / '+stats.traded+' 局'],
      ['5 根 · 顺向 / 逆向',val(stats.favorable5)+' / '+val(stats.adverse5)],
      ['10 根 · 顺向 / 逆向',val(stats.favorable10)+' / '+val(stats.adverse10)],
      ['第 10 根顺向收盘',stats.positiveClose10+' / '+stats.tenCount+' 局']
    ].map(([k,v])=><div key={k}><small>{k}</small><b>{v}</b></div>)}</div>
    <small>每局取末次自主清仓。仅采用之后完整的原周期 K 线，最大波幅取中位数。5 根覆盖 {stats.fiveCount} 局，10 根覆盖 {stats.tenCount} 局。{stats.unavailable?'有 '+stats.unavailable+' 局行情暂时不可用。':''}补齐时会向币安请求品种与时间段。</small></>}
  </section>
}
export function Growth({lib,q,train,inspect,openDay}:{lib:Library;q:Filter;openDay:(d:string)=>void}&Practice){
  const [period,choose]=useState<Exclude<RangeKey,'all'>>('7')
  const [end,setEnd]=useState(q.end||dayOf())
  const [from,setFrom]=useState(shiftDay(end,-6))
  const [before,setBefore]=useState(shiftDay(end,-7))
  const [since,setSince]=useState(shiftDay(end,-13))
  const [message,tell]=useState('')
  const a:Filter={...q,period,start:from,end}
  const span=period==='day'?1:period==='custom'?Math.max(1,Math.round((Date.parse(end)-Date.parse(from))/86400000)+1):Number(period)
  const to=period==='custom'?before:shiftDay(end,-span)
  const b:Filter={...q,period:'custom',start:period==='custom'?since:shiftDay(to,1-span),end:to}
  const current=select(lib,a),previous=select(lib,b)
  const one=metrics(current,lib),two=metrics(previous,lib)
  const normalized=(span:number,base:string)=>shiftDay(base,1-span)
  const compare=(day:string)=>{
    choose('custom');setSince(normalized(span,day));setBefore(day);setFrom(bounds(a).from);tell('')
  }
  function findPrevious(){
    const cutoff=bounds(a).from
    const list=select(lib,{...q,period:'all'}).filter(r=>dayOf(r.ts)<cutoff)
    if(!list.length){tell('在当前筛选条件下没有更早记录。');return}
    compare(dayOf(list[list.length-1].ts))
  }
  const ratio=(n:number|null,d:number)=>n!=null&&d?n/d:null
  const lines:[string,number|null,number|null,string,boolean?][]=[
    ['练习天数',one.days,two.days,'天'],['成交局数',one.traded,two.traded,'局'],['净盈亏',one.n?one.pnl:null,two.n?two.pnl:null,'U'],
    ['平均每局收益率',one.avgReturn,two.avgReturn,'%'],['成交局胜率',one.winRate,two.winRate,'%'],['盈亏比',one.payoff,two.payoff,''],
    ['平均亏幅',one.avgLossRate,two.avgLossRate,'%',true],['最大单局回撤',one.maxDD,two.maxDD,'%',true],
    ['浮亏加仓局占比',ratio(one.adverseRounds,one.addCoverage),ratio(two.adverseRounds,two.addCoverage),'%',true],
    ['计划执行遵守率',one.disciplined,two.disciplined,'%'],['平均风险倍数',one.avgR,two.avgR,'R'],
    ['亏损超预算占比',ratio(one.overRiskCount,one.planCoverage),ratio(two.overRiskCount,two.planCoverage),'%',true],
    ['计划外加仓占比',ratio(one.unplannedAddRounds,one.disciplineCoverage),ratio(two.unplannedAddRounds,two.disciplineCoverage),'%',true],
    ['专项核对符合率',ratio(one.met,one.checked),ratio(two.met,two.checked),'%']
  ]
  const val=(n:number|null,u:string)=>n==null?'—':u==='%'?pct(n,2):fmt(n)+' '+u
  return <>
    <section className="panel">
      <header className="wrap"><h3>两期对照</h3><div className="seg">{rangeOptions.slice(1).map(([key,label])=><button key={key} aria-pressed={period===key} onClick={()=>{
        if(key==='custom')compare(to)
        else if(key!=='all'){choose(key);tell('')}
      }}>{label}</button>)}</div></header>
      <div className="row wrap">本期
        {period==='custom'&&<input aria-label="本期起始" type="date" value={from} onChange={e=>setFrom(e.target.value)}/>}
        <input aria-label="本期截止" type="date" value={end} onChange={e=>setEnd(e.target.value)}/>
        {period==='custom'?<>对照期<input aria-label="对照期起始" type="date" value={since} onChange={e=>setSince(e.target.value)}/><input aria-label="对照期截止" type="date" value={before} onChange={e=>setBefore(e.target.value)}/></>:<small>对照前 {span} 个自然日</small>}
        <button disabled={!Number.isFinite(span)||!end} onClick={findPrevious}>找上个有记录的区间</button>
        <small>{message}</small>
      </div>
      {(!bounds(a).from||!b.start||!b.end||bounds(a).from>end||b.start>b.end)&&<p role="alert">请选择有效的两段日期。</p>}
      <div className="hub-table"><table><thead><tr><th>指标</th><th>本期　{bounds(a).from} 至 {end}</th><th>对照期　{b.start} 至 {b.end}</th><th>变化</th></tr></thead>
        <tbody>{lines.map(([label,n,m,unit,invert])=>{
          const delta=n==null||m==null?null:n-m
          return <tr key={label}><td>{label}</td><td>{val(n,unit)}</td><td>{val(m,unit)}</td>
            <td className={delta==null?'':tone(invert?-delta:delta)}>{delta==null?'—':unit==='%'?signed(delta*100)+' 个百分点':signed(delta)+' '+unit}</td></tr>
        })}</tbody></table></div>
      <small>本期 / 对照期样本　成交 {one.traded} / {two.traded}　有起始资金 {one.returnCoverage} / {two.returnCoverage}　有自评 {one.graded} / {two.graded}　有预算 {one.planCoverage} / {two.planCoverage}　可还原加仓 {one.addCoverage} / {two.addCoverage}　专项可核对 {one.checked} / {two.checked}</small>
    </section>
    <Practice rows={current} lib={lib} train={train} inspect={tag=>inspect(tag,a)}/>
    {!!current.length&&<Performance rows={current} lib={lib} openDay={openDay}/>}
  </>
}
