import { Kline } from '../binance'
import {
  BacktestConfig,
  BacktestResult,
  QExitReason,
  QParams,
  QPosSide,
  QSignal,
  QStrategyDef,
  QTrade,
  QEquityPoint,
} from './types'
import { computeMetrics } from './metrics'

/**
 * 回测引擎（纯函数，与UI无关）。
 *
 * 时序模型（防未来函数的核心约定）：
 *  - 策略信号产生于第 i 根K线的收盘时刻，只能读 bars[0..i]
 *  - 信号在第 i+1 根K线的开盘价成交（市价单，滑点向不利方向偏移）
 *  - 止损=停损市价单：触发按止损价成交再叠加不利滑点；止盈=限价单：按止盈价原价成交
 *  - 同一根K线内同时扫到止损和止盈时，保守按止损算（与模拟交易引擎口径一致）
 *  - 数据走完时若仍持仓，按最后一根收盘价强制平仓（exitReason='收盘'），保证指标完整
 */

interface EngineState {
  cash: number
  side: QPosSide
  qty: number
  entry: number
  entryTs: number
  entryBar: number
  stop: number | null
  tp: number | null
  entryReason?: string
  feePaid: number
}

function markEquity(s: EngineState, price: number): number {
  if (s.side === 'long') return s.cash + s.qty * price
  if (s.side === 'short') return s.cash - s.qty * price
  return s.cash
}

export function runBacktest(
  bars: Kline[],
  strategy: QStrategyDef,
  params: QParams,
  config: BacktestConfig,
): BacktestResult {
  const warmup = Math.max(1, strategy.warmup(params))
  if (bars.length <= warmup + 2) {
    throw new Error(`K线数量不足：共${bars.length}根，策略预热需要${warmup}根，无法回测`)
  }
  const onBar = strategy.prepare(bars, params)
  const { feeRate, slippagePct, initialCapital, sizePct } = config

  const s: EngineState = {
    cash: initialCapital,
    side: null,
    qty: 0,
    entry: 0,
    entryTs: 0,
    entryBar: 0,
    stop: null,
    tp: null,
    feePaid: 0,
  }
  const trades: QTrade[] = []
  const equity: QEquityPoint[] = []
  let pending: QSignal | null = null
  let peak = initialCapital
  let barsInMarket = 0

  const slipBuy = (p: number) => p * (1 + slippagePct)
  const slipSell = (p: number) => p * (1 - slippagePct)

  const closePosition = (price: number, ts: number, barIdx: number, reason: QExitReason) => {
    const notionalIn = s.qty * s.entry
    const notionalOut = s.qty * price
    const feeIn = notionalIn * feeRate
    const feeOut = notionalOut * feeRate
    const gross = s.side === 'long' ? notionalOut - notionalIn : notionalIn - notionalOut
    const pnl = gross - feeIn - feeOut
    if (s.side === 'long') s.cash += notionalOut - feeOut
    else s.cash -= notionalOut + feeOut
    s.feePaid += feeOut
    trades.push({
      direction: s.side as 'long' | 'short',
      qty: s.qty,
      entry: s.entry,
      exit: price,
      entryTs: s.entryTs,
      exitTs: ts,
      pnl,
      retPct: notionalIn > 0 ? (pnl / notionalIn) * 100 : 0,
      exitReason: reason,
      barsHeld: barIdx - s.entryBar,
      entryReason: s.entryReason,
    })
    s.side = null
    s.qty = 0
    s.stop = null
    s.tp = null
  }

  const openPosition = (side: 'long' | 'short', price: number, ts: number, barIdx: number, sig: QSignal) => {
    const eq = s.cash // 此刻必为空仓（反手时先平后开，cash已结算）
    const notional = (eq * (sig.sizePct ?? sizePct)) / 100
    if (notional <= 0) return
    const qty = notional / price
    const fee = notional * feeRate
    if (side === 'long') s.cash -= notional + fee
    else s.cash += notional - fee
    s.feePaid += fee
    s.side = side
    s.qty = qty
    s.entry = price
    s.entryTs = ts
    s.entryBar = barIdx
    s.stop = sig.stop ?? null
    s.tp = sig.tp ?? null
    s.entryReason = sig.reason
  }

  /** 同向加仓：按权益百分比投入，现金不足自动截断（现货无杠杆）；均价加权，止损/止盈随信号更新 */
  const addPosition = (price: number, sig: QSignal) => {
    if (!s.side || sig.sizePct == null || sig.sizePct <= 0) return
    const eq = markEquity(s, price)
    let notional = (eq * sig.sizePct) / 100
    if (s.side === 'long') notional = Math.min(notional, Math.max(0, s.cash) / (1 + feeRate))
    if (notional <= 0) return
    const addQty = notional / price
    const fee = notional * feeRate
    if (s.side === 'long') s.cash -= notional + fee
    else s.cash += notional - fee
    s.feePaid += fee
    s.entry = (s.entry * s.qty + price * addQty) / (s.qty + addQty)
    s.qty += addQty
    if (sig.stop !== undefined) s.stop = sig.stop
    if (sig.tp !== undefined) s.tp = sig.tp
  }

  for (let i = warmup + 1; i < bars.length; i++) {
    const bar = bars[i]

    // 1) 执行上一根收盘产生的信号：本根开盘价成交
    if (pending) {
      const sig = pending
      pending = null
      const want = sig.target
      const cur = s.side ?? 'flat'
      if (want !== cur) {
        if (s.side === 'long') closePosition(slipSell(bar.open), bar.timestamp, i, '信号')
        else if (s.side === 'short') closePosition(slipBuy(bar.open), bar.timestamp, i, '信号')
        if (want === 'long') openPosition('long', slipBuy(bar.open), bar.timestamp, i, sig)
        else if (want === 'short') openPosition('short', slipSell(bar.open), bar.timestamp, i, sig)
      } else if (want === 'long' && s.side === 'long') {
        addPosition(slipBuy(bar.open), sig)
      } else if (want === 'short' && s.side === 'short') {
        addPosition(slipSell(bar.open), sig)
      }
    }

    // 2) 止损/止盈判定（含开仓当根；同根双触发保守按止损）
    if (s.side === 'long') {
      if (s.stop != null && bar.low <= s.stop) closePosition(slipSell(s.stop), bar.timestamp, i, '止损')
      else if (s.tp != null && bar.high >= s.tp) closePosition(s.tp, bar.timestamp, i, '止盈')
    } else if (s.side === 'short') {
      if (s.stop != null && bar.high >= s.stop) closePosition(slipBuy(s.stop), bar.timestamp, i, '止损')
      else if (s.tp != null && bar.low <= s.tp) closePosition(s.tp, bar.timestamp, i, '止盈')
    }

    // 3) 收盘时刻计算新信号（下一根开盘执行）
    const sig = onBar(i, s.side)
    if (sig) pending = sig

    // 4) 收盘 mark-to-market 记录权益
    if (s.side) barsInMarket++
    const eq = markEquity(s, bar.close)
    if (eq > peak) peak = eq
    equity.push({ ts: bar.timestamp, equity: eq, drawdown: peak > 0 ? eq / peak - 1 : 0 })
  }

  // 数据末尾强制平仓
  const last = bars[bars.length - 1]
  if (s.side) {
    const px = s.side === 'long' ? slipSell(last.close) : slipBuy(last.close)
    closePosition(px, last.timestamp, bars.length - 1, '收盘')
    const eq = markEquity(s, last.close)
    if (equity.length > 0) {
      const lastPt = equity[equity.length - 1]
      lastPt.equity = eq
      if (eq > peak) peak = eq
      lastPt.drawdown = peak > 0 ? eq / peak - 1 : 0
    }
  }

  const finalEquity = s.cash
  const metrics = computeMetrics({
    equity,
    trades,
    initialCapital,
    finalEquity,
    bars,
    warmup,
    barsInMarket,
    feePaid: s.feePaid,
  })

  return {
    config,
    params,
    strategyId: strategy.id,
    bars: bars.length,
    warmupBars: warmup,
    fromTs: bars[0].timestamp,
    toTs: last.timestamp,
    trades,
    equity,
    metrics,
    finalEquity,
  }
}
