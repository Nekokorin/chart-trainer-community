import { FetchOpts, Kline } from './binance'
import { TimeframeKey } from './timeframes'

/**
 * 美股数据源：Yahoo Finance 免费接口（经 Electron 主进程转发绕过跨域）。
 * 内部符号带 "US:" 前缀（如 US:NVDA），与币安交易对区分。
 */

declare global {
  interface Window {
    trainerNative?: {
      platform?: string
      contractCandles?: (q:{symbol:string;interval:string;t0:number;t1:number;online:boolean})=>Promise<number[][]>
      noteHistory?: (id:string|null)=>Promise<{at:number;action?:string;note:import('./notes').TradeNote}[]>
      noteRestore?: (id:string,at:number|null)=>Promise<string>
      trainingHistory?: (symbol:string) => Promise<Uint8Array>
      fetchJson?: (url: string) => Promise<unknown>
      postJson?: (url: string, headers: Record<string, string>, body: unknown) => Promise<unknown>
      storeGet?: (key: string) => Promise<unknown>
      storeSet?: (key: string, value: unknown) => Promise<void>
      notesList?: () => Promise<unknown[]>
      notesSave?: (note: unknown) => Promise<void>
      notesDelete?: (id: string) => Promise<void>
      notesImageSave?: (base64: string) => Promise<string>
      notesImageRead?: (name: string) => Promise<string>
    }
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const native = window.trainerNative?.fetchJson
  if (native) return native(url)
  // 纯浏览器兜底（Yahoo无CORS头，大概率失败，仅开发用）
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export const STOCK_PREFIX = 'US:'

export const isStockSymbol = (s: string) => s.startsWith(STOCK_PREFIX)

export const stockCode = (s: string) => s.slice(STOCK_PREFIX.length)

const DAY = 86_400_000

/** 各周期的取数计划：Yahoo原生interval + 需要客户端聚合的桶宽 + 单次取数跨度 + 数据源保留期 */
const PLANS: Record<
  TimeframeKey,
  { interval: string; bucketMs?: number; spanMs: number; maxLookbackMs?: number }
> = {
  '15m': { interval: '15m', spanMs: 59 * DAY, maxLookbackMs: 60 * DAY },
  '1h': { interval: '60m', spanMs: 360 * DAY, maxLookbackMs: 729 * DAY },
  '4h': { interval: '60m', bucketMs: 4 * 3_600_000, spanMs: 500 * DAY, maxLookbackMs: 729 * DAY },
  '8h': { interval: '60m', bucketMs: 8 * 3_600_000, spanMs: 729 * DAY, maxLookbackMs: 729 * DAY },
  '1d': { interval: '1d', spanMs: 2000 * DAY },
  '3d': { interval: '1d', bucketMs: 3 * DAY, spanMs: 4000 * DAY },
  '1w': { interval: '1wk', spanMs: 8000 * DAY },
}

function aggregate(bars: Kline[], bucketMs: number): Kline[] {
  const out: Kline[] = []
  let cur: Kline | null = null
  let curBucket = -1
  for (const b of bars) {
    const bucket = Math.floor(b.timestamp / bucketMs)
    if (bucket !== curBucket) {
      if (cur) out.push(cur)
      curBucket = bucket
      cur = { ...b, timestamp: bucket * bucketMs }
    } else if (cur) {
      cur.high = Math.max(cur.high, b.high)
      cur.low = Math.min(cur.low, b.low)
      cur.close = b.close
      cur.volume += b.volume
    }
  }
  if (cur) out.push(cur)
  return out
}

interface YahooChart {
  chart?: {
    result?: {
      timestamp?: number[]
      indicators?: {
        quote?: {
          open?: (number | null)[]
          high?: (number | null)[]
          low?: (number | null)[]
          close?: (number | null)[]
          volume?: (number | null)[]
        }[]
      }
    }[]
    error?: { description?: string } | null
  }
}

export async function fetchStockKlines(
  symbol: string,
  tf: TimeframeKey,
  opts: FetchOpts = {},
): Promise<Kline[]> {
  const plan = PLANS[tf]
  const code = stockCode(symbol)
  const now = Date.now()
  let p2 = opts.endTime ?? (opts.startTime != null ? opts.startTime + plan.spanMs : now)
  let p1 = opts.startTime ?? p2 - plan.spanMs
  if (p2 > now) p2 = now
  if (plan.maxLookbackMs != null && now - p1 > plan.maxLookbackMs) {
    p1 = now - plan.maxLookbackMs + 60_000
    if (p1 >= p2) {
      throw new Error(
        `美股${tf}级别的数据源只保留最近${Math.round(plan.maxLookbackMs / DAY)}天，该时段拿不到（日线/周线不受限）`,
      )
    }
  }
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(code)}` +
    `?period1=${Math.floor(p1 / 1000)}&period2=${Math.floor(p2 / 1000)}&interval=${plan.interval}&includePrePost=false`
  const data = (await fetchJson(url)) as YahooChart
  const r = data.chart?.result?.[0]
  if (!r) throw new Error(data.chart?.error?.description ?? '美股数据返回为空')
  const ts = r.timestamp ?? []
  const q = r.indicators?.quote?.[0] ?? {}
  let bars: Kline[] = []
  for (let i = 0; i < ts.length; i++) {
    const o = q.open?.[i]
    const h = q.high?.[i]
    const l = q.low?.[i]
    const c = q.close?.[i]
    if (o == null || h == null || l == null || c == null) continue
    bars.push({ timestamp: ts[i] * 1000, open: o, high: h, low: l, close: c, volume: q.volume?.[i] ?? 0 })
  }
  if (plan.bucketMs) bars = aggregate(bars, plan.bucketMs)
  if (opts.endTime != null) bars = bars.filter((b) => b.timestamp <= opts.endTime!)
  if (opts.startTime != null) bars = bars.filter((b) => b.timestamp >= opts.startTime!)
  return bars
}

export interface StockHit {
  symbol: string // 带US:前缀
  name: string
  exch: string
}

interface YahooSearch {
  quotes?: { symbol?: string; shortname?: string; longname?: string; quoteType?: string; exchange?: string }[]
}

export async function searchStocks(query: string): Promise<StockHit[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`
  try {
    const d = (await fetchJson(url)) as YahooSearch
    return (d.quotes ?? [])
      .filter(
        (x) =>
          x.symbol &&
          ['EQUITY', 'ETF', 'INDEX'].includes(x.quoteType ?? '') &&
          // 只留美国本土交易所：其他市场的代码带交易所后缀（.SS上海/.SZ深圳/.HK港/.TO多伦多…）
          !x.symbol.includes('.'),
      )
      .map((x) => ({
        symbol: STOCK_PREFIX + x.symbol,
        name: x.shortname ?? x.longname ?? '',
        exch: x.exchange ?? '',
      }))
  } catch {
    return []
  }
}
