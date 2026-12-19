import { fetchKlines, FetchOpts, Kline } from './binance'
import { fetchStockKlines, isStockSymbol } from './stocks'
import { fetchCnKlines, isCnSymbol } from './cnstocks'
import { TF_MS, TimeframeKey } from './timeframes'

/** 统一取数入口：US:前缀走Yahoo美股，CN:前缀走东财A股，其余走币安 */
function fetchAny(symbol: string, tf: TimeframeKey, opts: FetchOpts = {}): Promise<Kline[]> {
  if (isStockSymbol(symbol)) return fetchStockKlines(symbol, tf, opts)
  if (isCnSymbol(symbol)) return fetchCnKlines(symbol, tf, opts)
  return fetchKlines(symbol, tf, opts)
}

/** 内存级K线缓存：symbol|tf → 连续K线数组（时间升序）。落盘缓存后续接入。 */
const cache = new Map<string, Kline[]>()

const keyOf = (symbol: string, tf: TimeframeKey) => `${symbol}|${tf}`

/** 取最近 1000 根（有缓存直接返回）。 */
export async function getKlines(symbol: string, tf: TimeframeKey): Promise<Kline[]> {
  const key = keyOf(symbol, tf)
  const hit = cache.get(key)
  if (hit && hit.length > 0) return hit
  const data = await fetchAny(symbol, tf)
  cache.set(key, data)
  return data
}

/**
 * 回放取数：保证数据覆盖游标时刻。缓存范围包含游标直接用；
 * 否则以游标为中心拉前后各 1000 根（切小周期、盲测跳历史时段都走这里）。
 */
export async function getKlinesForReplay(
  symbol: string,
  tf: TimeframeKey,
  cursorTs: number,
): Promise<Kline[]> {
  const key = keyOf(symbol, tf)
  const hit = cache.get(key)
  if (
    hit &&
    hit.length > 0 &&
    hit[0].timestamp <= cursorTs &&
    cursorTs <= hit[hit.length - 1].timestamp + TF_MS[tf]
  ) {
    return hit
  }
  const [before, after] = await Promise.all([
    fetchAny(symbol, tf, { endTime: cursorTs - 1 }),
    fetchAny(symbol, tf, { startTime: cursorTs }),
  ])
  const data = [...before, ...after]
  cache.set(key, data)
  return data
}

/**
 * 拉取指定日期范围的K线（AI按日期分析用）：从 fromTs 开始向后翻页直到覆盖 toTs。
 * 上限 maxBars 防失控。
 */
export async function fetchRange(
  symbol: string,
  tf: TimeframeKey,
  fromTs: number,
  toTs: number,
  maxBars = 2400,
): Promise<Kline[]> {
  const out: Kline[] = []
  let cursor = fromTs
  for (let page = 0; page < 10; page++) {
    const batch = await fetchAny(symbol, tf, { startTime: cursor })
    if (batch.length === 0) break
    for (const b of batch) {
      if (b.timestamp >= fromTs && b.timestamp <= toTs) out.push(b)
    }
    const last = batch[batch.length - 1]
    if (last.timestamp >= toTs || out.length >= maxBars || batch.length < 500) break
    cursor = last.timestamp + 1
  }
  return out.slice(0, maxBars)
}

/** 直接写入一段K线作为该 symbol|tf 的缓存（盲测预置随机时段用）。 */
export function primeCache(symbol: string, tf: TimeframeKey, data: Kline[]) {
  cache.set(keyOf(symbol, tf), data)
}

export function clearCache(symbol?: string) {
  if (!symbol) {
    cache.clear()
    return
  }
  for (const k of cache.keys()) {
    if (k.startsWith(`${symbol}|`)) cache.delete(k)
  }
}
