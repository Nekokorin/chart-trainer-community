import { useEffect, useRef, useState } from 'react'
import { loadPositionSnapshots, parsePositionsCsv, POSITION_CSV_EXAMPLE, PositionSnapshot, positionPnlTotals, ReviewPosition, savePositionSnapshot } from '../lib/reviewPositions'

const REVIEW_SYNC_EVENT = 'snapshot-updated'

const fmt=(n:number|null,places=6)=>n==null?'—':n.toLocaleString('en-US',{maximumFractionDigits:places})
const date=(n:number)=>new Date(n).toLocaleString('zh-CN',{hour12:false})
const localTime=()=>{const d=new Date();d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16)}
export default function ReviewPositionsView({revision=0,importOnly=false,onOpenSync}:{revision?:number;importOnly?:boolean;onOpenSync?:()=>void}){
  const [snapshots,setSnapshots]=useState(()=>loadPositionSnapshots()),[filter,setFilter]=useState('all')
  const [error,setError]=useState(''),[notice,setNotice]=useState('')
  useEffect(()=>setSnapshots(loadPositionSnapshots()),[revision])
  const [csv,setCsv]=useState(''),[csvName,setCsvName]=useState(''),[csvTime,setCsvTime]=useState(localTime)
  const [preview,setPreview]=useState<PositionSnapshot|null>(null),[now,setNow]=useState(Date.now())
  const alive=useRef(true), fileSequence=useRef(0)
  useEffect(()=>{alive.current=true;const timer=setInterval(()=>setNow(Date.now()),30000);return()=>{alive.current=false;fileSequence.current++;clearInterval(timer)}},[])
  const shown=snapshots.filter(s=>filter==='all'||s.accountId===filter),count=shown.reduce((s,x)=>s+x.positions.length,0),totals=positionPnlTotals(shown)
  const template=()=>{const url=URL.createObjectURL(new Blob(['\uFEFF'+POSITION_CSV_EXAMPLE],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='持仓导入模板.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  const validateCsv=()=>{
    setError('');setNotice('');setPreview(null)
    try{
      const name=csvName.trim();if(!name)throw new Error('请填写 CSV 的账户名称。')
      const capturedAt=new Date(csvTime).getTime();if(!Number.isFinite(capturedAt)||capturedAt<=0||capturedAt>Date.now()+60000)throw new Error('请填写有效的持仓快照时间，不能晚于现在。')
      const {positions,excludedCount}=parsePositionsCsv(csv)
      if(positions.some(p=>p.openedAt!=null&&p.openedAt>capturedAt))throw new Error('开仓时间不能晚于持仓快照时间。')
      // CSV uses its own namespace, so an API snapshot is never overwritten by a name collision.
      setPreview({accountId:`csv:${name}`,accountName:name,exchange:'CSV',capturedAt,source:'csv',scope:'CSV 全量持仓快照',positions,excludedCount})
    }catch(e){setError(e instanceof Error?e.message:String(e))}
  }
  const commitCsv=()=>{if(!preview)return;try{setSnapshots(savePositionSnapshot(preview));window.dispatchEvent(new Event(REVIEW_SYNC_EVENT));setFilter(preview.accountId);setNotice(`已保存 ${preview.accountName} 的 ${preview.positions.length} 个持仓快照。`);setPreview(null)}catch(e){setError(e instanceof Error?e.message:String(e))}}
  const readFile=async(file?:File)=>{
    const seq=++fileSequence.current;setPreview(null);if(!file)return
    if(file.size>2_000_000){setError('文件大于 2 MB，请缩小后导入。');return}
    try{const text=await file.text();if(alive.current&&seq===fileSequence.current){setCsv(text);setError('');setNotice('文件已读取，请校验后导入。')}}catch{if(alive.current)setError('文件读取失败，请检查编码或粘贴 CSV 文本。')}
  }
  const table=(positions:ReviewPosition[])=><div className="rr-position-table-scroll"><table className="rr-table rr-position-table"><thead><tr><th>品种 / 方向</th><th>数量</th><th>开仓均价 / 标记价</th><th>未实现盈亏</th><th>杠杆 / 保证金模式</th><th>保证金</th><th>强平价</th><th>止损 / 止盈</th><th>开仓时间</th></tr></thead><tbody>{positions.map(p=><tr key={p.id}><td><b>{p.symbol}</b><small className={p.side==='long'?'up':'down'}>{p.side==='long'?'做多':'做空'}</small></td><td>{fmt(p.quantity)} {p.quantityUnit}</td><td>{fmt(p.entryPrice)}<small>标记 {fmt(p.markPrice)}</small></td><td className={p.unrealizedPnl!=null&&p.unrealizedPnl<0?'down':'up'}>{fmt(p.unrealizedPnl,8)} {p.pnlCurrency}</td><td>{p.leverage?`${fmt(p.leverage,2)}×`:'—'}<small>{p.marginMode==='isolated'?'逐仓':p.marginMode==='cross'?'全仓':p.marginMode}</small></td><td>{fmt(p.margin,8)} {p.pnlCurrency}</td><td>{fmt(p.liquidationPrice)}</td><td>{fmt(p.stopLoss)}<small>{fmt(p.takeProfit)}</small></td><td>{p.openedAt?date(p.openedAt):'—'}</td></tr>)}</tbody></table></div>
  if(importOnly)return <div className="rr-csv-import">    <section className="rr-dashboard-card"><details><summary>从 CSV 导入持仓</summary><p className="rr-metric-note">先下载模板，按列填写或粘贴数据。每份文件是一个账户的全量持仓快照，导入会替换该 CSV 账户的旧持仓。没有浮盈时留空，不会猜测。</p><div className="rr-csv-controls"><button onClick={template}>下载持仓模板</button><label>选择 CSV<input aria-label="持仓 CSV 文件" type="file" accept=".csv,text/csv" onChange={e=>readFile(e.target.files?.[0])}/></label><label>CSV 账户名称<input aria-label="CSV 持仓账户名称" maxLength={80} value={csvName} onChange={e=>{setCsvName(e.target.value);setPreview(null)}} placeholder="例如 币安持仓导出"/></label><label>快照时间（本地时区）<input aria-label="持仓快照时间" type="datetime-local" value={csvTime} onChange={e=>{setCsvTime(e.target.value);setPreview(null)}}/></label></div><textarea aria-label="持仓 CSV 内容" value={csv} onChange={e=>{fileSequence.current++;setCsv(e.target.value);setPreview(null)}} rows={5} placeholder="粘贴包含表头的 CSV 内容"/><button onClick={validateCsv} disabled={!csv.trim()}>校验 CSV</button>
      {preview&&<div className="rr-csv-preview"><p>{preview.accountName} · {date(preview.capturedAt)} · {preview.positions.length} 个持仓</p>{table(preview.positions)}<button className="rr-import-primary" onClick={commitCsv}>{preview.positions.length?'导入持仓快照':'导入空快照（清空该 CSV 账户持仓）'}</button></div>}</details></section>{error&&<p className="rr-error" role="alert">{error}</p>}{notice&&<p className="rr-success" role="status">{notice}</p>}</div>
  return <div className="rr-overview-body">
    <section className="rr-dashboard-card"><div className="rr-dashboard-head"><div><h2>当前持仓</h2><p>最近导入的快照 · 与平仓记录分开保存</p></div><label>持仓账户<select aria-label="持仓账户筛选" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">全部已导入账户</option>{snapshots.map(s=><option value={s.accountId} key={s.accountId}>{s.accountName} · {s.source==='api'?'API':'CSV'}</option>)}</select></label></div>
      <div className="rr-position-metrics"><div><span>持仓数量</span><strong>{count}</strong></div>{totals.map(t=><div key={t.currency}><span>未实现盈亏 · {t.currency}</span><strong className={t.value>=0?'up':'down'}>{fmt(t.value,8)}</strong>{t.missing>0&&<small>{t.missing} 个持仓缺少浮盈数据，未计入合计</small>}</div>)}</div>
      <p className="rr-metric-note">浮盈按原币种分别汇总，不混加 BTC、USDT、USDC；不会计入历史胜率或已实现收益曲线。「—」表示接口或 CSV 没有提供。快照不是实时推送，交易后请重新导入。</p>
      <div className="rr-position-fetch"><button onClick={onOpenSync}>导入持仓</button><span className="rr-metric-note">用 CSV 文件更新本地持仓快照。</span></div>
    </section>

    {!shown.length?<div className="rr-dashboard-card rr-chart-empty">请先导入 CSV 持仓快照。</div>:shown.map(s=><section key={s.accountId} className="rr-dashboard-card"><div className="rr-dashboard-head"><h3>{s.accountName} <small>{s.exchange} · {s.source.toUpperCase()}</small></h3><span className={now-s.capturedAt>300000?'rr-snapshot-old':'rr-metric-note'}>快照 {date(s.capturedAt)}{now-s.capturedAt>300000?' · 超过 5 分钟，请更新':''}</span></div><p className="rr-metric-note">{s.scope}</p>{s.positions.length?table(s.positions):<p className="rr-chart-empty">该快照中没有纳入复盘的持仓</p>}</section>)}
  </div>
}
