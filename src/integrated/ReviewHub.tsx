import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {dailySummary,dayOf,displayTime,type Plan} from '../lib/workspace'
import type {DrillIntent} from '../training/drills'
import {downloadText,emptyLibrary,errorText,exportLibrary,getMemo,importFile,readLibrary,type Library} from './archive'
import {fmt,initialFilter,metrics,niceRange,origin,pct,priorities,reviewFlags,risk,select,signed,tone,type Filter} from './analytics'
import {Costs,DailyTable,ExitPanel,Filters,Growth,Numbers,Performance,Practice} from './Dashboard'
import {adverseAddCount,type Round} from './reviewData.mjs'
import type {exitSummary} from './prices'
import type {TradeNote} from '../lib/notes'
import {reportNote,roundNote,type Link} from './reviewNote'
import RoundDetail from './RoundDetail'
import PlanAudit from './PlanAudit'
import Reports from './Reports'
import './integrated.css'

type Props={initial?:Link&{plan?:string};writeNote:(link:Link,create:()=>TradeNote)=>void;realId?:string;real:ReactNode;showReal:(id?:string)=>void;train:(intent:DrillIntent)=>void;onAi:()=>void;onPlan:(p?:Plan)=>void}
const tabs=['训练总览','逐局记录','训练进步','复盘报告','计划核对','实盘复盘','数据管理'] as const
type Tab=typeof tabs[number]
function DataSettings({lib,update,onPlanAudit}:{lib:Library;update:(lib:Library)=>void;onPlanAudit:()=>void}){
  const [status,tell]=useState('')
  const [busy,wait]=useState(false)
  const grouped=(name:string)=>lib.rows.filter(r=>lib.origins[r.id]===name).length
  async function load(file:File){
    wait(true);tell('')
    try{
        const result=await importFile(file)
        update(result.lib);tell(result.summary)
    }catch(e){tell(errorText(e))}finally{wait(false)}
  }
  return <>
    <section className="panel">
      <header className="wrap"><h3>训练档案</h3><small>独立存储 · 自动按完成时间、品种、周期和起止行情去重</small></header>
      <div className="hub-facts">{[
        ['已完成',lib.rows.length+' 局'],['本机双模式',grouped('本机')+' 局'],['文件导入',grouped('文件')+' 局'],['历史报告',lib.reports.length+' 份']
      ].map(([k,n])=><div key={k}><small>{k}</small><b>{n}</b></div>)}</div>
      <div className="row wrap"><label className="file-btn">导入训练 JSON / CSV<input type="file" aria-label="导入训练记录" disabled={busy} accept=".json,.csv" onChange={e=>{const file=e.target.files?.[0];if(file)void load(file);e.target.value=''}}/></label>
        <button onClick={()=>downloadText('交易助手-训练全库-'+dayOf()+'.json',exportLibrary(lib))}>导出训练全库</button>
      </div>
      <small>支持 KKING2020 战绩、裸 K 复盘档案和 V2 导出文件。完整 JSON 可补全 CSV 缺少的明细。导出含训练补记、已保存报告、双模式计划与画线，不含实盘和账户信息。</small>
      {(status||busy)&&<p role="status" className="practice-card">{busy?'正在处理…':status}</p>}
    </section>
    <div className="hub-grid">
      <section className="panel"><h3>备份与恢复</h3>
        <p>社区版使用独立的本地目录。首次打开没有个人记录。</p>
        <small>训练档案仅包含训练记录和报告。要备份笔记、图片、计划与其他设置，请先退出应用，再妥善保管整个数据目录。请勿公开分享个人备份。</small>
      </section>
      <section className="panel"><h3>其他数据</h3><p>实盘与训练各自统计，不合算收益。</p>
        <button onClick={onPlanAudit}>实盘文件导入与计划核对 →</button>
        <small>仅从你选择的文件导入。社区版不连接交易账户。</small>
      </section>
    </div>
  </>
}
function Records({lib,rows,q,update,open}:{lib:Library;rows:Round[];q:Filter;update:(p:Partial<Filter>)=>void;open:(r:Round)=>void}){
  const [limit,more]=useState(40)
  const [order,sort]=useState('新到旧')
  const full=useMemo(()=>select(lib,{...q,outcome:''}),[q,lib])
  const samples=useMemo(()=>priorities(full,lib),[full,lib])
  const ordered=useMemo(()=>[...rows].sort((a,b)=>order==='新到旧'?b.ts-a.ts:order==='旧到新'?a.ts-b.ts:order==='盈利优先'?b.pnl-a.pnl:order==='亏损优先'?a.pnl-b.pnl:(b.maxDD??-1)-(a.maxDD??-1)),[rows,order])
  const options=[...new Set(['已成交','赢','亏','观望','未成交','提前揭晓','浮亏加仓','待改进','已重练',...samples.map(s=>s.tag),q.outcome].filter(Boolean))]
  return <section className="panel">
    <header className="wrap"><h3>逐局记录 · {rows.length} 局</h3><div className="row wrap">
      <select aria-label="筛选结果或偏差" value={q.outcome} onChange={e=>update({outcome:e.target.value})}><option value="">全部结果</option>{options.map(s=><option key={s}>{s}</option>)}</select>
      <select aria-label="逐局排序" value={order} onChange={e=>sort(e.target.value)}>{['新到旧','旧到新','盈利优先','亏损优先','回撤优先'].map(s=><option key={s}>{s}</option>)}</select>
      <button disabled={!rows.length} onClick={()=>downloadText('交易助手-筛选-'+dayOf()+'.json',exportLibrary(lib,rows))}>导出筛选记录</button>
    </div></header>
    <div className="hub-table"><table><thead><tr>{['完成时间（UTC+8）','品种 / 周期','来源与专项','成交','净盈亏 U','最大回撤','R','浮亏加仓','执行与标记',''].map(s=><th key={s}>{s}</th>)}</tr></thead>
      <tbody>{ordered.slice(0,limit).map(r=>{
        const memo=getMemo(lib,r.id),flags=reviewFlags(r,memo)
        const v=lib.native[r.id]
        return <tr key={r.id} onClick={()=>open(r)}>
          <td>{displayTime(r.ts,true)}</td><td><b>{r.symbol}</b> · {r.interval}</td>
          <td>{origin(r,lib)}<small>{v?.focus} {v?.reattemptOf?'· 重练':''}</small></td>
          <td>{r.fills?r.fills+' 笔':r.reason||'未成交'}</td><td className={tone(r.pnl)}>{signed(r.pnl)}</td>
          <td>{pct(r.maxDD,2)}</td><td>{fmt(risk(r,memo))}</td><td>{fmt(adverseAddCount(r))}</td>
          <td>{r.peeked?'提前揭晓 · ':''}{memo.discipline||'未自评'}<small title={flags.join(' · ')}>{flags.slice(0,2).join(' · ')}</small></td>
          <td><button className="link" aria-label={'查看 '+r.symbol+' '+displayTime(r.ts,true)}>查看 →</button></td></tr>
      })}</tbody></table></div>
    {limit<rows.length&&<button onClick={()=>more(limit+40)}>继续显示</button>}
    <small>点击一行查看 K 线和成交。双模式按 15 分钟保存撮合流水，图表可切换至周线。待改进仅统计自评标记、可核对的超预算事件和强平。</small>
  </section>
}
export default function ReviewHub({initial,writeNote,realId,real,showReal,train,onAi,onPlan}:Props){
  const [lib,set]=useState(emptyLibrary)
  const [tab,show]=useState<Tab>(realId?'实盘复盘':initial?.plan?'计划核对':initial?.round?'逐局记录':initial?.report?'复盘报告':'训练总览')
  const [loading,wait]=useState(true)
  const [err,warn]=useState('')
  const [q,filter]=useState(initialFilter)
  const [selected,choose]=useState('')
  const [single,setSingle]=useState('')
  const [stats,remember]=useState<{key:string;data:Awaited<ReturnType<typeof exitSummary>>}>()
  const ref=useRef<HTMLDivElement>(null)
  const rows=useMemo(()=>select(lib,q),[lib,q])
  const key=rows.map(r=>r.id).join(';')
  const r=lib.rows.find(r=>r.id===selected)
  const one=lib.rows.find(r=>r.id===single)
  const daily=dailySummary()
  function refresh(){
    wait(true);warn('')
    readLibrary().then(next=>{
      set(next)
      if(initial?.round){
        const row=next.rows.find(r=>r.id===initial.round||next.native[r.id]?.id===initial.round)
        if(row)choose(row.id)
        else warn('未找到原训练，请先导入原训练档案。')
      }
      if(initial?.report&&!next.reports.find(r=>r.id===initial.report))warn('未找到此份报告，请检查训练档案。')
    }).catch(e=>warn(errorText(e))).finally(()=>wait(false))
  }
  useEffect(refresh,[])
  useEffect(()=>{ref.current?.scrollTo(0,0)},[tab,selected])
  function update(p:Partial<Filter>){filter(prev=>({...prev,...p}))}
  function go(next:Tab){
    choose('');setSingle('');show(next)
    if(next==='实盘复盘')showReal(undefined)
  }
  function inspectGrowth(outcome:string,period?:Filter){update({...period,outcome});go('逐局记录')}
  function open(r:Round){setSingle('');show('逐局记录');choose(r.id)}
  const inspect=(outcome:string)=>{update({outcome});go('逐局记录')}
  const openDay=(day:string)=>{update({period:'day',end:day});go('逐局记录')}
  const controls=tab!=='计划核对'&&tab!=='数据管理'&&tab!=='实盘复盘'&&!r&&!one
  return <div className="review-hub">
    <div className="v2 hub-tabs"><nav aria-label="复盘分区">{tabs.map(label=><button aria-pressed={tab===label} key={label} onClick={()=>go(label)}>{label}</button>)}</nav>
      <small>{tab==='实盘复盘'||tab==='计划核对'?'实盘档案 · 独立统计':'今日训练 '+daily.done+' / '+daily.goal+' 局'}</small>
    </div>
    {tab==='实盘复盘'?real:<div className="v2 hub-body" ref={ref}>
      {loading?<div className="hub-empty">正在读取本机复盘库…</div>:<div className="hub-stack hub-inner">
        {err&&<div role="alert">{err} <button onClick={refresh}>重新读取</button></div>}
        {controls&&<Filters lib={lib} q={q} update={update} comparison={tab==='训练进步'}/>}
        {controls&&tab!=='训练进步'&&!rows.length&&<section className="panel hub-empty"><h3>{lib.rows.length?'当前筛选下没有训练':'从第一局训练开始'}</h3><p>{lib.rows.length?'可重置时间和结果条件。':'完成双模式练习后会自动进入复盘库，也可直接导入历史战绩。'}</p><div className="row">{lib.rows.length?<button onClick={()=>filter(initialFilter())}>显示全部</button>:<button className="solid" onClick={()=>train({mode:'free',focus:'自由观察'})}>开始盘感训练</button>}<button onClick={()=>go('数据管理')}>管理档案</button></div></section>}
        {tab==='训练总览'&&!!rows.length&&<>
          <div className="spread wrap"><h3>{niceRange(q)}　<span className="sub">共 {metrics(rows,lib).days} 个训练日</span></h3><div className="row"><button className="link" onClick={()=>inspect('待改进')}>待改进样本 →</button><button className="link" onClick={()=>go('复盘报告')}>生成复盘 →</button></div></div>
          <Numbers rows={rows} lib={lib}/><Performance rows={rows} lib={lib} openDay={openDay}/>
          <Practice rows={rows} lib={lib} train={train} inspect={inspect}/>
          {q.period==='day'&&<ExitPanel rows={rows} changed={s=>remember({key,data:s})}/>}
          <DailyTable rows={rows} lib={lib} openDay={day=>{update({period:'day',end:day});ref.current?.scrollTo(0,0)}}/>
          <Costs rows={rows} lib={lib}/>
        </>}
        {tab==='逐局记录'&&(r?<RoundDetail write={()=>writeNote({round:r.id},()=>roundNote(lib,r))} key={r.id} r={r} lib={lib} update={set} back={()=>choose('')} train={train} report={()=>{show('复盘报告');setSingle(r.id);choose('')}}/>:<Records lib={lib} rows={rows} q={q} update={update} open={open}/>)}
        {tab==='训练进步'&&<Growth lib={lib} q={q} train={train} inspect={inspectGrowth} openDay={openDay}/>}
        {tab==='复盘报告'&&<Reports initial={initial?.report} write={report=>writeNote({report:report.id},()=>reportNote(report))} lib={lib} rows={one?[one]:rows} single={one} set={set} q={q} stats={!one&&stats?.key===key?stats.data:undefined} open={open} train={train} onAi={onAi} all={()=>setSingle('')}/>}
        {tab==='计划核对'&&<PlanAudit initial={initial?.plan} onPlan={onPlan} onAi={onAi} onReal={id=>{showReal(id);show('实盘复盘')}}/>}
        {tab==='数据管理'&&<DataSettings lib={lib} update={set} onPlanAudit={()=>go('计划核对')}/>}
      </div>}
    </div>}
  </div>
}
