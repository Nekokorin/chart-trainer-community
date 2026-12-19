import { Kline } from './binance'

export type Direction = 'long' | 'short'

export interface PendingOrder {
  direction: Direction
  limitPrice: number
  stop: number
  tp: number | null
  qty: number
  riskUsd: number
  note: string
  tag: string | null
}

export interface Position {
  direction: Direction
  qty: number
  entry: number
  stop: number
  tp: number | null
  riskUsd: number // 开仓时初始风险（R 的分母），移动止损不改变它
  note: string
  tag: string | null // setup标签（弹簧/突破回踩…），统计归因用
  entryTs: number
  executions: Execution[] // 本仓位全部成交明细（开/加/减）
}

export type ExitReason = '止损' | '止盈' | '手动' | '减仓'

export type ExecKind = '开仓' | '加仓' | '减仓' | '平仓' | '止损' | '止盈'

/** 单笔成交明细（复盘跳转K线标注用） */
export interface Execution {
  kind: ExecKind
  price: number
  qty: number
  ts: number
  pnl?: number
}

export interface ClosedTrade {
  direction: Direction
  qty: number
  entry: number
  exit: number
  entryTs: number
  exitTs: number
  pnl: number // 已扣双边手续费
  r: number
  exitReason: ExitReason
  note: string
  tag: string | null
  executions?: Execution[] // 含最终出场的完整成交链（老记录可能没有）
}

export interface Account {
  initial: number
  balance: number
  position: Position | null
  pending: PendingOrder | null
  trades: ClosedTrade[]
}

/** 单边 taker 手续费 0.05%（币安U本位合约档位，简化不模拟滑点） */
export const FEE_RATE = 0.0005

export function newAccount(initial = 10_000): Account {
  return { initial, balance: initial, position: null, pending: null, trades: [] }
}

// ---- 账户余额持久化：余额只在手动重置时归零，开新盘/重启程序都延续 ----
const ACCOUNT_KEY = 'chart-trainer-account-v1'

export function loadPersistedAccount(): Account {
  try {
    const raw = localStorage.getItem(ACCOUNT_KEY)
    if (raw) {
      const { initial, balance } = JSON.parse(raw)
      if (typeof balance === 'number' && isFinite(balance)) {
        return { ...newAccount(typeof initial === 'number' ? initial : undefined), balance }
      }
    }
  } catch {
    // 损坏时回到新账户
  }
  return newAccount()
}

export function persistAccount(acc: Account) {
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ initial: acc.initial, balance: acc.balance }))
}

/** 按固定风险算仓位：风险金额 = 余额×风险% ，数量 = 风险金额 / 单位止损距离 */
export function computeQty(balance: number, riskPct: number, entry: number, stop: number): number {
  const dist = Math.abs(entry - stop)
  if (dist <= 0) return 0
  return (balance * riskPct) / 100 / dist
}

export function grossUnrealized(pos: Position, price: number): number {
  return pos.direction === 'long'
    ? (price - pos.entry) * pos.qty
    : (pos.entry - price) * pos.qty
}

function withClosed(acc: Account, exit: number, ts: number, reason: ExitReason): Account {
  const pos = acc.position
  if (!pos) return acc
  const gross = grossUnrealized(pos, exit)
  const fees = FEE_RATE * pos.qty * (pos.entry + exit)
  const pnl = gross - fees
  const exitExec: Execution = {
    kind: reason === '手动' ? '平仓' : reason === '减仓' ? '减仓' : reason,
    price: exit,
    qty: pos.qty,
    ts,
    pnl,
  }
  const trade: ClosedTrade = {
    direction: pos.direction,
    qty: pos.qty,
    entry: pos.entry,
    exit,
    entryTs: pos.entryTs,
    exitTs: ts,
    pnl,
    r: pos.riskUsd > 0 ? pnl / pos.riskUsd : 0,
    exitReason: reason,
    note: pos.note,
    tag: pos.tag,
    executions: [...pos.executions, exitExec],
  }
  return {
    ...acc,
    balance: acc.balance + pnl,
    position: null,
    trades: [...acc.trades, trade],
  }
}

/**
 * 每揭示一根新K线跑一次：先判挂单成交，再判止损/止盈。
 * 同一根K线同时扫到止损和止盈时，保守起见按止损算。
 */
export function processBar(acc: Account, bar: Kline): Account {
  let a = acc
  if (a.pending) {
    const o = a.pending
    const filled = o.direction === 'long' ? bar.low <= o.limitPrice : bar.high >= o.limitPrice
    if (filled) {
      a = {
        ...a,
        pending: null,
        position: {
          direction: o.direction,
          qty: o.qty,
          entry: o.limitPrice,
          stop: o.stop,
          tp: o.tp,
          riskUsd: o.riskUsd,
          note: o.note,
          tag: o.tag,
          entryTs: bar.timestamp,
          executions: [{ kind: '开仓', price: o.limitPrice, qty: o.qty, ts: bar.timestamp }],
        },
      }
    }
  }
  if (a.position) {
    const p = a.position
    const stopHit = p.direction === 'long' ? bar.low <= p.stop : bar.high >= p.stop
    const tpHit =
      p.tp != null && (p.direction === 'long' ? bar.high >= p.tp : bar.low <= p.tp)
    if (stopHit) a = withClosed(a, p.stop, bar.timestamp, '止损')
    else if (tpHit) a = withClosed(a, p.tp!, bar.timestamp, '止盈')
  }
  return a
}

export function openPosition(acc: Account, pos: Position): Account {
  if (acc.position || acc.pending) return acc
  return { ...acc, position: pos }
}

export function placeLimit(acc: Account, order: PendingOrder): Account {
  if (acc.position || acc.pending) return acc
  return { ...acc, pending: order }
}

export function cancelPending(acc: Account): Account {
  return { ...acc, pending: null }
}

export function closeAtMarket(acc: Account, price: number, ts: number): Account {
  return withClosed(acc, price, ts, '手动')
}

/** 加仓：市价加量，均价按加权重算；风险基数重算 = 总量×当前止损距离 */
export function addToPosition(acc: Account, addQty: number, price: number, ts: number): Account {
  const p = acc.position
  if (!p || addQty <= 0) return acc
  const qty = p.qty + addQty
  const entry = (p.entry * p.qty + price * addQty) / qty
  const riskUsd = qty * Math.abs(entry - p.stop)
  return {
    ...acc,
    position: {
      ...p,
      qty,
      entry,
      riskUsd,
      executions: [...p.executions, { kind: '加仓', price, qty: addQty, ts }],
    },
  }
}

/** 减仓：市价平掉部分，按比例实现盈亏并入库；剩余仓位风险基数同步缩减 */
export function reducePosition(acc: Account, reduceQty: number, price: number, ts: number): Account {
  const p = acc.position
  if (!p || reduceQty <= 0) return acc
  if (reduceQty >= p.qty - 1e-12) return closeAtMarket(acc, price, ts)
  const gross = p.direction === 'long' ? (price - p.entry) * reduceQty : (p.entry - price) * reduceQty
  const fees = FEE_RATE * reduceQty * (p.entry + price)
  const pnl = gross - fees
  const riskShare = reduceQty * Math.abs(p.entry - p.stop)
  const reduceExec: Execution = { kind: '减仓', price, qty: reduceQty, ts, pnl }
  const trade: ClosedTrade = {
    direction: p.direction,
    qty: reduceQty,
    entry: p.entry,
    exit: price,
    entryTs: p.entryTs,
    exitTs: ts,
    pnl,
    r: riskShare > 0 ? pnl / riskShare : 0,
    exitReason: '减仓',
    note: p.note,
    tag: p.tag,
    executions: [...p.executions, reduceExec],
  }
  const remQty = p.qty - reduceQty
  return {
    ...acc,
    balance: acc.balance + pnl,
    position: {
      ...p,
      qty: remQty,
      riskUsd: remQty * Math.abs(p.entry - p.stop),
      executions: [...p.executions, reduceExec],
    },
    trades: [...acc.trades, trade],
  }
}

export function moveStop(acc: Account, newStop: number): Account {
  if (!acc.position) return acc
  return { ...acc, position: { ...acc.position, stop: newStop } }
}

export function moveTp(acc: Account, newTp: number | null): Account {
  if (!acc.position) return acc
  return { ...acc, position: { ...acc.position, tp: newTp } }
}
