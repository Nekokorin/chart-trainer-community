import { DeribitBook, DeribitInstrument, openingQuote } from './deribitOptions'
import { isCall, isShort, OptionPlan, QuoteProvenance, validateOptionPlan } from './options'

// Normalize public Bybit data to the existing quote panel's common shape.
export interface BybitInstrument extends DeribitInstrument {
  quantity_step: number
  max_trade_amount: number
  price_tick: number
  delivery_fee_rate: number
}
export interface BybitBook extends DeribitBook { bid_iv: number; ask_iv: number; underlying_price: number }
export interface BybitRawInstrument {
  symbol: string; status: string; baseCoin: string; quoteCoin: string; settleCoin: string
  optionsType: string; deliveryTime: string; deliveryFeeRate: string
  lotSizeFilter: { minOrderQty: string; maxOrderQty: string; qtyStep: string }
  priceFilter: { tickSize: string }
}
export interface BybitRawTicker {
  symbol: string; bid1Price: string; bid1Size: string; bid1Iv: string
  ask1Price: string; ask1Size: string; ask1Iv: string; markPrice: string
  markIv: string; indexPrice: string; underlyingPrice: string
}
type Envelope<T> = { retCode: number; retMsg: string; result: T; time: number }
type MarketMethod = 'instruments-info' | 'tickers'
const numeric = (value: unknown): number => typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN
const ivPercent = (value: unknown): number => Number((numeric(value) * 100).toFixed(8))
const positive = (value: number): boolean => Number.isFinite(value) && value > 0

export async function bybitGet<T>(method: MarketMethod, params: Record<string, string>, signal?: AbortSignal): Promise<Envelope<T>> {
  const url = `https://api.bybit.com/v5/market/${method}?${new URLSearchParams({ ...params, category: 'option' })}`
  const native = typeof window !== 'undefined' && window.trainerNative?.fetchJson
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    const response = await Promise.race([
      native ? native(url) : fetch(url, { cache: 'no-store', signal: controller.signal }).then(async r => {
        if (!r.ok) throw new Error(`Bybit HTTP ${r.status}`)
        return r.json()
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('Bybit 请求超时，请检查当前网络或系统代理。')) }, 15000)
        abort = () => { controller.abort(); reject(new Error('请求已取消')) }
        if (signal?.aborted) abort()
        else signal?.addEventListener('abort', abort, { once: true })
      }),
    ]) as Envelope<T>
    if (response?.retCode !== 0) throw new Error(`Bybit ${response?.retCode ?? ''}：${response?.retMsg || '返回数据异常'}`)
    if (!response.result || !Number.isFinite(response.time)) throw new Error('Bybit 响应缺少结果或服务器时间。')
    return response
  } catch (error) {
    if (error instanceof Error && error.message.includes('host not allowed')) throw new Error('请重启交易助手，加载新版 Bybit 行情通道。')
    throw error
  } finally { clearTimeout(timer); if (abort) signal?.removeEventListener('abort', abort) }
}

export function normalizeBybitInstrument(raw: BybitRawInstrument, now = Date.now()): BybitInstrument | null {
  const match = /^BTC-(\d{1,2}[A-Z]{3}\d{2})-(\d+(?:\.\d+)?)-(C|P)-USDT$/.exec(raw.symbol)
  if (!match || raw.status !== 'Trading' || raw.baseCoin !== 'BTC' || raw.quoteCoin !== 'USDT' || raw.settleCoin !== 'USDT') return null
  if (raw.optionsType !== (match[3] === 'C' ? 'Call' : 'Put')) return null
  const expiry = numeric(raw.deliveryTime), strike = Number(match[2])
  const min = numeric(raw.lotSizeFilter?.minOrderQty), step = numeric(raw.lotSizeFilter?.qtyStep), max = numeric(raw.lotSizeFilter?.maxOrderQty)
  const tick = numeric(raw.priceFilter?.tickSize), deliveryFee = numeric(raw.deliveryFeeRate)
  if (!positive(expiry) || expiry <= now || !positive(strike) || !positive(min) || !positive(step) || !positive(max) || max < min || !positive(tick) || !Number.isFinite(deliveryFee) || deliveryFee < 0) return null
  return {
    instrument_name: raw.symbol, kind: 'option', base_currency: 'BTC', quote_currency: 'USDT', settlement_currency: 'USDT',
    option_type: match[3] === 'C' ? 'call' : 'put', strike, expiration_timestamp: expiry, contract_size: 1,
    min_trade_amount: min, quantity_step: step, max_trade_amount: max, price_tick: tick, delivery_fee_rate: deliveryFee, is_active: true,
  }
}

export async function loadBybitInstruments(signal?: AbortSignal): Promise<BybitInstrument[]> {
  const result = new Map<string, BybitInstrument>()
  const seenCursors = new Set<string>()
  let cursor = ''
  for (let page = 0; page < 20; page++) {
    const response = await bybitGet<{ list: BybitRawInstrument[]; nextPageCursor?: string }>('instruments-info', { baseCoin: 'BTC', limit: '1000', ...(cursor ? { cursor } : {}) }, signal)
    if (!Array.isArray(response.result.list)) throw new Error('Bybit 合约列表格式异常。')
    for (const raw of response.result.list) {
      const instrument = normalizeBybitInstrument(raw, Math.max(Date.now(), response.time))
      if (instrument) result.set(instrument.instrument_name, instrument)
    }
    cursor = response.result.nextPageCursor || ''
    if (!cursor) return [...result.values()].sort((a, b) => a.expiration_timestamp - b.expiration_timestamp || a.strike - b.strike)
    if (seenCursors.has(cursor)) throw new Error('Bybit 分页游标重复，请重新读取合约。')
    seenCursors.add(cursor)
  }
  throw new Error('Bybit 合约分页未完成，请重试。')
}

export function normalizeBybitTicker(raw: BybitRawTicker, timestamp: number): BybitBook {
  return {
    instrument_name: raw.symbol, timestamp, state: 'open',
    best_bid_price: numeric(raw.bid1Price), best_bid_amount: numeric(raw.bid1Size),
    best_ask_price: numeric(raw.ask1Price), best_ask_amount: numeric(raw.ask1Size),
    mark_price: numeric(raw.markPrice), mark_iv: ivPercent(raw.markIv),
    bid_iv: ivPercent(raw.bid1Iv), ask_iv: ivPercent(raw.ask1Iv),
    index_price: numeric(raw.indexPrice), underlying_price: numeric(raw.underlyingPrice), bids: [], asks: [],
  }
}
export async function loadBybitBook(name: string, signal?: AbortSignal): Promise<BybitBook> {
  const response = await bybitGet<{ list: BybitRawTicker[] }>('tickers', { symbol: name }, signal)
  if (!Array.isArray(response.result.list)) throw new Error('Bybit 报价格式异常。')
  const raw = response.result.list.find(x => x.symbol === name)
  if (!raw) throw new Error('Bybit 没有返回所选合约的报价，请重新选择。')
  return normalizeBybitTicker(raw, response.time)
}
export function bybitPlanFromBooks(plan: OptionPlan, instrument: BybitInstrument, book: BybitBook, hedge?: { instrument: BybitInstrument; book: BybitBook }, now = Date.now()): { plan: OptionPlan; quote: QuoteProvenance } {
  const validate = (i: BybitInstrument, b: BybitBook) => {
    if (plan.settlement !== 'USDT' || i.quote_currency !== 'USDT' || i.settlement_currency !== 'USDT' || i.base_currency !== 'BTC' || i.contract_size !== 1 || i.instrument_name !== b.instrument_name || i.option_type !== (isCall(plan) ? 'call' : 'put') || !i.is_active || !Number.isFinite(i.expiration_timestamp) || i.expiration_timestamp <= now) throw new Error('Bybit 合约方向、USDT 结算币种或到期日不匹配。')
    if (!positive(plan.quantity) || !positive(i.quantity_step) || plan.quantity < i.min_trade_amount - 1e-9 || plan.quantity > i.max_trade_amount + 1e-9 || Math.abs(plan.quantity / i.quantity_step - Math.round(plan.quantity / i.quantity_step)) > 1e-7) throw new Error(`Bybit 数量须在 ${i.min_trade_amount}–${i.max_trade_amount} BTC 之间，步长 ${i.quantity_step} BTC。`)
    if (!positive(b.index_price) || !positive(b.mark_iv)) throw new Error('Bybit 缺少有效指数价格或 IV。')
    if (positive(b.best_bid_price ?? NaN) && positive(b.best_ask_price ?? NaN) && b.best_bid_price! > b.best_ask_price!) throw new Error('Bybit 买卖报价交叉，请刷新。')
  }
  const iv = (b: BybitBook, side: 'buy' | 'sell') => {
    const sideIv = side === 'buy' ? b.ask_iv : b.bid_iv
    return positive(sideIv) ? sideIv : b.mark_iv
  }
  validate(instrument, book)
  const side = isShort(plan) ? 'sell' : 'buy'
  const premium = openingQuote(book, side, plan.quantity, now)
  if (plan.protect && !hedge) throw new Error('保护组合需要两条腿的报价。')
  if (!plan.protect && hedge) throw new Error('单腿方案不能带入保护腿。')
  let protection: Partial<OptionPlan> = {}
  if (hedge) {
    validate(hedge.instrument, hedge.book)
    if (!isShort(plan) || instrument.expiration_timestamp !== hedge.instrument.expiration_timestamp || (isCall(plan) ? hedge.instrument.strike <= instrument.strike : hedge.instrument.strike >= instrument.strike)) throw new Error('保护腿必须同到期，Put 行权价更低、Call 行权价更高。')
    protection = { hedgeStrike: hedge.instrument.strike, hedgePremium: openingQuote(hedge.book, 'buy', plan.quantity, now), hedgeIv: iv(hedge.book, 'buy') }
  }
  const next = { ...plan, strike: instrument.strike, premium, spot: book.index_price, days: (instrument.expiration_timestamp - now) / 86400000, iv: iv(book, side), fees: 0, ...protection }
  const errors = validateOptionPlan(next)
  if (errors.length) throw new Error(errors[0])
  return {
    plan: next,
    quote: { instruments: [instrument.instrument_name, ...(hedge ? [hedge.instrument.instrument_name] : [])], timestamp: Math.min(book.timestamp, hedge?.book.timestamp ?? book.timestamp), expiry: instrument.expiration_timestamp, description: 'Bybit USDT 开仓盘口快照（买入取卖一，卖出取买一）' },
  }
}
