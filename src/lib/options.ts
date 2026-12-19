/** European BTC options. All premiums and fees use the selected settlement currency. */
export type OptionTrade = 'long-call' | 'long-put' | 'short-call' | 'short-put'
export type Settlement = 'USDC' | 'USDT' | 'BTC'
export interface OptionPlan {
  trade: OptionTrade
  settlement: Settlement
  spot: number
  strike: number
  premium: number
  quantity: number
  days: number
  protect: boolean
  hedgeStrike: number
  hedgePremium: number
  fees: number
  iv: number
  hedgeIv: number
}
export interface OptionLeg { type: 'call' | 'put'; side: 1 | -1; strike: number; premium: number; iv: number }
export const TRADE_NAMES: Record<OptionTrade, string> = {
  'long-call': '买看涨 Call', 'long-put': '买看跌 Put',
  'short-call': '卖看涨 Call', 'short-put': '卖看跌 Put',
}
export const DEFAULT_OPTION_PLAN: OptionPlan = {
  trade: 'short-put', settlement: 'USDC', spot: 85000, strike: 76000, premium: 500,
  quantity: 0.1, days: 30, protect: true, hedgeStrike: 72000, hedgePremium: 280,
  fees: 0, iv: 40, hedgeIv: 45,
}
export const isShort = (p: OptionPlan) => p.trade.startsWith('short')
export const isCall = (p: OptionPlan) => p.trade.endsWith('call')
export function validateOptionPlan(p: OptionPlan): string[] {
  const errors: string[] = []
  if (!Object.prototype.hasOwnProperty.call(TRADE_NAMES, p.trade) || !['USDC', 'USDT', 'BTC'].includes(p.settlement)) errors.push('请选择有效的交易方向和结算币种。')
  if (typeof p.protect !== 'boolean') errors.push('保护腿开关无效。')
  for (const [label, n] of [['BTC 参考价', p.spot], ['行权价', p.strike], ['BTC 名义数量', p.quantity]] as const) {
    if (!Number.isFinite(n) || n <= 0 || n > 1e9) errors.push(`${label}必须大于 0 且不超过十亿。`)
  }
  for (const [label, n] of [['权利金', p.premium], ['总费用', p.fees], ['距到期天数', p.days], ['隐含波动率', p.iv]] as const) {
    if (!Number.isFinite(n) || n < 0 || n > 1e9) errors.push(`${label}必须为 0 到十亿之间的数字。`)
  }
  if (p.protect) {
    if (!isShort(p)) errors.push('保护腿只用于卖方；请先选择卖看涨或卖看跌。')
    if (!Number.isFinite(p.hedgeStrike) || p.hedgeStrike <= 0 || p.hedgeStrike > 1e9 || (isCall(p) ? p.hedgeStrike <= p.strike : p.hedgeStrike >= p.strike)) {
      errors.push(isCall(p) ? '卖 Call 的保护行权价必须更高。' : '卖 Put 的保护行权价必须更低且大于 0。')
    }
    if (!Number.isFinite(p.hedgePremium) || p.hedgePremium < 0 || p.hedgePremium > 1e9 || !Number.isFinite(p.hedgeIv) || p.hedgeIv < 0 || p.hedgeIv > 1e9) errors.push('保护腿权利金和 IV 必须在 0 到十亿之间。')
  }
  return errors
}
export function optionLegs(p: OptionPlan): OptionLeg[] {
  const type = isCall(p) ? 'call' : 'put'
  const legs: OptionLeg[] = [{ type, side: isShort(p) ? -1 : 1, strike: p.strike, premium: p.premium, iv: p.iv }]
  if (p.protect && isShort(p)) legs.push({ type, side: 1, strike: p.hedgeStrike, premium: p.hedgePremium, iv: p.hedgeIv })
  return legs
}
export const intrinsic = (type: 'call' | 'put', spot: number, strike: number) => Math.max(0, type === 'call' ? spot - strike : strike - spot)
export function openingCash(p: OptionPlan): number {
  return -optionLegs(p).reduce((sum, leg) => sum + leg.side * leg.premium * p.quantity, 0)
}
export function expiryPnl(p: OptionPlan, price: number): number {
  if (!Number.isFinite(price) || price < 0 || (p.settlement === 'BTC' && price === 0)) return NaN
  const payout = optionLegs(p).reduce((sum, l) => sum + l.side * intrinsic(l.type, price, l.strike) * p.quantity, 0)
  return openingCash(p) - p.fees + payout / (p.settlement === 'BTC' ? price : 1)
}

/** Exact extrema and roots of piecewise a*S+b (linear), or a+b/S (inverse).
 * Inverse Put spreads have unbounded BTC loss as S→0; a USD strike width is NOT a BTC loss cap. */
export function expirySummary(p: OptionPlan) {
  const legs = optionLegs(p)
  const strikes = [...new Set(legs.map(l => l.strike))].sort((a, b) => a - b)
  const bounds = [0, ...strikes, Infinity]
  const cash = openingCash(p) - p.fees
  const values: number[] = []
  const breakevens: number[] = []
  const zeroRanges: [number, number][] = []
  for (let i = 0; i < bounds.length - 1; i++) {
    const lo = bounds[i], hi = bounds[i + 1]
    const sample = Number.isFinite(hi) ? (lo + hi) / 2 : lo + 1
    let a = 0, b = 0
    for (const l of legs) {
      if (l.type === 'call' && sample > l.strike) { a += l.side * p.quantity; b -= l.side * p.quantity * l.strike }
      if (l.type === 'put' && sample < l.strike) { a -= l.side * p.quantity; b += l.side * p.quantity * l.strike }
    }
    if (p.settlement !== 'BTC') b += cash
    else a += cash
    const limit = (s: number) => {
      if (p.settlement !== 'BTC') return Number.isFinite(s) ? a * s + b : a === 0 ? b : Math.sign(a) * Infinity
      return s === 0 ? b === 0 ? a : Math.sign(b) * Infinity : s === Infinity ? a : a + b / s
    }
    values.push(limit(lo), limit(hi))
    if (Math.abs(a) < 1e-12 && Math.abs(b) < 1e-12) zeroRanges.push([lo, hi])
    else if (Math.abs(a) > 1e-12) {
      const root = -b / a
      if (root >= lo && root <= hi && root >= 0 && (p.settlement !== 'BTC' || root > 0) && !breakevens.some(x => Math.abs(x - root) < 1e-6)) breakevens.push(root)
    }
  }
  const min = Math.min(...values), max = Math.max(...values)
  return { maxProfit: Math.max(0, max), maxLoss: Math.max(0, -min), bestPnl: max, worstPnl: min, breakevens, zeroRanges }
}

// Abramowitz & Stegun 7.1.26; absolute CDF error below 7.5e-8.
export function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x))
  const d = 0.3989422804014327 * Math.exp(-x * x / 2)
  const tail = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return x >= 0 ? 1 - tail : tail
}
/** B-S educational estimate, r=0, no carry. Price returned in USD per BTC. */
export function optionValue(type: 'call' | 'put', spot: number, strike: number, days: number, iv: number): number {
  if (spot === 0 || days <= 0 || iv <= 0) return intrinsic(type, spot, strike)
  const volT = iv / 100 * Math.sqrt(days / 365)
  const d1 = Math.log(spot / strike) / volT + volT / 2
  const d2 = d1 - volT
  return Math.max(0, type === 'call' ? spot * normalCdf(d1) - strike * normalCdf(d2) : strike * normalCdf(-d2) - spot * normalCdf(-d1))
}
export function modelPnl(p: OptionPlan, price: number, remainingDays: number): number {
  if (remainingDays === 0) return expiryPnl(p, price)
  if (price < 0 || (p.settlement === 'BTC' && price <= 0)) return NaN
  const value = optionLegs(p).reduce((sum, l) => sum + l.side * optionValue(l.type, price, l.strike, remainingDays, l.iv) * p.quantity, 0)
  return openingCash(p) - p.fees + value / (p.settlement === 'BTC' ? price : 1)
}
export function scenarioGreeks(p: OptionPlan, price: number, days: number) {
  if (price <= 0 || days <= 0) return null
  const h = Math.min(price / 2, Math.max(0.01, price * 0.0001))
  const base = modelPnl(p, price, days)
  return {
    delta: (modelPnl(p, price + h, days) - modelPnl(p, price - h, days)) / (2 * h),
    gamma: (modelPnl(p, price + h, days) - 2 * base + modelPnl(p, price - h, days)) / (h * h),
    theta: modelPnl(p, price, Math.max(0, days - 1)) - base,
    vega: modelPnl({ ...p, iv: p.iv + 1, hedgeIv: p.hedgeIv + 1 }, price, days) - base,
  }
}
/** Deribit standard / Bybit non-VIP taker opening fee only. Closing and delivery are manual. */
export function estimateOpeningFee(p: OptionPlan): number {
  const premiumCap = p.settlement === 'USDT' ? 0.07 : 0.125
  return optionLegs(p).reduce((sum, l) => sum + Math.min(0.0003 * (p.settlement === 'BTC' ? 1 : p.spot), l.premium * premiumCap) * p.quantity, 0)
}

export interface QuoteProvenance { instruments: string[]; timestamp: number; expiry: number; description: string }
export interface SavedOptionPlan { id: string; name: string; savedAt: number; plan: OptionPlan; quote?: QuoteProvenance }
const STORE_KEY = 'btc-options-plans-v1'
export function parseSavedPlans(value: unknown): SavedOptionPlan[] {
  if (!Array.isArray(value)) return []
  return value.filter((x): x is SavedOptionPlan => {
    if (!x || typeof x !== 'object' || typeof x.name !== 'string' || typeof x.id !== 'string' || !Number.isFinite(x.savedAt) || !x.plan) return false
    try { return validateOptionPlan(x.plan).length === 0 } catch { return false }
  }).slice(0, 30).map(x => ({ ...x, quote: x.quote && Array.isArray(x.quote.instruments) && x.quote.instruments.every(i => typeof i === 'string') && Number.isFinite(x.quote.timestamp) && Number.isFinite(x.quote.expiry) && typeof x.quote.description === 'string' ? x.quote : undefined }))
}
export async function readOptionPlans(): Promise<SavedOptionPlan[]> {
  const native = window.trainerNative?.storeGet
  if (native) return parseSavedPlans(await native(STORE_KEY))
  return parseSavedPlans(JSON.parse(localStorage.getItem(STORE_KEY) || '[]'))
}
export async function writeOptionPlans(plans: SavedOptionPlan[]): Promise<void> {
  const native = window.trainerNative?.storeSet
  if (native) await native(STORE_KEY, plans)
  else localStorage.setItem(STORE_KEY, JSON.stringify(plans))
}
