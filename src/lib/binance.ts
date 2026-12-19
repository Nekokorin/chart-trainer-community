/** 币安现货行情端点：主站连不上时依次降级备用域名，成功的端点记住优先复用。
 *  api1-4 与主站等价；data-api.binance.vision 是官方公开行情专用域名（仅公共数据）。 */
const BASES = [
  'https://api.binance.com',
  'https://api1.binance.com',
  'https://api2.binance.com',
  'https://api3.binance.com',
  'https://data-api.binance.vision',
]
let baseIdx = 0

/** 依次尝试各端点GET并解析JSON；全部失败时抛出带排查提示的错误 */
export async function binanceGet<T>(pathWithQuery: string, init?: RequestInit): Promise<T> {
  let lastErr: unknown
  for (let i = 0; i < BASES.length; i++) {
    const idx = (baseIdx + i) % BASES.length
    try {
      const res = await fetch(`${BASES[idx]}${pathWithQuery}`, {
        ...init,
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      baseIdx = idx
      return (await res.json()) as T
    } catch (e) {
      lastErr = e
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr)
  throw new Error(`币安行情接口连不上（已试${BASES.length}个端点，最后错误：${msg}）。请检查网络或代理是否正常`)
}

export interface Kline {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface FetchOpts {
  limit?: number
  /** 只要 openTime <= endTime 的K线（向过去翻页） */
  endTime?: number
  /** 只要 openTime >= startTime 的K线（向未来翻页） */
  startTime?: number
}

/** 拉取K线。limit 最大 1000。 */
export async function fetchKlines(
  symbol: string,
  interval: string,
  opts: FetchOpts = {},
): Promise<Kline[]> {
  const { limit = 1000, endTime, startTime } = opts
  const params = new URLSearchParams({ symbol, interval, limit: String(limit) })
  if (endTime) params.set('endTime', String(endTime))
  if (startTime) params.set('startTime', String(startTime))
  const raw = await binanceGet<unknown[][]>(`/api/v3/klines?${params}`)
  return raw.map((k) => ({
    timestamp: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5]),
  }))
}

let symbolCache: string[] | null = null

/** 全部现货 USDT 交易对（缓存于内存，首次调用拉 exchangeInfo）。 */
export async function loadAllSymbols(): Promise<string[]> {
  if (symbolCache) return symbolCache
  const info = await binanceGet<{ symbols: { symbol: string; status: string; quoteAsset: string }[] }>(
    '/api/v3/exchangeInfo',
  )
  symbolCache = info.symbols
    .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
    .map((s) => s.symbol)
    .sort()
  return symbolCache
}

/** 按输入前缀/包含匹配交易对，前缀命中排前面。 */
export function matchSymbols(all: string[], query: string, max = 12): string[] {
  const q = query.trim().toUpperCase()
  if (!q) return []
  const starts = all.filter((s) => s.startsWith(q))
  const contains = all.filter((s) => !s.startsWith(q) && s.includes(q))
  return [...starts, ...contains].slice(0, max)
}

/** 根据价格量级推一个显示精度（骨架阶段的简化处理，后续可改按交易对 tickSize）。 */
export function guessPricePrecision(price: number): number {
  if (price >= 1000) return 2
  if (price >= 10) return 3
  if (price >= 0.1) return 5
  return 8
}
