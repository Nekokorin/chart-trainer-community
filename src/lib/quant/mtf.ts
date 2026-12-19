import { Kline } from '../binance'

/**
 * 多周期支持：策略在4H bar上运行，内部把4H聚合成日线算环境层。
 * 防未来函数的核心约定：第 i 根4H bar 能看到的日线，只有在它【开盘之前已经完整收盘】的日子——
 * 当天（哪怕已走了5根4H）永远不算，因为当日日线还没收。
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** 按UTC日历日聚合（CFD周末休市自然形成~5.5根/周；一天内有几根算几根） */
export function aggregateDaily(bars: Kline[]): Kline[] {
  const out: Kline[] = []
  let cur: Kline | null = null
  let curDay = -1
  for (const b of bars) {
    const day = Math.floor(b.timestamp / DAY_MS)
    if (day !== curDay) {
      if (cur) out.push(cur)
      curDay = day
      cur = { timestamp: day * DAY_MS, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }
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

/**
 * 为每根4H bar 计算"可见的最后一根已完整收盘日线"的下标。
 * 定义：日线 d 对 4H bar i 可见 ⟺ 日线 d 的日历日 < bar i 的日历日。
 * 返回数组 vis[i] = 可见的最后一根日线下标（无可见日线时为 -1）。
 * 注意最后一根聚合日线可能"当日未走完"，靠此映射天然排除（同日不可见）。
 */
export function visibleDailyIndex(bars: Kline[], daily: Kline[]): number[] {
  const out = new Array<number>(bars.length).fill(-1)
  let d = 0
  for (let i = 0; i < bars.length; i++) {
    const barDay = Math.floor(bars[i].timestamp / DAY_MS)
    while (d < daily.length && Math.floor(daily[d].timestamp / DAY_MS) < barDay) d++
    out[i] = d - 1
  }
  return out
}
