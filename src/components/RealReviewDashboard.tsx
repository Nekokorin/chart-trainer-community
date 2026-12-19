import { useMemo, useState } from 'react'
import { isSettledReviewEntry, loadJournal } from '../lib/journal'
import { ChartPoint, rangeCutoff, reviewAnalytics } from '../lib/reviewAnalytics'
import { localDateInput, reviewChartWindow, reviewDateBounds } from '../lib/reviewChart'
import ReviewEquityChart from './ReviewEquityChart'

const BASE_KEY='chart-trainer-review-capital-v1'
function bases():Record<string,number>{try{const x=JSON.parse(localStorage.getItem(BASE_KEY)||'{}');return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}catch{return{}}}
const fmt=(v:number|null,suffix=' U')=>v==null?'—':`${v.toLocaleString('en-US',{maximumFractionDigits:2})}${suffix}`
type Metric='pnl'|'roi'|'capital'|'month'
const names:Record<Metric,string>={pnl:'累计盈亏',roi:'累计收益率',capital:'复盘资金',month:'月收益率'}
export default function RealReviewDashboard({revision=0}:{revision?:number}){
  const entries=useMemo(()=>loadJournal('real'),[revision]); const [account,setAccount]=useState('all'),[metric,setMetric]=useState<Metric>('pnl'),[range,setRange]=useState<0|1|3|12|'custom'>(0)
  const [capital,setCapital]=useState(()=>bases()),[draft,setDraft]=useState(''),[message,setMessage]=useState('')
  const now=useMemo(()=>Date.now(),[revision]), accountNames=[...new Set(entries.map(e=>e.account||'未标账户'))].sort()
  const scoped=useMemo(()=>account==='all'?entries:entries.filter(e=>(e.account||'未标账户')===account),[entries,account])
  const base=capital[account]>0?capital[account]:null
  const stats=useMemo(()=>reviewAnalytics(scoped,base,now),[scoped,base,now])
  const [custom,setCustom]=useState(()=>({from:localDateInput(stats.points[0]?.ts??now),to:localDateInput(now)}))
  const [dateDraft,setDateDraft]=useState(custom),[dateError,setDateError]=useState('')
  const bounds=range==='custom'?reviewDateBounds(custom.from,custom.to,now):null
  const requestedSince=bounds?.since??rangeCutoff(range==='custom'?0:range,now), requestedUntil=bounds?.until??now
  const startDate=new Date(requestedSince),endDate=new Date(requestedUntil)
  // Monthly comparisons select whole calendar months, with the current month ending at now.
  const since=metric==='month'&&requestedSince>0?new Date(startDate.getFullYear(),startDate.getMonth(),1).getTime():requestedSince
  const until=metric==='month'?Math.min(now,new Date(endDate.getFullYear(),endDate.getMonth()+1,1).getTime()-1):requestedUntil
  const inRange=stats.ordered.filter(e=>e.exitTs>=since&&e.exitTs<=until&&isSettledReviewEntry(e))
  const points:ChartPoint[]=useMemo(()=>metric==='month'
    ?stats.monthly.filter(p=>(since===0||p.ts>=since)&&p.ts<=until&&p.roi!=null).map(p=>({ts:p.ts,value:p.roi!,label:p.label}))
    :reviewChartWindow(stats.points.filter(p=>p[metric]!=null).map(p=>({ts:p.ts,value:p[metric]!})),since,until),[stats,metric,since,until])
  const displayedStart=Math.max(since,stats.points[0]?.ts??now)
  const applyDates=()=>{
    if(!reviewDateBounds(dateDraft.from,dateDraft.to,now)){setDateError('请选择有效的起止日期：开始不晚于结束，结束不晚于今天。');return}
    setCustom(dateDraft);setDateError('')
  }
  const changeDate=(field:'from'|'to',value:string)=>{
    let day=value
    if(metric==='month'&&value){const [y,m]=value.split('-').map(Number);day=field==='from'?`${value}-01`:localDateInput(Math.min(now,new Date(y,m,1).getTime()-1))}
    setDateDraft(v=>({...v,[field]:day}));setDateError('')
  }
  const saveCapital=()=>{
    const n=Number(draft); if(!draft.trim()||!Number.isFinite(n)||n<=0){setMessage('请输入大于 0 的起始资金。');return}
    const next={...capital,[account]:n};try{localStorage.setItem(BASE_KEY,JSON.stringify(next));setCapital(next);setMessage('已保存当前账户范围的复盘起始资金。')}catch{setMessage('保存失败，请检查本地存储。')}
  }
  const selectAccount=(value:string)=>{setAccount(value);setDraft(capital[value]?String(capital[value]):'');setMessage('')}
  return <div className="rr-overview-body">
    <section className="rr-dashboard-card">
      <div className="rr-dashboard-head"><div><h2>账户复盘概况</h2><p>按文件导入的已实现记录计算</p></div><label>账户范围<select aria-label="概况账户范围" value={account} onChange={e=>selectAccount(e.target.value)}><option value="all">全部账户</option>{accountNames.map(a=><option key={a} value={a}>{a}</option>)}</select></label></div>
      <div className="rr-big-metrics"><div><span>累计已实现盈亏</span><strong className={stats.pnl>=0?'up':'down'}>{fmt(stats.pnl)}</strong><small>已保存 {stats.ordered.length} 条已实现记录</small></div><div><span>累计收益率</span><strong className={stats.roi!=null&&stats.roi<0?'down':'up'}>{fmt(stats.roi,'%')}</strong><small>{base?'累计已实现盈亏 ÷ 起始资金':'设置复盘起始资金后计算'}</small></div></div>
      <div className="rr-small-metrics"><div><span>复盘资金</span><strong>{fmt(stats.capital)}</strong><small>起始资金 ＋ 累计已实现盈亏</small></div><div><span>本月收益率</span><strong>{fmt(stats.monthRoi,'%')}</strong><small>本月已实现盈亏 ÷ 月初复盘资金</small></div><div><span>历史最大回撤</span><strong>{fmt(stats.maxDrawdown,'%')}</strong><small>基于全部已导入记录的复盘资金</small></div><div><span>区间胜率</span><strong>{inRange.length?fmt(inRange.filter(e=>e.pnl>0).length/inRange.length*100,'%'):'—'}</strong><small>当前区间已结束 {inRange.length} 条</small></div></div>
      <details className="rr-capital-settings"><summary>设置复盘起始资金 {base?`（当前 ${fmt(base)}）`:'（收益率计算需要）'}</summary><p>填入当前账户范围在第一笔已导入交易之前的复盘资金。全部账户需填写合计资金。</p><div><input aria-label="复盘起始资金 USDT" type="number" min="0" step="any" placeholder={base?String(base):'例如 10000'} value={draft} onChange={e=>setDraft(e.target.value)}/><span>USDT</span><button onClick={saveCapital}>保存起始资金</button></div>{message&&<p role="status">{message}</p>}</details>
      <p className="rr-metric-note">这是已实现交易的复盘曲线，不是交易所完整账户资产。包含减仓已实现收益，未结束仓位不计入胜率。未计出入金、当前浮盈及未导入交易；费用沿用原记录，未收录的资金费等也未计入。新同步币本位成交按实现时价格折合 U；旧记录沿用原口径。当前持仓在独立页签查看。</p>
    </section>
    <section className="rr-dashboard-card rr-chart-card">
      <div className="rr-chart-heading"><h3>收益走势</h3><div className="rr-chart-tabs" role="group" aria-label="图表指标">{(['roi','capital','pnl','month'] as Metric[]).map(m=><button key={m} aria-pressed={metric===m} onClick={()=>{setMetric(m);setDateError('');setDateDraft(custom)}}>{names[m]}</button>)}</div></div>
      <div className="rr-chart-toolbar">
        <div className="rr-chart-ranges" role="group" aria-label="图表时间范围">{([[1,'近1月'],[3,'近3月'],[12,'近1年'],[0,'全部'],['custom','自定义']] as const).map(([n,label])=><button key={n} aria-pressed={range===n} onClick={()=>{setRange(n);setDateError('');if(n==='custom')setDateDraft(custom)}}>{label}</button>)}</div>
        <span className="rr-chart-period">{points.length?`${new Date(displayedStart).toLocaleDateString('zh-CN')} — ${new Date(until).toLocaleDateString('zh-CN')}`:'所选区间暂无数据'}</span>
      </div>
      {range==='custom'&&<div className="rr-chart-custom">
        <label>{metric==='month'?'开始月份':'开始日期'}<input aria-label={metric==='month'?'开始月份':'开始日期'} type={metric==='month'?'month':'date'} max={metric==='month'?localDateInput(now).slice(0,7):localDateInput(now)} value={metric==='month'?dateDraft.from.slice(0,7):dateDraft.from} onInput={e=>changeDate('from',e.currentTarget.value)}/></label>
        <label>{metric==='month'?'结束月份':'结束日期'}<input aria-label={metric==='month'?'结束月份':'结束日期'} type={metric==='month'?'month':'date'} max={metric==='month'?localDateInput(now).slice(0,7):localDateInput(now)} value={metric==='month'?dateDraft.to.slice(0,7):dateDraft.to} onInput={e=>changeDate('to',e.currentTarget.value)}/></label>
        <button onClick={applyDates}>应用区间</button>
        {dateError&&<span className="rr-chart-date-error" role="alert">{dateError}</span>}
      </div>}
      {!stats.ordered.length?<div className="rr-chart-empty">还没有实盘已实现记录，请先到「计划核对」导入文件。</div>:metric!=='pnl'&&!base?<div className="rr-chart-empty">先在上方设置复盘起始资金，才能计算{names[metric]}。累计盈亏可直接查看。</div>:<ReviewEquityChart key={`${account}-${metric}-${range}`} points={points} percent={metric==='roi'||metric==='month'} monthly={metric==='month'} includeZero={metric!=='capital'} title={names[metric]}/>}
      <p className="rr-metric-note rr-chart-note">{metric==='month'?'月收益率按所选自然月统计，本月截至当前。':'切换时间范围只改变显示区间，累计值仍从第一笔已导入记录计算。'} 移动查看，点击固定，再次点击或按 Esc 取消。已实现盈亏不含当前持仓浮盈。</p>
    </section>
  </div>
}
