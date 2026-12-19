import { useEffect, useRef, useState } from 'react'
import { DeribitBook, DeribitInstrument, loadOptionBook, loadOptionInstruments, planFromBooks } from '../lib/deribitOptions'
import { estimateOpeningFee, isCall, OptionPlan, QuoteProvenance } from '../lib/options'
import { formatOptionDuration } from '../lib/optionDuration'
import { BybitBook, BybitInstrument, bybitPlanFromBooks, loadBybitBook, loadBybitInstruments } from '../lib/bybitOptions'

const fmt = (v: number | null | undefined) => v != null && Number.isFinite(v) && v > 0 ? v.toLocaleString('en-US', { maximumFractionDigits: 8 }) : '—'
const date = (v: number) => new Date(v).toLocaleString('zh-CN', { hour12: false })
export default function OptionsQuotes({ plan, provider = 'deribit', onApply }: { plan: OptionPlan; provider?: 'deribit' | 'bybit'; onApply: (p: OptionPlan, q: QuoteProvenance) => void }) {
  const venue = provider === 'bybit' ? 'Bybit' : 'Deribit'
  const [instruments, setInstruments] = useState<DeribitInstrument[]>([])
  const [expiry, setExpiry] = useState(0)
  const [name, setName] = useState('')
  const [hedgeName, setHedgeName] = useState('')
  const [books, setBooks] = useState<DeribitBook[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fee, setFee] = useState(true)
  const [now, setNow] = useState(Date.now())
  const request = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const expires = [...new Set(instruments.map(i => i.expiration_timestamp))]
  const choices = instruments.filter(i => i.expiration_timestamp === expiry && i.option_type === (isCall(plan) ? 'call' : 'put'))
  const selected = instruments.find(i => i.instrument_name === name)
  const hedges = choices.filter(i => selected && (isCall(plan) ? i.strike > selected.strike : i.strike < selected.strike))
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => { clearInterval(id); request.current?.abort(); generation.current++ }
  }, [])
  const resetBooks = () => { generation.current++; request.current?.abort(); setBooks([]); setError(''); setBusy(false) }
  const catalog = async () => {
    resetBooks()
    const seq = ++generation.current
    const controller = new AbortController(); request.current = controller
    setBusy(true)
    try {
      if (provider === 'bybit' && plan.settlement !== 'USDT') throw new Error('Bybit 报价请选择 USDT 结算产品。')
      const data = await (provider === 'bybit' ? loadBybitInstruments(controller.signal) : loadOptionInstruments(plan.settlement, controller.signal))
      if (generation.current !== seq) return
      if (!data.length) throw new Error('没有可用的 BTC 期权，请稍后重试。')
      const target = Date.now() + (Number.isFinite(plan.days) ? plan.days : 30) * 86400000
      const exp = data.reduce((best, i) => Math.abs(i.expiration_timestamp - target) < Math.abs(best - target) ? i.expiration_timestamp : best, data[0].expiration_timestamp)
      setInstruments(data); setExpiry(exp)
      const matching = data.filter(i => i.expiration_timestamp === exp && i.option_type === (isCall(plan) ? 'call' : 'put'))
      const main = matching.reduce<DeribitInstrument | undefined>((best, i) => !best || Math.abs(i.strike - plan.strike) < Math.abs(best.strike - plan.strike) ? i : best, undefined)
      setName(main?.instrument_name ?? '')
      const hed = matching.filter(i => main && (isCall(plan) ? i.strike > main.strike : i.strike < main.strike)).reduce<DeribitInstrument | undefined>((best, i) => !best || Math.abs(i.strike - plan.hedgeStrike) < Math.abs(best.strike - plan.hedgeStrike) ? i : best, undefined)
      setHedgeName(hed?.instrument_name ?? '')
    } catch (e) { if (generation.current === seq) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (generation.current === seq) setBusy(false) }
  }
  const refresh = async () => {
    resetBooks()
    const seq = ++generation.current
    const controller = new AbortController(); request.current = controller; setBusy(true)
    try {
      const loadBook = provider === 'bybit' ? loadBybitBook : loadOptionBook
      const data = await Promise.all([loadBook(name, controller.signal), ...(plan.protect ? [loadBook(hedgeName, controller.signal)] : [])])
      if (generation.current === seq) { setBooks(data); setNow(Date.now()) }
    } catch (e) { if (generation.current === seq) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (generation.current === seq) setBusy(false) }
  }
  const apply = () => {
    try {
      if (!selected || !books[0]) throw new Error('请先读取盘口。')
      const hedge = instruments.find(i => i.instrument_name === hedgeName)
      const protection = plan.protect && hedge && books[1] ? { instrument: hedge, book: books[1] } : undefined
      const result = provider === 'bybit'
        ? bybitPlanFromBooks(plan, selected as BybitInstrument, books[0] as BybitBook, protection as { instrument: BybitInstrument; book: BybitBook } | undefined)
        : planFromBooks(plan, selected, books[0], protection)
      if (fee) result.plan.fees = estimateOpeningFee(result.plan)
      result.quote.description += fee ? ` · 已估算${provider === 'bybit' ? '普通用户 Taker ' : '标准'}开仓费；平仓/交割费未计` : ' · 未计手续费'
      onApply(result.plan, result.quote)
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }
  const stale = books.some(b => now - b.timestamp > 60000)
  return <section className="opt-card opt-quotes" aria-label={`${venue} 公开报价`}>
    <div className="opt-section-head"><div><h3>{venue} 公开报价</h3><p>仅 BTC · {plan.settlement} 结算 · 不需要 API Key</p></div><button disabled={busy} onClick={catalog}>{busy ? '读取中…' : instruments.length ? '更新合约列表' : '读取合约列表'}</button></div>
    {!!instruments.length && <>
      <div className="opt-quote-fields">
        <label>到期日（本地时间）<select aria-label="报价到期日" value={expiry} onChange={e => { resetBooks(); setExpiry(Number(e.target.value)); setName(''); setHedgeName('') }}>{expires.map(x => <option key={x} value={x}>{date(x)} · {formatOptionDuration(Math.max(0, (x - now) / 86400000))}</option>)}</select></label>
        <label>主腿行权价<select aria-label="报价主腿" value={name} onChange={e => { resetBooks(); setName(e.target.value); setHedgeName('') }}><option value="">选择合约</option>{choices.map(i => <option key={i.instrument_name} value={i.instrument_name}>{i.strike.toLocaleString()} · {i.option_type === 'call' ? 'Call' : 'Put'}</option>)}</select></label>
        {plan.protect && <label>保护腿行权价<select aria-label="报价保护腿" value={hedgeName} onChange={e => { resetBooks(); setHedgeName(e.target.value) }}><option value="">选择保护合约</option>{hedges.map(i => <option key={i.instrument_name} value={i.instrument_name}>{i.strike.toLocaleString()}</option>)}</select></label>}
        <button onClick={refresh} disabled={busy || !name || (plan.protect && !hedgeName)}>刷新盘口</button>
      </div>
      {selected && <p className="opt-muted">数量按 BTC 名义量 · 最小数量 {selected.min_trade_amount} BTC{provider === 'bybit' && ` · 步长 ${(selected as BybitInstrument).quantity_step} BTC`} · 当前计算数量 {fmt(plan.quantity)} BTC</p>}
    </>}
    {!!books.length && <>
      <div className="opt-table-scroll"><table><thead><tr><th>合约</th><th>买一／深度 BTC</th><th>卖一／深度 BTC</th><th>标记价（不可直接成交）</th><th>标记 IV</th></tr></thead><tbody>{books.map(b => <tr key={b.instrument_name}><td>{b.instrument_name}</td><td>{fmt(b.best_bid_price)} / {fmt(b.best_bid_amount)}</td><td>{fmt(b.best_ask_price)} / {fmt(b.best_ask_amount)}</td><td>{fmt(b.mark_price)}</td><td>{Number.isFinite(b.mark_iv) ? b.mark_iv.toFixed(2) + '%' : '—'}</td></tr>)}</tbody></table></div>
      <div className="opt-quote-footer"><span className={stale ? 'opt-loss' : 'opt-muted'}>快照 {date(Math.min(...books.map(b => b.timestamp)))} · {stale ? '已过期，请刷新' : `${Math.max(0, Math.floor((now - Math.min(...books.map(b => b.timestamp))) / 1000))} 秒前`}</span><button className="opt-primary" onClick={apply} disabled={stale || busy}>带入计算器</button></div>
      <label className="opt-check"><input type="checkbox" checked={fee} onChange={e => setFee(e.target.checked)} />估算{provider === 'bybit' ? '普通用户 Taker ' : '标准'}开仓手续费（不含平仓／交割费用）</label>
    </>}
    {error && <p className="opt-error" role="alert">{error} 可继续使用手动参数计算。</p>}
    <p className="opt-muted">买入取卖一，卖出取买一；标记价只作参考。两腿报价不保证同时成交，盘口超过 60 秒或最优档数量不足时不能直接带入。</p>
    {provider === 'bybit' && <p className="opt-muted">权利金单位为 USDT／每 1 BTC。带入报价对应的 IV（缺失时用标记 IV）；提前平仓时可自行调整未来 IV。开仓费按 0.03% 名义金额、权利金 7% 上限估算，未应用 VIP 优惠。</p>}
  </section>
}
