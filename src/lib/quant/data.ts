import { fetchKlines, Kline } from '../binance'
import { TF_MS, TimeframeKey } from '../timeframes'

/**
 * 回测历史数据层：币安现货K线 + userData 落盘缓存。
 * 与 dataCache(内存,回放用) 独立——回测动辄数千根、跨年区间，必须持久化避免反复拉网络。
 * P1 仅支持币安现货（US:/CN: 前缀的美股A股数据保留期太短且质量不一，不适合回测）。
 */

interface QuantNative {
  quantCacheRead: (key: string) => Promise<{ bars: Kline[]; local?: boolean } | null>
  quantCacheWrite: (key: string, data: { bars: Kline[] }) => Promise<void>
}

const native = (): QuantNative | null => {
  const w = window as unknown as { trainerNative?: QuantNative }
  return w.trainerNative && typeof w.trainerNative.quantCacheRead === 'function' ? w.trainerNative : null
}

const keyOf = (symbol: string, tf: TimeframeKey) => `${symbol}_${tf}`

/** 最大拉取bar数护栏（15m跨5年≈17.5万根，再大内存吃不消） */
const MAX_BARS = 200_000
const PAGE_LIMIT = 1000
const MAX_PAGES = Math.ceil(MAX_BARS / PAGE_LIMIT)

export interface LoadProgress {
  loaded: number
  phase: '读缓存' | '拉取中' | '写缓存'
}

/** 按 startTime 向后翻页拉K线直到覆盖 toTs 或没有更多数据 */
async function fetchForward(
  symbol: string,
  tf: TimeframeKey,
  fromTs: number,
  toTs: number,
  onProgress?: (p: LoadProgress) => void,
): Promise<Kline[]> {
  const out: Kline[] = []
  let cursor = fromTs
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await fetchKlines(symbol, tf, { startTime: cursor, limit: PAGE_LIMIT })
    if (batch.length === 0) break
    out.push(...batch)
    onProgress?.({ loaded: out.length, phase: '拉取中' })
    const last = batch[batch.length - 1]
    if (last.timestamp >= toTs || batch.length < PAGE_LIMIT || out.length >= MAX_BARS) break
    cursor = last.timestamp + 1
  }
  return out
}

/** 合并两段K线：按时间戳去重、升序 */
function mergeBars(a: Kline[], b: Kline[]): Kline[] {
  if (a.length === 0) return b
  if (b.length === 0) return a
  const map = new Map<number, Kline>()
  for (const k of a) map.set(k.timestamp, k)
  for (const k of b) map.set(k.timestamp, k)
  return [...map.values()].sort((x, y) => x.timestamp - y.timestamp)
}

/**
 * 加载 [fromTs, toTs] 区间历史K线：优先落盘缓存，缺口才走网络，拉完回写。
 * 永远剔除未收盘的最后一根（半成品K线进回测=用了未来数据）。
 */
export async function loadHistory(
  symbol: string,
  tf: TimeframeKey,
  fromTs: number,
  toTs: number,
  onProgress?: (p: LoadProgress) => void,
): Promise<Kline[]> {
  if (symbol.includes(':')) throw new Error('回测暂只支持币安现货交易对（如 BTCUSDT）')
  const n = native()
  const key = keyOf(symbol, tf)

  onProgress?.({ loaded: 0, phase: '读缓存' })
  let cached: Kline[] = []
  if (n) {
    const disk = await n.quantCacheRead(key)
    if (disk && Array.isArray(disk.bars)) {
      // 本地数据源（Dukascopy等导入，如XAUUSD）：整段用缓存，绝不去交易所拉
      if (disk.local) {
        const tfMsL = TF_MS[tf]
        const nowL = Date.now()
        const outL = disk.bars.filter((k) => k.timestamp >= fromTs && k.timestamp <= toTs && k.timestamp + tfMsL <= nowL)
        if (outL.length === 0) throw new Error(`本地数据源 ${symbol}_${tf} 在所选区间内无数据（数据范围以导入为准）`)
        return outL
      }
      cached = disk.bars
    }
  }

  const tfMs = TF_MS[tf]
  const now = Date.now()
  const effectiveTo = Math.min(toTs, now)

  let bars = cached
  const coversFrom = cached.length > 0 && cached[0].timestamp <= fromTs
  const coversTo = cached.length > 0 && cached[cached.length - 1].timestamp + tfMs >= effectiveTo
  let dirty = false

  if (!coversFrom) {
    // 缓存头部不够：整段重拉再与缓存合并（一次性成本，之后都命中）
    const fetched = await fetchForward(symbol, tf, fromTs, effectiveTo, onProgress)
    if (fetched.length === 0 && cached.length === 0) throw new Error(`拉不到 ${symbol} ${tf} 的历史K线，请检查交易对与网络`)
    bars = mergeBars(cached, fetched)
    dirty = fetched.length > 0
  } else if (!coversTo) {
    // 只缺尾部：从缓存末尾续拉
    const tail = await fetchForward(symbol, tf, cached[cached.length - 1].timestamp + 1, effectiveTo, onProgress)
    bars = mergeBars(cached, tail)
    dirty = tail.length > 0
  }

  if (n && dirty) {
    onProgress?.({ loaded: bars.length, phase: '写缓存' })
    await n.quantCacheWrite(key, { bars })
  }

  // 截取目标区间并剔除未收盘K线
  const out = bars.filter((k) => k.timestamp >= fromTs && k.timestamp <= effectiveTo && k.timestamp + tfMs <= now)
  return out
}
