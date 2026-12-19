import { Kline } from '../binance'

/** 仓位方向：P1 策略只用 long/flat，short 预留 */
export type QSide = 'long' | 'short'
export type QPosSide = QSide | null

/** 策略在某根K线收盘时刻发出的目标状态（null=维持现状） */
export interface QSignal {
  target: 'long' | 'short' | 'flat'
  /** 本次动作投入的资金比例（占当前权益%）。开仓时缺省用config.sizePct；
   *  与当前持仓同向时=加仓（分段建仓/梯子加仓用），可用现金不足时自动截断 */
  sizePct?: number
  /** 保护性止损价（可选）；加仓信号携带时会更新整仓止损 */
  stop?: number | null
  /** 止盈价（可选） */
  tp?: number | null
  /** 信号说明（进交易记录，便于复盘核对） */
  reason?: string
}

export interface QParamDef {
  key: string
  label: string
  def: number
  min: number
  max: number
  step: number
}

export type QParams = Record<string, number>

/**
 * 策略定义。prepare 在回测开始时调用一次（预计算指标数组），
 * 返回逐bar信号函数：输入当前bar下标 i（信号产生于该bar收盘时刻）与当前持仓方向，
 * 输出目标状态或 null（不变）。
 * 反过拟合约束：onBar 只能读 bars[0..i]，绝不允许访问 i 之后的数据（未来函数）。
 */
export interface QStrategyDef {
  id: string
  name: string
  description: string
  params: QParamDef[]
  /** 需要的预热bar数（此前不产生信号，指标未就绪） */
  warmup: (p: QParams) => number
  /** 参数组合校验：返回 null=合法，返回字符串=非法原因（参数扫描时跳过非法组合） */
  validate?: (p: QParams) => string | null
  prepare: (bars: Kline[], p: QParams) => (i: number, pos: QPosSide) => QSignal | null
}

export interface BacktestConfig {
  symbol: string
  tf: string
  /** 单边手续费率（成交名义额×费率），默认 taker 0.05% */
  feeRate: number
  /** 滑点（成交价向不利方向偏移的比例），默认 0.05% */
  slippagePct: number
  initialCapital: number
  /** 每次开仓投入的资金比例（占当前权益 %），P1 无杠杆 */
  sizePct: number
}

export type QExitReason = '信号' | '止损' | '止盈' | '收盘'

export interface QTrade {
  direction: QSide
  qty: number
  /** 已含滑点的实际成交价 */
  entry: number
  exit: number
  entryTs: number
  exitTs: number
  /** 已扣双边手续费与滑点后的净盈亏 */
  pnl: number
  /** 净收益率（相对开仓名义额） */
  retPct: number
  exitReason: QExitReason
  barsHeld: number
  entryReason?: string
}

export interface QEquityPoint {
  ts: number
  /** 当bar收盘 mark-to-market 权益 */
  equity: number
  /** 相对历史峰值的回撤（负数，如 -0.12） */
  drawdown: number
}

export interface BacktestMetrics {
  totalReturnPct: number
  buyHoldReturnPct: number
  cagrPct: number
  maxDrawdownPct: number
  sharpe: number
  winRate: number
  profitFactor: number
  tradeCount: number
  avgTradePct: number
  avgWinPct: number
  avgLossPct: number
  avgBarsHeld: number
  /** 持仓时间占比 % */
  exposurePct: number
  maxConsecLosses: number
  feePaid: number
}

export interface BacktestResult {
  config: BacktestConfig
  params: QParams
  strategyId: string
  bars: number
  warmupBars: number
  fromTs: number
  toTs: number
  trades: QTrade[]
  equity: QEquityPoint[]
  metrics: BacktestMetrics
  finalEquity: number
}
