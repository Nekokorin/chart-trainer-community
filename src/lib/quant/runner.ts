import { binanceGet, fetchKlines, Kline } from '../binance'
import { TF_MS, TimeframeKey } from '../timeframes'
import { getStrategy } from './strategies'
import { QEquityPoint, QParams, QPosSide, QSignal } from './types'

/**
 * 模拟盘 Runner（P3）：策略接实时行情空跑，纸面撮合，不碰任何真钱。
 * 模块单例、面板关闭照跑、观察者通知UI；
 * 时序语义对齐回测引擎：信号收盘产生→下根开盘成交（实时=收盘检测到后按现价成交，
 * 现价≈下根开盘）；止损=停损市价加不利滑点、止盈=限价原价；错过的K线按回测循环逐根补算——
 * 这保证「模拟盘的成交」与「同段数据的回测」完全一致，可互相验证。
 */

export interface RunnerConfig {
  strategyId: string
  params: QParams
  symbol: string
  tf: TimeframeKey
  feeRate: number
  slippagePct: number
  sizePct: number
  initialCapital: number
  pollSec: number
}

export interface RunnerPosition {
  side: 'long' | 'short'
  qty: number
  entry: number
  stop: number | null
  tp: number | null
  entryTs: number
  reason?: string
}

export interface RunnerTrade {
  direction: 'long' | 'short'
  qty: number
  entry: number
  exit: number
  entryTs: number
  exitTs: number
  pnl: number
  retPct: number
  exitReason: string
}

export interface RunnerLogItem {
  ts: number
  msg: string
}

export interface RunnerState {
  running: boolean
  startedAt: number | null
  cfg: RunnerConfig | null
  cash: number
  position: RunnerPosition | null
  /** 已处理的最后一根收盘K线时间戳 */
  lastBarTs: number
  /** 上一根收盘产生、待执行的信号（正常实时会立刻按现价成交，仅补算跨程中转用） */
  pending: QSignal | null
  trades: RunnerTrade[]
  equity: QEquityPoint[]
  peak: number
  log: RunnerLogItem[]
  lastPrice: number | null
  lastError: string | null
}

const STORE_KEY = 'quant-runner-v1'
const MAX_LOG = 200
const MAX_EQUITY = 5000

/** 账本（纯数据，补算函数只碰这个，方便单测） */
export interface RunnerBook {
  cash: number
  position: RunnerPosition | null
  trades: RunnerTrade[]
}

interface Costs {
  feeRate: number
  slippagePct: number
  sizePct: number
}

const slipBuy = (p: number, s: number) => p * (1 + s)
const slipSell = (p: number, s: number) => p * (1 - s)

export function bookEquity(b: RunnerBook, price: number): number {
  if (b.position?.side === 'long') return b.cash + b.position.qty * price
  if (b.position?.side === 'short') return b.cash - b.position.qty * price
  return b.cash
}

function closeBookPosition(b: RunnerBook, price: number, ts: number, reason: string, costs: Costs): string {
  const p = b.position!
  const notionalIn = p.qty * p.entry
  const notionalOut = p.qty * price
  const feeIn = notionalIn * costs.feeRate
  const feeOut = notionalOut * costs.feeRate
  const gross = p.side === 'long' ? notionalOut - notionalIn : notionalIn - notionalOut
  const pnl = gross - feeIn - feeOut
  if (p.side === 'long') b.cash += notionalOut - feeOut
  else b.cash -= notionalOut + feeOut
  b.trades.push({
    direction: p.side,
    qty: p.qty,
    entry: p.entry,
    exit: price,
    entryTs: p.entryTs,
    exitTs: ts,
    pnl,
    retPct: notionalIn > 0 ? (pnl / notionalIn) * 100 : 0,
    exitReason: reason,
  })
  b.position = null
  return `${reason}平仓 @${price.toFixed(2)}，盈亏 ${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}U`
}

function openBookPosition(
  b: RunnerBook,
  side: 'long' | 'short',
  price: number,
  ts: number,
  sig: QSignal,
  costs: Costs,
): string {
  const notional = (b.cash * (sig.sizePct ?? costs.sizePct)) / 100
  const qty = notional / price
  const fee = notional * costs.feeRate
  if (side === 'long') b.cash -= notional + fee
  else b.cash += notional - fee
  b.position = {
    side,
    qty,
    entry: price,
    stop: sig.stop ?? null,
    tp: sig.tp ?? null,
    entryTs: ts,
    reason: sig.reason,
  }
  return `开${side === 'long' ? '多' : '空'} @${price.toFixed(2)}，数量 ${qty.toPrecision(5)}${sig.stop != null ? `，止损 ${sig.stop.toFixed(2)}` : ''}`
}

/** 同向加仓（与回测引擎addPosition同语义：现金截断、均价加权、止损随信号更新） */
function addBookPosition(b: RunnerBook, price: number, sig: QSignal, costs: Costs): string | null {
  const p = b.position
  if (!p || sig.sizePct == null || sig.sizePct <= 0) return null
  const eq = bookEquity(b, price)
  let notional = (eq * sig.sizePct) / 100
  if (p.side === 'long') notional = Math.min(notional, Math.max(0, b.cash) / (1 + costs.feeRate))
  if (notional <= 0) return null
  const addQty = notional / price
  const fee = notional * costs.feeRate
  if (p.side === 'long') b.cash -= notional + fee
  else b.cash += notional - fee
  p.entry = (p.entry * p.qty + price * addQty) / (p.qty + addQty)
  p.qty += addQty
  if (sig.stop !== undefined) p.stop = sig.stop ?? null
  if (sig.tp !== undefined) p.tp = sig.tp ?? null
  return `加仓 @${price.toFixed(2)}，新均价 ${p.entry.toFixed(2)}`
}

/** 执行一个目标信号（先平后开；同向带sizePct=加仓），返回日志行 */
function executeSignal(b: RunnerBook, sig: QSignal, price: number, ts: number, costs: Costs): string[] {
  const out: string[] = []
  const want = sig.target
  const cur = b.position?.side ?? 'flat'
  if (want === cur) {
    if ((want === 'long' || want === 'short') && b.position) {
      const px = want === 'long' ? slipBuy(price, costs.slippagePct) : slipSell(price, costs.slippagePct)
      const msg = addBookPosition(b, px, sig, costs)
      if (msg) out.push(msg)
    }
    return out
  }
  if (b.position?.side === 'long') out.push(closeBookPosition(b, slipSell(price, costs.slippagePct), ts, '信号', costs))
  else if (b.position?.side === 'short') out.push(closeBookPosition(b, slipBuy(price, costs.slippagePct), ts, '信号', costs))
  if (want === 'long') out.push(openBookPosition(b, 'long', slipBuy(price, costs.slippagePct), ts, sig, costs))
  else if (want === 'short') out.push(openBookPosition(b, 'short', slipSell(price, costs.slippagePct), ts, sig, costs))
  return out
}

/** 单根K线内的止损/止盈判定（同根双触发保守按止损），返回日志行或null */
function checkStopTpOnBar(b: RunnerBook, bar: Kline, costs: Costs): string | null {
  const p = b.position
  if (!p) return null
  if (p.side === 'long') {
    if (p.stop != null && bar.low <= p.stop) return closeBookPosition(b, slipSell(p.stop, costs.slippagePct), bar.timestamp, '止损', costs)
    if (p.tp != null && bar.high >= p.tp) return closeBookPosition(b, p.tp, bar.timestamp, '止盈', costs)
  } else {
    if (p.stop != null && bar.high >= p.stop) return closeBookPosition(b, slipBuy(p.stop, costs.slippagePct), bar.timestamp, '止损', costs)
    if (p.tp != null && bar.low <= p.tp) return closeBookPosition(b, p.tp, bar.timestamp, '止盈', costs)
  }
  return null
}

/**
 * 补算：把 [startIdx, bars.length) 的已收盘K线按回测循环逐根处理（与engine.ts同序：
 * 开盘执行pending → 判止损止盈 → 收盘算信号）。返回遗留pending（最后一根收盘产生的信号）。
 * 纯函数（只动book），单测用它对照回测引擎结果。
 */
export function replayClosedBars(
  book: RunnerBook,
  bars: Kline[],
  startIdx: number,
  strategyId: string,
  params: QParams,
  costs: Costs,
  pendingIn: QSignal | null,
  onEvent?: (ts: number, msg: string) => void,
): QSignal | null {
  const strategy = getStrategy(strategyId)
  const prepare = strategy.prepare(bars, params)
  const warmup = strategy.warmup(params)
  let pending = pendingIn
  for (let i = Math.max(startIdx, warmup + 1); i < bars.length; i++) {
    const bar = bars[i]
    if (pending) {
      for (const msg of executeSignal(book, pending, bar.open, bar.timestamp, costs)) onEvent?.(bar.timestamp, msg)
      pending = null
    }
    const hit = checkStopTpOnBar(book, bar, costs)
    if (hit) onEvent?.(bar.timestamp, hit)
    const pos: QPosSide = book.position?.side ?? null
    const sig = prepare(i, pos)
    if (sig) pending = sig
  }
  return pending
}

// ---------------- 引擎单例 ----------------

type Native = {
  storeGet: (k: string) => Promise<unknown>
  storeSet: (k: string, v: unknown) => Promise<void>
}

function native(): Native | null {
  const w = window as unknown as { trainerNative?: Native }
  return w.trainerNative && typeof w.trainerNative.storeGet === 'function' ? w.trainerNative : null
}

function blankState(): RunnerState {
  return {
    running: false,
    startedAt: null,
    cfg: null,
    cash: 0,
    position: null,
    lastBarTs: 0,
    pending: null,
    trades: [],
    equity: [],
    peak: 0,
    log: [],
    lastPrice: null,
    lastError: null,
  }
}

class QuantRunnerEngine {
  private st: RunnerState = blankState()
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners = new Set<(s: RunnerState) => void>()
  private hydrated = false

  subscribe(fn: (s: RunnerState) => void): () => void {
    this.listeners.add(fn)
    fn(this.snapshot())
    return () => this.listeners.delete(fn)
  }

  snapshot(): RunnerState {
    return { ...this.st, trades: [...this.st.trades], log: [...this.st.log], equity: [...this.st.equity] }
  }

  private notify() {
    const snap = this.snapshot()
    for (const fn of this.listeners) fn(snap)
  }

  private logMsg(ts: number, msg: string) {
    this.st.log.push({ ts, msg })
    if (this.st.log.length > MAX_LOG) this.st.log = this.st.log.slice(-MAX_LOG)
  }

  private async persist(wasRunning = this.st.running) {
    const data = { ...this.st, running: false, wasRunning }
    try {
      const n = native()
      if (n) await n.storeSet(STORE_KEY, data)
      else localStorage.setItem(STORE_KEY, JSON.stringify(data))
    } catch {
      // 持久化失败不致命
    }
  }

  private async hydrate(): Promise<{ wasRunning: boolean }> {
    if (this.hydrated) return { wasRunning: false }
    this.hydrated = true
    try {
      const n = native()
      const raw = n ? await n.storeGet(STORE_KEY) : JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null')
      if (raw && typeof raw === 'object') {
        const { wasRunning, ...saved } = raw as RunnerState & { wasRunning?: boolean }
        this.st = { ...blankState(), ...saved, running: false }
        return { wasRunning: !!wasRunning }
      }
    } catch {
      // 损坏则从空账本开始
    }
    return { wasRunning: false }
  }

  /** App启动时调用：上次是运行状态则自动续跑（仅模拟撮合） */
  async resumeIfWasRunning() {
    const { wasRunning } = await this.hydrate()
    if (wasRunning && this.st.cfg && !this.st.running) {
      this.logMsg(Date.now(), '应用重启，自动续跑（错过的K线将补算）')
      this.startLoop()
    } else {
      this.notify()
    }
  }

  async start(cfg: RunnerConfig) {
    await this.hydrate()
    if (this.st.running) return
    getStrategy(cfg.strategyId) // 无效id直接抛
    this.st = {
      ...blankState(),
      cfg,
      cash: cfg.initialCapital,
      peak: cfg.initialCapital,
      log: this.st.log, // 历史日志保留
    }
    this.logMsg(Date.now(), `启动模拟盘：${cfg.symbol} ${cfg.tf} · ${cfg.strategyId} ${JSON.stringify(cfg.params)} · 本金 $${cfg.initialCapital}`)
    this.startLoop()
  }

  private startLoop() {
    this.st.running = true
    this.st.startedAt = this.st.startedAt ?? Date.now()
    this.notify()
    void this.persist()
    const tick = async () => {
      if (!this.st.running) return
      await this.poll()
      if (this.st.running) this.timer = setTimeout(tick, (this.st.cfg?.pollSec ?? 20) * 1000)
    }
    void tick()
  }

  stop() {
    if (!this.st.running) return
    this.st.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.logMsg(Date.now(), '已停止（持仓保留在纸面账本，重新启动会继续管理）')
    void this.persist(false)
    this.notify()
  }

  /** 清空纸面账本（须停止状态） */
  async resetAccount() {
    if (this.st.running) return
    this.st = { ...blankState(), log: this.st.log }
    this.logMsg(Date.now(), '纸面账本已清空')
    await this.persist(false)
    this.notify()
  }

  private book(): RunnerBook {
    return { cash: this.st.cash, position: this.st.position, trades: this.st.trades }
  }

  private absorbBook(b: RunnerBook) {
    this.st.cash = b.cash
    this.st.position = b.position
    this.st.trades = b.trades
  }

  private async poll() {
    const cfg = this.st.cfg!
    const costs: Costs = { feeRate: cfg.feeRate, slippagePct: cfg.slippagePct, sizePct: cfg.sizePct }
    try {
      const strategy = getStrategy(cfg.strategyId)
      const warmup = strategy.warmup(cfg.params)
      const limit = Math.min(1000, warmup + 80)
      const window = await fetchKlines(cfg.symbol, cfg.tf, { limit })
      const now = Date.now()
      const closed = window.filter((k) => k.timestamp + TF_MS[cfg.tf] <= now)
      if (closed.length < warmup + 2) throw new Error(`历史K线不足（${closed.length}<${warmup + 2}），无法计算指标`)

      const ticker = await binanceGet<{ price: string }>(`/api/v3/ticker/price?symbol=${cfg.symbol}`)
      const price = Number(ticker.price)
      this.st.lastPrice = price

      const book = this.book()
      const newestTs = closed[closed.length - 1].timestamp

      if (newestTs > this.st.lastBarTs) {
        // 有新收盘K线（可能多根=补算）：按回测循环逐根处理
        let startIdx = closed.findIndex((k) => k.timestamp > this.st.lastBarTs)
        if (this.st.lastBarTs === 0) startIdx = closed.length - 1 // 首轮：只从最新一根开始，不追历史
        const missed = closed.length - startIdx
        if (missed > 1) this.logMsg(now, `补算错过的 ${missed - 1} 根K线`)
        const pending = replayClosedBars(book, closed, startIdx, cfg.strategyId, cfg.params, costs, this.st.pending, (ts, msg) =>
          this.logMsg(ts, msg),
        )
        // 最新收盘产生的信号：立刻按现价成交（现价≈下一根开盘）
        if (pending) {
          for (const msg of executeSignal(book, pending, price, now, costs)) this.logMsg(now, msg)
        }
        this.st.pending = null
        this.st.lastBarTs = newestTs
        // 每根收盘记一个权益点
        for (let i = Math.max(0, closed.length - missed); i < closed.length; i++) {
          const eq = bookEquity(book, closed[i].close)
          if (eq > this.st.peak) this.st.peak = eq
          this.st.equity.push({ ts: closed[i].timestamp, equity: eq, drawdown: this.st.peak > 0 ? eq / this.st.peak - 1 : 0 })
        }
        if (this.st.equity.length > MAX_EQUITY) this.st.equity = this.st.equity.slice(-MAX_EQUITY)
      } else {
        // 无新K线：现价盯止损/止盈（用现价构造“即时bar”判定，成交按止损价/止盈价）
        const instant: Kline = { timestamp: now, open: price, high: price, low: price, close: price, volume: 0 }
        const hit = checkStopTpOnBar(book, instant, costs)
        if (hit) this.logMsg(now, hit)
      }

      this.absorbBook(book)
      this.st.lastError = null
      await this.persist()
      this.notify()
    } catch (e) {
      this.st.lastError = e instanceof Error ? e.message : String(e)
      this.logMsg(Date.now(), `⚠ ${this.st.lastError}（下轮重试）`)
      this.notify()
    }
  }
}

export const quantRunner = new QuantRunnerEngine()
