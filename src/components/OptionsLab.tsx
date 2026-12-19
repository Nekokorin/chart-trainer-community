import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_OPTION_PLAN, estimateOpeningFee, expiryPnl, expirySummary, isCall, isShort, modelPnl,
  openingCash, OptionPlan, OptionTrade, QuoteProvenance, readOptionPlans, SavedOptionPlan,
  scenarioGreeks, TRADE_NAMES, validateOptionPlan, writeOptionPlans,
} from '../lib/options'
import { formatOptionDuration, splitOptionDuration } from '../lib/optionDuration'
import OptionsQuotes from './OptionsQuotes'
import OptionsPayoffChart from './OptionsPayoffChart'
import './OptionsLab.css'

const money = (n: number, unit: string, signed = false) => `${signed && n > 0 ? '+' : ''}${Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: unit === 'BTC' ? 0 : 2, maximumFractionDigits: unit === 'BTC' ? 8 : 2 }) : n === Infinity || n === -Infinity ? '无上限' : '—'}${Number.isFinite(n) ? ` ${unit}` : ''}`
const usd = (n: number) => Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'
const when = (n: number) => new Date(n).toLocaleString('zh-CN', { hour12: false })
function NumberField({ label, value, onChange, unit, hint, min = 0, max, step = 'any' }: { label: string; value: number; onChange: (n: number) => void; unit: string; hint?: string; min?: number; max?: number; step?: number | 'any' }) {
  const id = useId()
  return <div className="opt-field"><label htmlFor={id}>{label}</label><div className="opt-input-wrap"><input id={id} type="number" min={min} max={max} step={step} inputMode={step === 1 ? 'numeric' : 'decimal'} value={Number.isFinite(value) ? value : ''} onChange={e => onChange(e.target.value.trim() === '' ? NaN : Number(e.target.value))} /><span>{unit}</span></div>{hint && <small>{hint}</small>}</div>
}

export default function OptionsLab({ onClose, embedded = false }: { onClose: () => void; embedded?: boolean }) {
  const [plan, setPlan] = useState<OptionPlan>({ ...DEFAULT_OPTION_PLAN })
  const [quote, setQuote] = useState<QuoteProvenance>()
  const [source, setSource] = useState<'manual' | 'deribit' | 'bybit'>('manual')
  const [early, setEarly] = useState(false)
  const [remaining, setRemaining] = useState(7)
  const [remainingDuration, setRemainingDuration] = useState(() => splitOptionDuration(7))
  const [price, setPrice] = useState(85000)
  const [duration, setDuration] = useState(() => splitOptionDuration(DEFAULT_OPTION_PLAN.days))
  const [saved, setSaved] = useState<SavedOptionPlan[]>([])
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState('BTC 期权方案')
  const [notice, setNotice] = useState('')
  const [savedId, setSavedId] = useState('')
  const closeRef = useRef<HTMLButtonElement>(null)
  const validDuration = Number.isInteger(duration.days) && duration.days >= 0 && Number.isInteger(duration.hours) && duration.hours >= 0 && duration.hours <= 23
  const errors = validateOptionPlan(plan)
  if (!Number.isFinite(price) || price < 0 || (plan.settlement === 'BTC' && price === 0)) errors.push('情景价格须为有效非负数；BTC 本位须大于 0。')
  if (!validDuration) errors.push('距到期请填写非负整数日，以及 0–23 的整数小时。')
  if (early && (!Number.isInteger(remainingDuration.days) || remainingDuration.days < 0 || !Number.isInteger(remainingDuration.hours) || remainingDuration.hours < 0 || remainingDuration.hours > 23 || !Number.isFinite(remaining) || remaining < 0 || remaining > plan.days)) errors.push('情景剩余时间须在 0 与距到期之间；小时填写 0–23 的整数。')
  const valid = errors.length === 0
  const summary = useMemo(() => validateOptionPlan(plan).length ? null : expirySummary(plan), [plan])
  const cash = valid ? openingCash(plan) : 0
  const result = valid ? early ? modelPnl(plan, price, remaining) : expiryPnl(plan, price) : NaN
  const greeks = valid && early ? scenarioGreeks(plan, price, remaining) : null
  const short = isShort(plan), call = isCall(plan)
  const unit = plan.settlement
  const priceUnit = unit === 'USDT' ? 'USDT' : 'USD'
  const venue = unit === 'USDT' ? 'Bybit' : 'Deribit'
  const example = !quote
  const scenarioPrices = valid ? [...new Set([plan.spot * 0.6, plan.spot * 0.8, plan.spot, plan.spot * 1.2, plan.strike, ...(plan.protect ? [plan.hedgeStrike] : [])])].sort((a, b) => a - b) : []

  useEffect(() => {
    let cancelled = false
    readOptionPlans().then(list => { if (!cancelled) { setSaved(list); setReady(true) } }).catch(() => { if (!cancelled) setNotice('历史方案读取失败。为避免覆盖，请关闭后重试；计算仍可使用。') })
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    return () => { cancelled = true; previous?.focus() }
  }, [])

  const change = <K extends keyof OptionPlan>(key: K, value: OptionPlan[K]) => {
    setPlan(p => ({ ...p, [key]: value }))
    if (!['fees', 'iv', 'hedgeIv'].includes(key)) setQuote(undefined)
    setNotice('')
  }
  const changeDuration = (part: 'days' | 'hours', value: number) => {
    const next = { ...duration, [part]: value }
    setDuration(next)
    change('days', next.days + next.hours / 24)
    const total = next.days + next.hours / 24
    if (Number.isFinite(total) && total >= 0 && remaining > total) setScenarioTime(total)
  }
  const setScenarioTime = (days: number) => { setRemaining(days); setRemainingDuration(splitOptionDuration(days)) }
  const changeRemaining = (part: 'days' | 'hours', value: number) => {
    const next = { ...remainingDuration, [part]: value }
    setRemainingDuration(next); setRemaining(next.days + next.hours / 24)
  }
  const applyPlan = (next: OptionPlan) => {
    setPlan({ ...next })
    setDuration(splitOptionDuration(next.days))
    setScenarioTime(Math.min(7, next.days))
  }
  const trade = (t: OptionTrade) => {
    setPlan(p => ({ ...p, trade: t, protect: t.startsWith('short') && p.protect, hedgeStrike: t.endsWith('call') ? p.strike + 4000 : Math.max(1, p.strike - 4000) }))
    setQuote(undefined)
  }
  const settlement = (s: OptionPlan['settlement']) => {
    if (s === unit) return
    // Preserve only contract shape; never silently convert one settlement product into the other.
    setPlan(p => ({ ...p, settlement: s, premium: NaN, hedgePremium: NaN, fees: 0 }))
    if (source !== 'manual') setSource(s === 'USDT' ? 'bybit' : 'deribit')
    setQuote(undefined); setNotice('已切换结算产品，请重新填写该产品的原生权利金或读取报价；原权利金和费用已清空。')
  }
  const changeSource = (next: typeof source) => {
    if (next === 'bybit' && unit !== 'USDT') settlement('USDT')
    if (next === 'deribit' && unit === 'USDT') settlement('USDC')
    setSource(next)
  }
  const save = async () => {
    if (!valid || !ready || saving || !name.trim()) return
    setSaving(true)
    const item: SavedOptionPlan = { id: crypto.randomUUID(), name: name.trim().slice(0, 80), savedAt: Date.now(), plan: { ...plan }, quote }
    const next = [item, ...saved].slice(0, 30)
    try { await writeOptionPlans(next); setSaved(next); setSavedId(item.id); setNotice('已保存到本机方案库。') }
    catch { setNotice('保存失败，请检查本地存储空间或权限。') }
    finally { setSaving(false) }
  }
  const restore = (id: string) => {
    setSavedId(id)
    const item = saved.find(x => x.id === id)
    if (!item) return
    // Saved quotes remain historic snapshots, never silently become live prices.
    applyPlan(item.plan); setQuote(item.quote); setPrice(item.plan.spot); setName(item.name); setEarly(false); setSource('manual')
    setNotice(`已恢复 ${when(item.savedAt)} 的历史方案；距到期与报价保留当时假设，请刷新后再用于当前研究。`)
  }
  const deleteSaved = async () => {
    if (!savedId || saving) return
    setSaving(true)
    const next = saved.filter(x => x.id !== savedId)
    try { await writeOptionPlans(next); setSaved(next); setSavedId(''); setNotice('已删除所选本地方案。') }
    catch { setNotice('删除失败，原方案仍保留。') }
    finally { setSaving(false) }
  }
  const exportPlan = () => {
    if (!valid || !summary) return
    const escape = (v: unknown) => `"${String(v).replace(/"/g, '""')}"`
    const rows: unknown[][] = [
      ['BTC 期权情景分析', name], ['方向', TRADE_NAMES[plan.trade]], ['结算币种', unit], ['名义数量 BTC', plan.quantity],
      [`参考价 ${priceUnit}`, plan.spot], [`行权价 ${priceUnit}`, plan.strike], ['每 1 BTC 权利金', plan.premium], [`保护行权价 ${priceUnit}`, plan.protect ? plan.hedgeStrike : '无'],
      ['保护权利金', plan.protect ? plan.hedgePremium : '无'], ['距到期（方案假设）', formatOptionDuration(plan.days)], ['总费用', plan.fees],
      ['开仓现金流', cash], ['最大到期盈利', summary.maxProfit], ['最大到期亏损', summary.maxLoss],
      ['到期回本价', summary.breakevens.join(' / ')], ['计算时点', early ? '提前平仓估算' : '到期结算'], ['情景剩余时间', formatOptionDuration(early ? remaining : 0)],
      ['主腿 IV %', plan.iv], ['保护腿 IV %', plan.hedgeIv],
      ['报价来源', quote ? `${quote.description} ${when(quote.timestamp)}` : '手动教学参数'],
      ['模型', 'B-S，r=0，无持有成本；不含远期基差和盘口价差；仅扣已填费用'],
      [`BTC 情景价格 ${priceUnit}`, `到期盈亏 ${unit}`, ...(early ? [`提前平仓估算 ${unit}`] : []), ...(unit === 'BTC' ? ['所选时点 BTC 净盈亏按情景价折合 USD（不含抵押币自身涨跌）'] : [])],
      ...scenarioPrices.map(s => [s, expiryPnl(plan, s), ...(early ? [modelPnl(plan, s, remaining)] : []), ...(unit === 'BTC' ? [(early ? modelPnl(plan, s, remaining) : expiryPnl(plan, s)) * s] : [])]),
    ]
    const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(escape).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `btc-options-${new Date().toISOString().slice(0, 10)}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <div className="opt-lab" role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : true} aria-labelledby="opt-title" onKeyDown={e => {
    e.stopPropagation()
    if (e.key === 'Escape') onClose()
    if (!embedded && e.key === 'Tab') {
      const items = e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, a[href]')
      const visible = Array.from(items).filter(x => x.getClientRects().length > 0)
      const first = visible[0], last = visible[visible.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus() }
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus() }
    }
  }}>
    <header className="opt-header"><div><span className="opt-eyebrow">BTC OPTIONS LAB</span><h2 id="opt-title">期权实验室</h2><p>从一笔期权，看懂成本、回本条件和风险。</p></div><div className="opt-header-actions"><span className="opt-badge">计算与研究</span><button onClick={exportPlan} disabled={!valid}>导出情景表</button><button ref={closeRef} onClick={onClose}>关闭</button></div></header>
    <div className="opt-scroll">
      <div className="opt-toolbar"><div className="opt-switch" role="group" aria-label="参数来源"><button aria-pressed={source === 'manual'} onClick={() => changeSource('manual')}>手动计算</button><button aria-pressed={source === 'bybit'} onClick={() => changeSource('bybit')}>Bybit 报价</button><button aria-pressed={source === 'deribit'} onClick={() => changeSource('deribit')}>Deribit 报价</button></div></div>
      {source !== 'manual' && <OptionsQuotes key={`${source}-${unit}-${plan.trade}-${plan.protect}`} provider={source} plan={plan} onApply={(p, q) => { applyPlan(p); setQuote(q); setPrice(p.spot); setNotice('已带入盘口、期限和 IV。计算数量未变，请核对到期日和费用。') }} />}
      <div className="opt-source-note">{example ? '手动 / 教学参数 · 不是实时行情' : <>{quote.description} · {when(quote.timestamp)}<br />{quote.instruments.join(' ＋ ')} · 到期 {when(quote.expiry)}</>}</div>
      <div className="opt-layout">
        <aside className="opt-card opt-form">
          <h3>构建这笔交易</h3>
          <div className="opt-trades" role="group" aria-label="交易方向">{(Object.keys(TRADE_NAMES) as OptionTrade[]).map(t => <button key={t} aria-pressed={plan.trade === t} onClick={() => trade(t)}>{TRADE_NAMES[t]}<small>{t.startsWith('short') ? '收取权利金' : '支付权利金'}</small></button>)}</div>
          <p className="opt-help">{short ? call ? '收取权利金，承担 BTC 上涨时的赔付义务。' : '收取权利金，承担 BTC 下跌时的赔付义务。' : call ? '支付权利金，期待 BTC 上涨覆盖成本。' : '支付权利金，期待 BTC 下跌覆盖成本。'}</p>
          <label className="opt-select-label">结算产品<select aria-label="结算产品" value={unit} onChange={e => settlement(e.target.value as OptionPlan['settlement'])}><option value="USDT">USDT 本位 · Bybit</option><option value="USDC">USDC 本位 · Deribit</option><option value="BTC">BTC 本位 · Deribit</option></select></label>
          <NumberField label="BTC 参考价" value={plan.spot} onChange={v => change('spot', v)} unit={priceUnit} hint="用于情景范围与开仓费估算，不会跟随主图回放。" />
          <NumberField label="行权价" value={plan.strike} onChange={v => change('strike', v)} unit={priceUnit} />
          <NumberField label="权利金报价" value={plan.premium} onChange={v => change('premium', v)} unit={unit} hint={`每 1 BTC 名义量的 ${unit} 报价`} />
          <NumberField label="BTC 名义数量" value={plan.quantity} onChange={v => change('quantity', v)} unit="BTC" />
          <p className="opt-muted">数量是合约对应的 BTC，不能当成投入本金。</p>
          <fieldset className="opt-duration"><legend>距到期</legend><div className="opt-pair"><NumberField label="天数" value={duration.days} onChange={v => changeDuration('days', v)} unit="日" step={1} /><NumberField label="小时" value={duration.hours} onChange={v => changeDuration('hours', v)} unit="小时" max={23} step={1} /></div><small>{validDuration ? formatOptionDuration(plan.days) : '请填写有效期限'} · 合约距离到期的时间。</small></fieldset>
          {short && <section className="opt-protection"><label className="opt-check"><input type="checkbox" checked={plan.protect} onChange={e => change('protect', e.target.checked)} /><span>加一份保护<small>买入更远行权价的同类期权</small></span></label>{plan.protect && <><NumberField label="保护行权价" value={plan.hedgeStrike} onChange={v => change('hedgeStrike', v)} unit={priceUnit} /><NumberField label="保护权利金" value={plan.hedgePremium} onChange={v => change('hedgePremium', v)} unit={unit} hint="同一到期日、同一数量、同一结算币种" /></>}</section>}
          <div className="opt-cash"><span>开仓{cash >= 0 ? '净收取' : '净支付'}（未扣费用）</span><strong>{valid ? money(Math.abs(cash), unit) : '—'}</strong></div>
          <details className="opt-details"><summary>费用与模型假设</summary><NumberField label="本次情景总费用" value={plan.fees} onChange={v => change('fees', v)} unit={unit} hint="填开仓费及该情景的平仓／交割费；只扣一次。" /><button disabled={!valid} onClick={() => { change('fees', estimateOpeningFee(plan)); setNotice(`已填 ${venue} ${unit === 'USDT' ? '普通用户 Taker ' : '标准'}开仓费估算；未包含平仓／交割费，也未应用 VIP 或组合优惠。`) }}>填入 {venue} {unit === 'USDT' ? 'Taker ' : '标准'}开仓费估算</button><p>B–S 简化模型：年化利率 0%、无持有成本。使用各腿 IV，不计远期基差、盘口价差及未填写费用。</p>{unit === 'USDT' && <p>Bybit 普通用户 Taker 开仓费：名义金额的 0.03%，每腿不超过权利金的 7%。交割费与合约及到期状态有关，请按平台实际规则补填。</p>}</details>
        </aside>
        <main className="opt-main">
          <section className="opt-card opt-overview"><div className="opt-section-head"><h3>{short && plan.protect ? call ? '卖 Call ＋ 更高 Call 保护' : '卖 Put ＋ 更低 Put 保护' : TRADE_NAMES[plan.trade]}</h3><span className="opt-badge">{plan.protect ? '双腿' : '单腿'} · {unit} 计价</span></div>
            <div className="opt-metrics"><div><span>到期最大盈利</span><strong className="opt-profit">{valid && summary ? money(summary.maxProfit, unit) : '—'}</strong><small>已扣所填费用</small></div><div><span>到期最大亏损</span><strong className="opt-loss">{valid && summary ? money(summary.maxLoss, unit) : '—'}</strong><small>{unit === 'BTC' ? '按 BTC 余额变化衡量' : '假设完整持有至到期'}</small></div><div><span>到期回本价</span><strong>{valid && summary ? summary.zeroRanges.length ? '存在零盈亏区间' : summary.breakevens.length ? summary.breakevens.map(usd).join(' / ') : '无回本价' : '—'}</strong><small>{priceUnit} / BTC · 已扣所填费用</small></div></div>
            <p className="opt-muted">{plan.fees === 0 ? '当前未计手续费，显示毛盈亏。' : `仅扣已填费用 ${money(plan.fees, unit)}；未填的平仓／交割费需另计。`}{summary && summary.bestPnl < 0 ? ' 当前参数在所有到期情景下均亏损。' : ''}{short && plan.protect && cash <= 0 ? ' 当前保护成本不低于卖出收入，请核对权利金。' : ''}</p>
          </section>
          {!valid && <div className="opt-error" role="alert">{errors.map((e, i) => <p key={i}>{e}</p>)}</div>}
          <section className="opt-card opt-analysis"><div className="opt-section-head"><div className="opt-switch" role="group" aria-label="计算时点"><button aria-pressed={!early} onClick={() => setEarly(false)}>到期盈亏</button><button aria-pressed={early} onClick={() => setEarly(true)}>提前平仓估算</button></div><span className="opt-muted">实线：到期{early ? ' · 虚线：提前平仓估算' : ''}</span></div>
            {valid && <OptionsPayoffChart plan={plan} price={price} remaining={remaining} early={early} onPrice={setPrice} />}
            <div className="opt-scenario-result" aria-live="polite"><div><span>{early ? '此情景下，提前平仓估算盈亏' : '此价格下，到期盈亏'}</span><strong className={result >= 0 ? 'opt-profit' : 'opt-loss'}>{money(result, unit, true)}</strong></div><div><small>BTC {usd(price)} {priceUnit} · {early ? `还剩 ${formatOptionDuration(remaining)}` : '到期结算'}</small>{unit === 'BTC' && valid && <p>约 {money(result * price, 'USD', true)}<small>仅将 BTC 净盈亏按情景价格折算</small></p>}</div></div>
            <div className="opt-scenario-controls"><NumberField label={early ? '假设 BTC 情景价格' : '假设 BTC 到期结算价'} value={price} onChange={setPrice} unit={priceUnit} /><input aria-label="情景价格滑块" type="range" min={Math.max(unit === 'BTC' ? 1 : 0, Number.isFinite(plan.spot) ? plan.spot * 0.4 : 1)} max={Math.max(Number.isFinite(plan.spot) ? plan.spot * 1.7 : 150000, Number.isFinite(price) ? price : 0)} step="100" value={Number.isFinite(price) ? price : 0} onChange={e => setPrice(Number(e.target.value))} /></div>
            {early && <><div className="opt-early-fields"><fieldset className="opt-duration"><legend>情景中还剩</legend><div className="opt-pair"><NumberField label="剩余天数" value={remainingDuration.days} onChange={v => changeRemaining('days', v)} unit="日" step={1} /><NumberField label="剩余小时" value={remainingDuration.hours} onChange={v => changeRemaining('hours', v)} unit="小时" max={23} step={1} /></div></fieldset><NumberField label="主腿 IV" value={plan.iv} onChange={v => change('iv', v)} unit="%" hint="假设那时的年化隐含波动率" />{plan.protect && <NumberField label="保护腿 IV" value={plan.hedgeIv} onChange={v => change('hedgeIv', v)} unit="%" />}</div><p className="opt-model-note">例如现在距到期 4 日 17 小时，模拟一天后就填「剩余 3 日 17 小时」。IV 可先沿用当前报价，再调整比较。模型估值不等于实际成交价，时间损耗、IV 下降及价差都可能影响盈亏。</p>{greeks && <div className="opt-greeks"><div><b>Delta</b><strong>{money(greeks.delta, unit, true)}</strong><small>BTC 每涨 1 {priceUnit}，组合估值约变化</small></div><div><b>Gamma</b><strong>{Number.isFinite(greeks.gamma) ? greeks.gamma.toPrecision(3) : '—'}</strong><small>BTC 每涨 1 {priceUnit}，Delta 约变化</small></div><div><b>Theta</b><strong>{money(greeks.theta, unit, true)}</strong><small>只过去一天，组合估值约变化</small></div><div><b>Vega</b><strong>{money(greeks.vega, unit, true)}</strong><small>各腿 IV 均升 1 个百分点，约变化</small></div></div>}</>}
          </section>
          <section className="opt-card opt-risk"><div><h3>{short ? '保证金与途中风险' : '成本与损失边界'}</h3><p>{short ? '最大亏损不等于保证金。平台保证金取决于账户模式、其他持仓和实时风险；这里不猜保证金或强平价。到期前可能因保证金不足被强平。' : `买方先支付权利金；期权归零时，损失为已付权利金加费用。${unit === 'BTC' ? '该边界以 BTC 为单位，折合美元还会受币价影响。' : ''}`}</p>{short && !plan.protect && call && unit !== 'BTC' && <p className="opt-loss">裸卖 Call 的理论美元亏损没有上限。</p>}{short && !call && !plan.protect && unit !== 'BTC' && <p>若为卖 Put 预留足额现金：行权价 × 数量 = {money(plan.strike * plan.quantity, unit)}。这只是资金预留参考，不是交易所最低保证金。</p>}{unit === 'BTC' && <p className="opt-loss">BTC 本位赔付 = 美元内在价值 ÷ 到期 BTC 价格。{short && !call ? '卖 Put 及 Put 价差的 BTC 赔付可随币价趋近 0 而无上限；美元价差宽度不能直接当 BTC 亏损上限。' : ''}未计抵押 BTC 自身涨跌。</p>}</div></section>
          <details className="opt-card opt-details" open><summary>用一句话理解这笔交易</summary><p>{short ? call ? `你收取权利金；到期高于 ${usd(plan.strike)} 时，开始产生看涨期权赔付。` : `你收取权利金；到期低于 ${usd(plan.strike)} 时，开始产生看跌期权赔付。` : call ? `你支付权利金；到期高于 ${usd(plan.strike)} 才有内在价值，继续上涨覆盖成本后才盈利。` : `你支付权利金；到期低于 ${usd(plan.strike)} 才有内在价值，继续下跌覆盖成本后才盈利。`}{plan.protect ? `买入的 ${usd(plan.hedgeStrike)} 保护腿在更远端抵消一部分赔付。` : ''}</p><p>这是欧式普通期权：看的是到期结算价格，中途触碰行权价不会自动决定最终盈亏。Bybit 与 Deribit 均按到期前 30 分钟的指数均价规则确定交割价，不是最后一笔现货价格。</p></details>
          {valid && <section className="opt-card"><div className="opt-section-head"><h3>如果 BTC 到了这些价格</h3><span className="opt-muted">{unit} · 已扣所填费用</span></div><div className="opt-table-scroll"><table aria-label="期权情景盈亏表"><thead><tr><th>BTC 价格 {priceUnit}</th><th>相对参考价</th><th>到期盈亏</th>{early && <th>提前平仓估算</th>}</tr></thead><tbody>{scenarioPrices.map(s => { const pnl = expiryPnl(plan, s); const model = early ? modelPnl(plan, s, remaining) : pnl; return <tr key={s} onClick={() => setPrice(s)}><td><button className="opt-price-link" onClick={() => setPrice(s)}>{usd(s)}</button></td><td>{((s / plan.spot - 1) * 100).toFixed(1)}%</td><td className={pnl >= 0 ? 'opt-profit' : 'opt-loss'}>{money(pnl, unit, true)}</td>{early && <td className={model >= 0 ? 'opt-profit' : 'opt-loss'}>{money(model, unit, true)}</td>}</tr> })}</tbody></table></div></section>}
        </main>
      </div>
      <section className="opt-card opt-save"><div><h3>本机方案库</h3><p>保存参数与报价快照，方便之后比较。最多保留最近 30 份。</p></div><div className="opt-save-actions"><input aria-label="方案名称" value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder="给这笔假设取个名字" /><button className="opt-primary" onClick={save} disabled={!valid || !ready || saving || !name.trim()}>保存方案</button><select aria-label="已保存方案" value={savedId} onChange={e => restore(e.target.value)} disabled={saving}><option value="">恢复已保存方案…</option>{saved.map(s => <option key={s.id} value={s.id}>{s.name} · {when(s.savedAt)}</option>)}</select><button onClick={deleteSaved} disabled={!savedId || saving}>删除所选</button></div></section>
      {notice && <div className="opt-notice" role="status">{notice}</div>}
      <footer className="opt-footer"><span>期权计算模块 · 公开行情只读 · 无交易下单</span><div><a href="https://www.bybit.com/en/help-center/article/Bybit-Option-Fees-Explained" target="_blank" rel="noreferrer">Bybit 费用规则</a><a href="https://support.deribit.com/hc/en-us/articles/31424932728093-Linear-USDC-Options" target="_blank" rel="noreferrer">USDC 合约说明</a><a href="https://support.deribit.com/hc/en-us/articles/31424939096093-Inverse-Options" target="_blank" rel="noreferrer">BTC 合约说明</a><a href="https://support.deribit.com/hc/en-us/articles/25944746248989-Fees" target="_blank" rel="noreferrer">费用规则</a></div></footer>
    </div>
  </div>
}
