import { FetchOpts, Kline } from './binance'
import { TimeframeKey } from './timeframes'

/**
 * A股数据源：东方财富公开接口（国内直连，前复权）。
 * 内部符号 "CN:" 前缀 + 东财 secid（如 CN:1.600519 = 沪市贵州茅台，0.=深市）。
 */

async function fetchJson(url: string): Promise<unknown> {
  const native = window.trainerNative?.fetchJson
  if (native) return native(url)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export const CN_PREFIX = 'CN:'

export const isCnSymbol = (s: string) => s.startsWith(CN_PREFIX)

export const cnSecId = (s: string) => s.slice(CN_PREFIX.length)

/** 展示用代码：CN:1.600519 → 600519 */
export const cnDisplayCode = (s: string) => cnSecId(s).split('.')[1] ?? cnSecId(s)

const HOUR = 3_600_000
const DAY = 86_400_000

/** klt = 东财周期码；bucketMs = 需要客户端聚合的桶宽 */
const PLANS: Record<TimeframeKey, { klt: number; bucketMs?: number }> = {
  '15m': { klt: 15 },
  '1h': { klt: 60 },
  '4h': { klt: 60, bucketMs: 4 * HOUR },
  '8h': { klt: 60, bucketMs: 8 * HOUR },
  '1d': { klt: 101 },
  '3d': { klt: 101, bucketMs: 3 * DAY },
  '1w': { klt: 102 },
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

function ymd(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

interface EmKlineResp {
  data?: { klines?: string[] } | null
}

export async function fetchCnKlines(
  symbol: string,
  tf: TimeframeKey,
  opts: FetchOpts = {},
): Promise<Kline[]> {
  const plan = PLANS[tf]
  const secid = cnSecId(symbol)
  const beg = opts.startTime != null ? ymd(opts.startTime) : '19900101'
  const end = opts.endTime != null ? ymd(opts.endTime) : '20500101'
  const lmt = plan.bucketMs ? 1200 : 1000
  const url =
    `https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=${encodeURIComponent(secid)}` +
    `&klt=${plan.klt}&fqt=1&beg=${beg}&end=${end}&lmt=${lmt}` +
    `&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57`
  const data = (await fetchJson(url)) as EmKlineResp
  const kl = data.data?.klines ?? []
  if (kl.length === 0 && plan.klt < 100) {
    throw new Error('A股分钟级数据只保留近期，较早时段请用日线/周线')
  }
  let bars: Kline[] = []
  for (const row of kl) {
    // 格式: 日期[,时间],开,收,高,低,量(手),额 —— 注意顺序是 开收高低
    const f = row.split(',')
    const ts = Date.parse(f[0].includes(' ') ? f[0].replace(' ', 'T') : `${f[0]}T00:00:00`)
    const o = parseFloat(f[1])
    const c = parseFloat(f[2])
    const h = parseFloat(f[3])
    const l = parseFloat(f[4])
    const v = parseFloat(f[5])
    if (!isFinite(o) || !isFinite(c) || !isFinite(h) || !isFinite(l)) continue
    bars.push({ timestamp: ts, open: o, high: h, low: l, close: c, volume: isFinite(v) ? v : 0 })
  }
  if (plan.bucketMs) bars = aggregate(bars, plan.bucketMs)
  if (opts.endTime != null) bars = bars.filter((b) => b.timestamp <= opts.endTime!)
  if (opts.startTime != null) bars = bars.filter((b) => b.timestamp >= opts.startTime!)
  return bars
}

export interface CnHit {
  symbol: string // 带CN:前缀
  name: string
  code: string
}

interface EmSearchResp {
  QuotationCodeTable?: {
    Data?: { Code?: string; Name?: string; QuoteID?: string; SecurityTypeName?: string }[] | null
  }
}

export async function searchCnStocks(query: string): Promise<CnHit[]> {
  const q = query.trim()
  if (q.length < 2) return []
  if (/^[036]\d{5}$/.test(q)) {
    const shanghai = q.startsWith('6')
    return [{ symbol: CN_PREFIX + (shanghai ? '1.' : '0.') + q, code:q, name:shanghai?'沪市':'深市' }]
  }
  const url =
    `https://searchapi.eastmoney.com/api/suggest/get?input=${encodeURIComponent(q)}` +
    `&type=14&count=8`
  try {
    const d = (await fetchJson(url)) as EmSearchResp
    const rows = d.QuotationCodeTable?.Data ?? []
    // 东财类型名是"沪A/深A/科创板/创业板/ETF/指数"这类，用排除法：去掉债券/回购/期货期权
    return rows
      .filter(
        (x) =>
          x.QuoteID &&
          x.Code &&
          /^[01]\./.test(x.QuoteID) &&
          !/债|回购|期/.test(x.SecurityTypeName ?? ''),
      )
      .map((x) => ({ symbol: CN_PREFIX + x.QuoteID, name: x.Name ?? '', code: x.Code ?? '' }))
  } catch {
    return []
  }
}
