import { isCall, isShort, OptionPlan, QuoteProvenance, Settlement } from './options'

export interface DeribitInstrument {
  instrument_name: string; kind: string; base_currency: string; quote_currency: string
  settlement_currency: string; option_type: 'call' | 'put'; strike: number
  expiration_timestamp: number; contract_size: number; min_trade_amount: number; is_active: boolean
}
export interface DeribitBook {
  instrument_name: string; timestamp: number; state: string
  best_bid_price: number | null; best_bid_amount: number; best_ask_price: number | null; best_ask_amount: number
  mark_price: number; mark_iv: number; index_price: number; bids: number[][]; asks: number[][]
}
const API = 'https://www.deribit.com/api/v2/public/'
export async function deribitGet<T>(method: 'get_instruments' | 'get_order_book', params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const url = `${API}${method}?${new URLSearchParams(params)}`
  const native = typeof window !== 'undefined' && window.trainerNative?.fetchJson
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    const result = await Promise.race([
      native ? native(url) : fetch(url, { cache: 'no-store', signal: signal ?? AbortSignal.timeout(12000) }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Deribit 请求超时，请检查网络后重试。')), 15000)
        abort = () => reject(new Error('请求已取消'))
        if (signal?.aborted) abort()
        else signal?.addEventListener('abort', abort, { once: true })
      }),
    ]) as { error?: { message?: string }; result?: T; testnet?: boolean }
    if (result.error) throw new Error(result.error.message || 'Deribit 返回错误')
    if (result.testnet === true || result.result == null) throw new Error('Deribit 返回了无效行情。')
    return result.result
  } finally { clearTimeout(timer); if (abort) signal?.removeEventListener('abort', abort) }
}
export async function loadOptionInstruments(settlement: Settlement, signal?: AbortSignal) {
  if (settlement === 'USDT') throw new Error('Deribit 报价入口仅支持 USDC 和 BTC，请使用 Bybit 报价读取 USDT 期权。')
  const data = await deribitGet<DeribitInstrument[]>('get_instruments', { currency: settlement === 'BTC' ? 'BTC' : 'USDC', kind: 'option', expired: 'false' }, signal)
  if (!Array.isArray(data)) throw new Error('合约列表格式异常。')
  return data.filter(x => x.base_currency === 'BTC' && x.kind === 'option' && x.is_active && x.settlement_currency === settlement && x.quote_currency === settlement && x.contract_size === 1 && Number.isFinite(x.strike) && x.strike > 0 && x.expiration_timestamp > Date.now())
    .sort((a, b) => a.expiration_timestamp - b.expiration_timestamp || a.strike - b.strike)
}
export const loadOptionBook = (name: string, signal?: AbortSignal) => deribitGet<DeribitBook>('get_order_book', { instrument_name: name, depth: '5' }, signal)
/** Fail closed on absent/old quotes: mark is never substituted for an executable side. */
export function openingQuote(book: DeribitBook, side: 'buy' | 'sell', quantity: number, now = Date.now()): number {
  if (book.state !== 'open') throw new Error('合约当前不在交易状态。')
  if (!Number.isFinite(book.timestamp) || now - book.timestamp > 60000 || book.timestamp - now > 10000) throw new Error('盘口已超过 60 秒或时间异常，请刷新。')
  const price = side === 'buy' ? book.best_ask_price : book.best_bid_price
  const amount = side === 'buy' ? book.best_ask_amount : book.best_bid_amount
  if (price == null || !Number.isFinite(price) || price <= 0 || !Number.isFinite(amount) || amount <= 0) throw new Error('所需方向没有有效报价，不能用标记价代替。')
  if (!Number.isFinite(quantity) || quantity <= 0 || amount + 1e-9 < quantity) throw new Error('名义数量超过最优档深度，请缩小数量或手动填写预期成交价。')
  return price
}
export function planFromBooks(plan: OptionPlan, instrument: DeribitInstrument, book: DeribitBook, hedge?: { instrument: DeribitInstrument; book: DeribitBook }, now = Date.now()): { plan: OptionPlan; quote: QuoteProvenance } {
  const validate = (i: DeribitInstrument, b: DeribitBook) => {
    if (i.instrument_name !== b.instrument_name || i.base_currency !== 'BTC' || i.settlement_currency !== plan.settlement || i.quote_currency !== plan.settlement || i.contract_size !== 1 || i.option_type !== (isCall(plan) ? 'call' : 'put') || !i.is_active || i.expiration_timestamp <= now) throw new Error('合约方向、结算币种或到期日不匹配。')
    if (!Number.isFinite(i.min_trade_amount) || i.min_trade_amount <= 0 || plan.quantity < i.min_trade_amount - 1e-9 || Math.abs(plan.quantity / i.min_trade_amount - Math.round(plan.quantity / i.min_trade_amount)) > 1e-7) throw new Error(`数量须为 ${i.min_trade_amount} BTC 的整数倍。`)
    if (!Number.isFinite(b.index_price) || b.index_price <= 0 || !Number.isFinite(b.mark_iv) || b.mark_iv < 0) throw new Error('盘口缺少有效指数价格或 IV。')
  }
  validate(instrument, book)
  const premium = openingQuote(book, isShort(plan) ? 'sell' : 'buy', plan.quantity, now)
  if (plan.protect && !hedge) throw new Error('保护组合需要两条腿的报价。')
  let hedgePremium = plan.hedgePremium
  if (hedge) {
    validate(hedge.instrument, hedge.book)
    if (!isShort(plan) || instrument.expiration_timestamp !== hedge.instrument.expiration_timestamp || (isCall(plan) ? hedge.instrument.strike <= instrument.strike : hedge.instrument.strike >= instrument.strike)) throw new Error('保护腿必须同到期，Put 行权价更低、Call 行权价更高。')
    hedgePremium = openingQuote(hedge.book, 'buy', plan.quantity, now)
  }
  return {
    plan: { ...plan, strike: instrument.strike, premium, spot: book.index_price, days: (instrument.expiration_timestamp - now) / 86400000, iv: book.mark_iv, ...(hedge ? { hedgeStrike: hedge.instrument.strike, hedgePremium, hedgeIv: hedge.book.mark_iv } : {}), fees: 0 },
    quote: { instruments: [instrument.instrument_name, ...(hedge ? [hedge.instrument.instrument_name] : [])], timestamp: Math.min(book.timestamp, hedge?.book.timestamp ?? book.timestamp), expiry: instrument.expiration_timestamp, description: 'Deribit 开仓盘口快照（买入取卖一，卖出取买一）' },
  }
}
