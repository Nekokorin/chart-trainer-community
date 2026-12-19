import { Kline } from '../binance'

/**
 * 三分数据集：按比例把K线序列切成 训练/验证/测试 三段（时间顺序，绝不随机打乱）。
 * 规矩（防过拟合制度层）：
 *  - 训练集随便折腾；验证集挑参数；测试集只许碰一次——碰第二次它就变成训练集了
 *  - 段上回测时向前补预热K线（lead-in），保证指标在段起点已就绪、且交易只发生在段内
 */

export interface SplitSpec {
  /** 训练集占比 %（默认60） */
  trainPct: number
  /** 验证集占比 %（默认20，测试集=剩余） */
  validPct: number
}

export type SegmentKey = 'all' | 'train' | 'valid' | 'test'

export const SEGMENT_LABELS: Record<SegmentKey, string> = {
  all: '全区间',
  train: '训练集',
  valid: '验证集',
  test: '测试集',
}

export interface SegmentRange {
  /** 交易窗口在原始数组中的下标 [fromIdx, toIdx) */
  fromIdx: number
  toIdx: number
}

export function segmentRange(totalBars: number, spec: SplitSpec, seg: SegmentKey): SegmentRange {
  if (seg === 'all') return { fromIdx: 0, toIdx: totalBars }
  const trainEnd = Math.floor((totalBars * spec.trainPct) / 100)
  const validEnd = Math.floor((totalBars * (spec.trainPct + spec.validPct)) / 100)
  if (seg === 'train') return { fromIdx: 0, toIdx: trainEnd }
  if (seg === 'valid') return { fromIdx: trainEnd, toIdx: validEnd }
  return { fromIdx: validEnd, toIdx: totalBars }
}

/**
 * 取段内K线并向前补 leadIn 根预热数据。
 * 引擎从第 warmup+1 根开始交易，所以 leadIn = warmup+1 时首个可交易bar恰为段起点；
 * 段起点在数据开头附近时 lead-in 不足，交易起点会相应后移（与P1全区间语义一致）。
 */
export function sliceWithLeadIn(bars: Kline[], range: SegmentRange, leadIn: number): Kline[] {
  const start = Math.max(0, range.fromIdx - leadIn)
  return bars.slice(start, range.toIdx)
}
