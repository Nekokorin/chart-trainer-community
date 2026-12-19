import { useId } from 'react'
import { expiryPnl, modelPnl, OptionPlan } from '../lib/options'

export default function OptionsPayoffChart({ plan, price, remaining, early, onPrice }: { plan: OptionPlan; price: number; remaining: number; early: boolean; onPrice: (p: number) => void }) {
  const id = useId().replace(/:/g, '')
  const width = 880, height = 280, left = 70, right = 24, top = 22, bottom = 42
  const lo = Math.max(plan.settlement === 'BTC' ? 1 : 0, Math.min(plan.spot * 0.5, plan.strike * 0.75, price * 0.9, plan.protect ? plan.hedgeStrike * 0.75 : Infinity))
  const hi = Math.max(plan.spot * 1.5, plan.strike * 1.2, price * 1.1, plan.protect ? plan.hedgeStrike * 1.2 : 0)
  const prices = [...new Set([...Array.from({ length: 141 }, (_, i) => lo + (hi - lo) * i / 140), plan.strike, ...(plan.protect ? [plan.hedgeStrike] : [])])].filter(s => s >= lo && s <= hi).sort((a, b) => a - b)
  const expiry = prices.map(s => expiryPnl(plan, s)), model = prices.map(s => modelPnl(plan, s, remaining))
  const all = [0, ...expiry, ...(early ? model : [])]
  const low = Math.min(...all), high = Math.max(...all), pad = Math.max((high - low) * 0.14, plan.settlement === 'BTC' ? 0.00001 : 1)
  const yMin = low - pad, yMax = high + pad
  const x = (s: number) => left + (s - lo) / (hi - lo) * (width - left - right)
  const y = (n: number) => top + (yMax - n) / (yMax - yMin) * (height - top - bottom)
  const points = (values: number[]) => values.map((v, i) => `${x(prices[i]).toFixed(2)},${y(v).toFixed(2)}`).join(' ')
  const compact = (v: number) => plan.settlement === 'BTC' ? v.toFixed(4) : v.toLocaleString('en-US', { maximumFractionDigits: 0 })
  const current = early ? modelPnl(plan, price, remaining) : expiryPnl(plan, price)
  return <svg className="opt-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`盈亏曲线：横轴 BTC 价格（${plan.settlement === 'USDT' ? 'USDT' : 'USD'}），纵轴结算币种盈亏；可点击曲线区域选择情景价格`} onClick={e => {
    const rect = e.currentTarget.getBoundingClientRect()
    const vx = (e.clientX - rect.left) / rect.width * width
    if (vx >= left && vx <= width - right) onPrice(Math.round(lo + (vx - left) / (width - left - right) * (hi - lo)))
  }}>
    <defs><clipPath id={`${id}-profit`}><rect x={left} y={top} width={width - left - right} height={Math.max(0, y(0) - top)} /></clipPath><clipPath id={`${id}-loss`}><rect x={left} y={y(0)} width={width - left - right} height={height - bottom - y(0)} /></clipPath></defs>
    {Array.from({ length: 5 }, (_, i) => { const v = yMin + (yMax - yMin) * i / 4; return <g key={i}><line className="opt-grid" x1={left} y1={y(v)} x2={width - right} y2={y(v)} /><text x={left - 10} y={y(v) + 4} textAnchor="end">{compact(v)}</text></g> })}
    {Array.from({ length: 6 }, (_, i) => { const v = lo + (hi - lo) * i / 5; return <text key={i} x={x(v)} y={height - 17} textAnchor="middle">{Math.round(v).toLocaleString()}</text> })}
    <line className="opt-zero" x1={left} y1={y(0)} x2={width - right} y2={y(0)} />
    <line className="opt-strike" x1={x(plan.strike)} y1={top} x2={x(plan.strike)} y2={height - bottom} />
    <text x={x(plan.strike)} y={13} textAnchor="middle">行权价 {plan.strike.toLocaleString()}</text>
    <polyline className="opt-payoff-profit" clipPath={`url(#${id}-profit)`} points={points(expiry)} />
    <polyline className="opt-payoff-loss" clipPath={`url(#${id}-loss)`} points={points(expiry)} />
    {early && <polyline className="opt-payoff-model" points={points(model)} />}
    <line className="opt-selected" x1={x(price)} y1={top} x2={x(price)} y2={height - bottom} />
    <circle cx={x(price)} cy={y(current)} r={5} fill={early ? 'var(--ai)' : current >= 0 ? 'var(--up)' : 'var(--down)'} />
    <text x={left} y={13}>{plan.settlement}</text>
  </svg>
}
