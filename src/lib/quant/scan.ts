import { Kline } from '../binance'
import { runBacktest } from './engine'
import { getStrategy } from './strategies'
import { BacktestConfig, BacktestMetrics, QEquityPoint, QParams } from './types'
import { SegmentRange, sliceWithLeadIn } from './split'

/**
 * 参数扫描 + walk-forward 纯逻辑层（同步函数，Worker 只是薄包装）。
 * 设计原则：扫描是「诊断工具」不是「优化器」——输出整片参数地形给人看（高原还是尖峰），
 * 不做遗传算法之类的自动寻优（那是过拟合放大器）。
 */

export interface ScanAxis {
  key: string
  from: number
  to: number
  step: number
}

/** 单格结果：参数组合 + 摘要指标（不含逐笔交易，控内存） */
export interface ScanCell {
  params: QParams
  /** 非法组合（如快线≥慢线）时为 null，附原因 */
  metrics: BacktestMetrics | null
  invalidReason?: string
}

export interface ScanRequest {
  bars: Kline[]
  strategyId: string
  fixed: QParams
  axes: ScanAxis[] // 1~2 个扫描维度
  config: BacktestConfig
  /** 交易窗口（原始数组下标），段外只做预热 */
  range: SegmentRange
}

export interface ScanResult {
  cells: ScanCell[]
  axes: ScanAxis[]
  combos: number
}

export const MAX_COMBOS = 5000

export function axisValues(a: ScanAxis): number[] {
  const out: number[] = []
  if (a.step <= 0) return [a.from]
  // 消除浮点累积误差：按步数计算
  const n = Math.floor((a.to - a.from) / a.step + 1e-9)
  for (let i = 0; i <= n; i++) out.push(Number((a.from + i * a.step).toPrecision(12)))
  return out
}

export function expandGrid(fixed: QParams, axes: ScanAxis[]): QParams[] {
  const dims = axes.map(axisValues)
  const combos: QParams[] = []
  if (axes.length === 1) {
    for (const v of dims[0]) combos.push({ ...fixed, [axes[0].key]: v })
  } else if (axes.length === 2) {
    for (const v1 of dims[1]) for (const v0 of dims[0]) combos.push({ ...fixed, [axes[0].key]: v0, [axes[1].key]: v1 })
  } else {
    combos.push({ ...fixed })
  }
  return combos
}

export function runScanSync(req: ScanRequest, onProgress?: (done: number, total: number) => void): ScanResult {
  const strategy = getStrategy(req.strategyId)
  const combos = expandGrid(req.fixed, req.axes)
  if (combos.length > MAX_COMBOS) {
    throw new Error(`参数组合${combos.length}个，超过上限${MAX_COMBOS}——步长调大一点`)
  }
  const cells: ScanCell[] = []
  for (let i = 0; i < combos.length; i++) {
    const params = combos[i]
    const invalid = strategy.validate?.(params) ?? null
    if (invalid) {
      cells.push({ params, metrics: null, invalidReason: invalid })
    } else {
      try {
        const warmup = strategy.warmup(params)
        const bars = sliceWithLeadIn(req.bars, req.range, warmup + 1)
        const res = runBacktest(bars, strategy, params, req.config)
        cells.push({ params, metrics: res.metrics })
      } catch (e) {
        cells.push({ params, metrics: null, invalidReason: e instanceof Error ? e.message : String(e) })
      }
    }
    if (onProgress && (i % 20 === 0 || i === combos.length - 1)) onProgress(i + 1, combos.length)
  }
  return { cells, axes: req.axes, combos: combos.length }
}

// ---------------- 评价目标（挑参数用哪个指标） ----------------

export interface Objective {
  key: string
  label: string
  get: (m: BacktestMetrics) => number
}

export const OBJECTIVES: Objective[] = [
  { key: 'sharpe', label: '夏普比率', get: (m) => m.sharpe },
  {
    key: 'calmar',
    label: '收益回撤比',
    get: (m) => (m.maxDrawdownPct < 0 ? m.cagrPct / Math.abs(m.maxDrawdownPct) : m.cagrPct > 0 ? 99 : 0),
  },
  { key: 'return', label: '总收益', get: (m) => m.totalReturnPct },
  { key: 'pf', label: '盈亏因子', get: (m) => (m.profitFactor === Infinity ? 99 : m.profitFactor) },
]

export function getObjective(key: string): Objective {
  return OBJECTIVES.find((o) => o.key === key) ?? OBJECTIVES[0]
}

// ---------------- Walk-forward ----------------

export interface WfRequest {
  bars: Kline[]
  strategyId: string
  fixed: QParams
  axes: ScanAxis[]
  config: BacktestConfig
  /** 训练窗口bar数 / 实测窗口bar数（窗口前移步长=实测窗口） */
  trainBars: number
  testBars: number
  objectiveKey: string
  /** 挑参数时要求训练期至少多少笔交易（防止空仓组合当最优），默认3 */
  minTrades?: number
}

export interface WfFold {
  trainFromTs: number
  trainToTs: number
  testFromTs: number
  testToTs: number
  /** 训练期最优参数（无合格组合时为 null=该折空仓） */
  params: QParams | null
  trainObjective: number
  trainReturnPct: number
  testReturnPct: number
  testTrades: number
}

export interface WfResult {
  folds: WfFold[]
  /** 缝合后的样本外净值曲线（各折衔接，期初=初始资金） */
  oosEquity: QEquityPoint[]
  oosTotalReturnPct: number
  oosMaxDrawdownPct: number
  oosTrades: number
  /** WF效率 = 样本外平均单折收益 ÷ 训练期平均单折收益（<0.5 说明训练成绩水分大） */
  wfEfficiency: number
}

export function runWalkForwardSync(
  req: WfRequest,
  onProgress?: (msg: string, done: number, total: number) => void,
): WfResult {
  const strategy = getStrategy(req.strategyId)
  const objective = getObjective(req.objectiveKey)
  const minTrades = req.minTrades ?? 3
  const { bars, trainBars, testBars } = req
  if (trainBars < 50) throw new Error('训练窗口至少50根')
  if (testBars < 10) throw new Error('实测窗口至少10根')
  const folds: WfFold[] = []
  const foldStarts: number[] = []
  for (let s = 0; s + trainBars + testBars <= bars.length; s += testBars) foldStarts.push(s)
  if (foldStarts.length === 0) {
    throw new Error(`数据不足：共${bars.length}根，一折需要${trainBars + testBars}根（训练${trainBars}+实测${testBars}）`)
  }

  const oosEquity: QEquityPoint[] = []
  let running = req.config.initialCapital
  let peak = running
  let oosTrades = 0

  for (let f = 0; f < foldStarts.length; f++) {
    const s = foldStarts[f]
    const trainRange: SegmentRange = { fromIdx: s, toIdx: s + trainBars }
    const testRange: SegmentRange = { fromIdx: s + trainBars, toIdx: s + trainBars + testBars }
    onProgress?.(`第${f + 1}/${foldStarts.length}折：训练期扫参数`, f, foldStarts.length)

    // 1) 训练期扫描 → 按目标挑最优（要求最少交易笔数）
    const scan = runScanSync({ ...req, range: trainRange })
    let best: ScanCell | null = null
    let bestVal = -Infinity
    for (const c of scan.cells) {
      if (!c.metrics || c.metrics.tradeCount < minTrades) continue
      const v = objective.get(c.metrics)
      if (v > bestVal) {
        bestVal = v
        best = c
      }
    }

    const fold: WfFold = {
      trainFromTs: bars[trainRange.fromIdx].timestamp,
      trainToTs: bars[trainRange.toIdx - 1].timestamp,
      testFromTs: bars[testRange.fromIdx].timestamp,
      testToTs: bars[testRange.toIdx - 1].timestamp,
      params: best?.params ?? null,
      trainObjective: best ? bestVal : 0,
      trainReturnPct: best?.metrics?.totalReturnPct ?? 0,
      testReturnPct: 0,
      testTrades: 0,
    }

    // 2) 实测期：用训练期选出的参数实跑（资金接续上折期末）
    if (best) {
      const warmup = strategy.warmup(best.params)
      const testSlice = sliceWithLeadIn(bars, testRange, warmup + 1)
      const res = runBacktest(testSlice, strategy, best.params, { ...req.config, initialCapital: running })
      fold.testReturnPct = (res.finalEquity / running - 1) * 100
      fold.testTrades = res.trades.length
      oosTrades += res.trades.length
      for (const p of res.equity) {
        if (p.ts < fold.testFromTs) continue // lead-in 段不进OOS曲线
        if (p.equity > peak) peak = p.equity
        oosEquity.push({ ts: p.ts, equity: p.equity, drawdown: peak > 0 ? p.equity / peak - 1 : 0 })
      }
      running = res.finalEquity
    } else {
      // 无合格参数：该折空仓，权益平移
      for (let i = testRange.fromIdx; i < testRange.toIdx; i++) {
        if (running > peak) peak = running
        oosEquity.push({ ts: bars[i].timestamp, equity: running, drawdown: peak > 0 ? running / peak - 1 : 0 })
      }
    }
    folds.push(fold)
  }
  onProgress?.('完成', foldStarts.length, foldStarts.length)

  let oosMaxDrawdownPct = 0
  for (const p of oosEquity) if (p.drawdown < oosMaxDrawdownPct) oosMaxDrawdownPct = p.drawdown
  oosMaxDrawdownPct *= 100
  const oosTotalReturnPct = (running / req.config.initialCapital - 1) * 100
  const avgIs = folds.reduce((sum, x) => sum + x.trainReturnPct, 0) / folds.length
  const avgOos = folds.reduce((sum, x) => sum + x.testReturnPct, 0) / folds.length
  // 训练/实测窗口长度不同，先换算到同长度口径再比
  const isPerBar = avgIs / trainBars
  const oosPerBar = avgOos / testBars
  const wfEfficiency = isPerBar > 0 ? oosPerBar / isPerBar : 0

  return { folds, oosEquity, oosTotalReturnPct, oosMaxDrawdownPct, oosTrades, wfEfficiency }
}
