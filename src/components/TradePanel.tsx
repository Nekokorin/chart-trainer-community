import { useState } from 'react'
import { Account, FEE_RATE, grossUnrealized } from '../lib/trading'
import { guessPricePrecision } from '../lib/binance'

interface Props {
  account: Account
  currentPrice: number | null
  onOpenOrder: () => void
  onCloseMarket: () => void
  onMoveStop: (p: number) => void
  onMoveTp: (p: number | null) => void
  onAdd: (notional: number) => void
  onReduce: (pct: number) => void
  onResetAccount: () => void
}

function fmtPrice(p: number): string {
  return p.toFixed(guessPricePrecision(p))
}

function fmtUsd(v: number): string {
  const sign = v >= 0 ? '+' : ''
  return `${sign}${v.toFixed(2)}`
}

export default function TradePanel(props: Props) {
  const { account, currentPrice } = props
  const [newStopStr, setNewStopStr] = useState('')
  const [newTpStr, setNewTpStr] = useState('')
  const [addStr, setAddStr] = useState('')
  const [reduceStr, setReduceStr] = useState('')

  const pos = account.position
  const unreal = pos && currentPrice != null ? grossUnrealized(pos, currentPrice) : 0
  const equity = account.balance + unreal

  // 加仓预览：新均价 + 若打止损的总盈亏（验证"不滚仓亏损"）
  const addPreview = (() => {
    if (!pos || currentPrice == null) return null
    const notional = parseFloat(addStr)
    if (!isFinite(notional) || notional <= 0) return null
    const addQty = notional / currentPrice
    const qty = pos.qty + addQty
    const entry = (pos.entry * pos.qty + currentPrice * addQty) / qty
    const grossAtStop = pos.direction === 'long' ? (pos.stop - entry) * qty : (entry - pos.stop) * qty
    const pnlAtStop = grossAtStop - FEE_RATE * qty * (entry + pos.stop)
    return { entry, pnlAtStop, rollLoss: unreal > 0 && pnlAtStop < 0 }
  })()

  return (
    <aside className="trade-panel">
      <div className="tp-account">
        <div>
          <span className="tp-k">余额</span>
          <span className="tp-v">{account.balance.toFixed(2)}</span>
        </div>
        <div>
          <span className="tp-k">权益</span>
          <span className="tp-v">{equity.toFixed(2)}</span>
        </div>
        <div>
          <span className="tp-k">本轮盈亏</span>
          <span className={equity >= account.initial ? 'tp-v up' : 'tp-v down'}>
            {fmtUsd(equity - account.initial)}
          </span>
        </div>
        <button
          className="tp-reset"
          title="归档本轮全部交易记录，余额回到初始值"
          onClick={props.onResetAccount}
        >
          ↺
        </button>
      </div>

      {!pos && (
        <button className="tp-order-btn" onClick={props.onOpenOrder}>
          下单
        </button>
      )}

      {pos && (
        <div className="tp-position">
          <div className="tp-pos-title">
            持仓中
            <span className={pos.direction === 'long' ? 'badge long' : 'badge short'}>
              {pos.direction === 'long' ? '多' : '空'}
            </span>
          </div>
          <div className="tp-line">入场 {fmtPrice(pos.entry)} · 数量 {pos.qty.toPrecision(4)}</div>
          <div className="tp-line">
            名义价值 {currentPrice != null ? (pos.qty * currentPrice).toFixed(2) : (pos.qty * pos.entry).toFixed(2)}U
            <span className="tp-sub">（成本 {(pos.qty * pos.entry).toFixed(2)}U）</span>
          </div>
          <div className="tp-line">
            止损 {fmtPrice(pos.stop)}
            {pos.tp != null && ` · 止盈 ${fmtPrice(pos.tp)}`}
          </div>
          <div className="tp-line">
            浮动盈亏{' '}
            <span className={unreal >= 0 ? 'up' : 'down'}>
              {fmtUsd(unreal)}U（{pos.riskUsd > 0 ? (unreal / pos.riskUsd).toFixed(2) : '0'}R）
            </span>
          </div>
          <div className="tp-sub">图上红/绿线可直接拖动改止损止盈，或在下面输入：</div>
          <div className="tp-edit">
            <input value={newStopStr} onChange={(e) => setNewStopStr(e.target.value)} placeholder="新止损" />
            <button
              onClick={() => {
                const p = parseFloat(newStopStr)
                if (isFinite(p) && p > 0) {
                  props.onMoveStop(p)
                  setNewStopStr('')
                }
              }}
            >
              移止损
            </button>
          </div>
          <div className="tp-edit">
            <input value={newTpStr} onChange={(e) => setNewTpStr(e.target.value)} placeholder="新止盈（空=撤销）" />
            <button
              onClick={() => {
                if (newTpStr.trim() === '') {
                  props.onMoveTp(null)
                  return
                }
                const p = parseFloat(newTpStr)
                if (isFinite(p) && p > 0) {
                  props.onMoveTp(p)
                  setNewTpStr('')
                }
              }}
            >
              改止盈
            </button>
          </div>
          <div className="tp-edit">
            <input value={addStr} onChange={(e) => setAddStr(e.target.value)} placeholder="加仓金额（U）" />
            <button
              onClick={() => {
                const n = parseFloat(addStr)
                if (isFinite(n) && n > 0) {
                  props.onAdd(n)
                  setAddStr('')
                }
              }}
            >
              加仓
            </button>
          </div>
          {addPreview && (
            <div className={addPreview.rollLoss ? 'tp-sub warn' : 'tp-sub'}>
              加仓后均价 {fmtPrice(addPreview.entry)} · 若打止损 {fmtUsd(addPreview.pnlAtStop)}U
              {addPreview.rollLoss && ' ⚠ 盈利单将被滚成亏损！'}
            </div>
          )}
          <div className="tp-edit">
            <input value={reduceStr} onChange={(e) => setReduceStr(e.target.value)} placeholder="减仓比例%（如50）" />
            <button
              onClick={() => {
                const p = parseFloat(reduceStr)
                if (isFinite(p) && p > 0 && p <= 100) {
                  props.onReduce(p)
                  setReduceStr('')
                }
              }}
            >
              减仓
            </button>
          </div>
          <button className="tp-close" onClick={props.onCloseMarket}>
            市价平仓
          </button>
          {pos.note && <div className="tp-note">计划：{pos.note}</div>}
        </div>
      )}

      <div className="tp-trades">
        <div className="tp-trades-title">本轮已平仓（{account.trades.length}）</div>
        {[...account.trades].reverse().map((t, i) => (
          <details key={i} className="tp-trade">
            <summary>
              <span className={t.direction === 'long' ? 'badge long' : 'badge short'}>
                {t.direction === 'long' ? '多' : '空'}
              </span>
              <span className={t.pnl >= 0 ? 'up' : 'down'}>
                {fmtUsd(t.pnl)}U（{t.r >= 0 ? '+' : ''}
                {t.r.toFixed(2)}R）
              </span>
              <span className="tp-reason">{t.exitReason}</span>
            </summary>
            <div className="tp-trade-detail">
              入 {fmtPrice(t.entry)} → 出 {fmtPrice(t.exit)}
              {t.note && (
                <>
                  <br />
                  计划：{t.note}
                </>
              )}
            </div>
          </details>
        ))}
      </div>
    </aside>
  )
}
