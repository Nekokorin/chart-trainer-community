import { Kline } from '../binance'
import { BacktestMetrics, QEquityPoint, QTrade } from './types'

const MS_PER_YEAR = 365 * 24 * 60 * 60 * 1000

interface MetricsInput {
  equity: QEquityPoint[]
  trades: QTrade[]
  initialCapital: number
  finalEquity: number
  bars: Kline[]
  warmup: number
  barsInMarket: number
  feePaid: number
}

export function computeMetrics(inp: MetricsInput): BacktestMetrics {
  const { equity, trades, initialCapital, finalEquity, bars, warmup, barsInMarket, feePaid } = inp
  const totalReturnPct = (finalEquity / initialCapital - 1) * 100

  // 基准：同期买入持有（首个可交易bar开盘买入 → 最后收盘），同样计一次双边成本近似可忽略
  const firstOpen = bars[warmup + 1]?.open ?? bars[0].open
  const lastClose = bars[bars.length - 1].close
  const buyHoldReturnPct = (lastClose / firstOpen - 1) * 100

  const spanMs = bars[bars.length - 1].timestamp - bars[warmup + 1].timestamp
  const cagrPct =
    spanMs > 0 && finalEquity > 0
      ? (Math.pow(finalEquity / initialCapital, MS_PER_YEAR / spanMs) - 1) * 100
      : 0

  let maxDrawdownPct = 0
  for (const p of equity) if (p.drawdown < maxDrawdownPct) maxDrawdownPct = p.drawdown
  maxDrawdownPct *= 100

  // 夏普：逐bar收益率年化（rf=0）
  let sharpe = 0
  if (equity.length > 2) {
    const rets: number[] = []
    for (let i = 1; i < equity.length; i++) {
      const prev = equity[i - 1].equity
      if (prev > 0) rets.push(equity[i].equity / prev - 1)
    }
    const mean = rets.reduce((s, r) => s + r, 0) / rets.length
    const variance = rets.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (rets.length - 1)
    const sd = Math.sqrt(variance)
    if (sd > 0) {
      const barMs = spanMs / (equity.length - 1)
      sharpe = (mean / sd) * Math.sqrt(MS_PER_YEAR / barMs)
    }
  }

  const wins = trades.filter((t) => t.pnl > 0)
  const losses = trades.filter((t) => t.pnl <= 0)
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0)
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0))
  const winRate = trades.length > 0 ? (wins.length / trades.length) * 100 : 0
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0
  const avgTradePct = trades.length > 0 ? trades.reduce((s, t) => s + t.retPct, 0) / trades.length : 0
  const avgWinPct = wins.length > 0 ? wins.reduce((s, t) => s + t.retPct, 0) / wins.length : 0
  const avgLossPct = losses.length > 0 ? losses.reduce((s, t) => s + t.retPct, 0) / losses.length : 0
  const avgBarsHeld = trades.length > 0 ? trades.reduce((s, t) => s + t.barsHeld, 0) / trades.length : 0
  const tradableBars = bars.length - warmup - 1
  const exposurePct = tradableBars > 0 ? (barsInMarket / tradableBars) * 100 : 0

  let maxConsecLosses = 0
  let run = 0
  for (const t of trades) {
    if (t.pnl <= 0) {
      run++
      if (run > maxConsecLosses) maxConsecLosses = run
    } else run = 0
  }

  return {
    totalReturnPct,
    buyHoldReturnPct,
    cagrPct,
    maxDrawdownPct,
    sharpe,
    winRate,
    profitFactor,
    tradeCount: trades.length,
    avgTradePct,
    avgWinPct,
    avgLossPct,
    avgBarsHeld,
    exposurePct,
    maxConsecLosses,
    feePaid,
  }
}
