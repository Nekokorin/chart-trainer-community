import { useMemo, useState } from 'react'
import { Kline } from '../lib/binance'
import RiskRewardChart from './RiskRewardChart'

type Direction = 'long' | 'short'
type PositionMode = 'notional' | 'quantity'

interface Props {
  symbol: string
  timeframe: string
  klines: Kline[]
  initialPrice: number | null
  onClose: () => void
}

interface CalcResult {
  entry: number | null
  takeProfit: number | null
  stopLoss: number | null
  quantity: number | null
  notional: number | null
  profit: number | null
  loss: number | null
  rewardRisk: number | null
  takeProfitPct: number | null
  stopLossPct: number | null
  takeProfitIssue: string | null
  stopLossIssue: string | null
}

const cleanInitialPrice = (price: number | null) =>
  price != null && isFinite(price) && price > 0 ? String(Number(price.toPrecision(10))) : ''

const fmtAmount = (value: number) =>
  value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: value < 1 ? 4 : 2,
  })

const fmtQuantity = (value: number) =>
  value.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  })

function NumberField({
  label,
  value,
  onChange,
  placeholder,
  unit,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder: string
  unit: string
}) {
  return (
    <label className="rrc-field">
      <span>{label}</span>
      <div className="rrc-input-wrap">
        <input
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
        <em>{unit}</em>
      </div>
    </label>
  )
}

const positiveNumber = (value: string): number | null => {
  const number = Number(value)
  return value.trim() && isFinite(number) && number > 0 ? number : null
}

export default function RiskRewardCalculator({ symbol, timeframe, klines, initialPrice, onClose }: Props) {
  const [direction, setDirection] = useState<Direction>('long')
  const [positionMode, setPositionMode] = useState<PositionMode>('notional')
  const [entry, setEntry] = useState(() => cleanInitialPrice(initialPrice))
  const [position, setPosition] = useState('')
  const [takeProfit, setTakeProfit] = useState('')
  const [stopLoss, setStopLoss] = useState('')

  const calculation = useMemo<CalcResult>(() => {
    const entryPrice = positiveNumber(entry)
    const positionValue = positiveNumber(position)
    const takeProfitPrice = positiveNumber(takeProfit)
    const stopLossPrice = positiveNumber(stopLoss)
    const quantity =
      entryPrice != null && positionValue != null
        ? positionMode === 'notional'
          ? positionValue / entryPrice
          : positionValue
        : null
    const notional = quantity != null && entryPrice != null ? quantity * entryPrice : null

    let takeProfitIssue: string | null = null
    let stopLossIssue: string | null = null
    let takeProfitPct: number | null = null
    let stopLossPct: number | null = null
    let profit: number | null = null
    let loss: number | null = null

    if (entryPrice != null && takeProfitPrice != null) {
      const valid = direction === 'long' ? takeProfitPrice > entryPrice : takeProfitPrice < entryPrice
      if (!valid) takeProfitIssue = direction === 'long' ? '做多止盈价应高于开仓价' : '做空止盈价应低于开仓价'
      else {
        const distance = direction === 'long' ? takeProfitPrice - entryPrice : entryPrice - takeProfitPrice
        takeProfitPct = (distance / entryPrice) * 100
        if (quantity != null) profit = quantity * distance
      }
    }

    if (entryPrice != null && stopLossPrice != null) {
      const valid = direction === 'long' ? stopLossPrice < entryPrice : stopLossPrice > entryPrice
      if (!valid) stopLossIssue = direction === 'long' ? '做多止损价应低于开仓价' : '做空止损价应高于开仓价'
      else {
        const distance = direction === 'long' ? entryPrice - stopLossPrice : stopLossPrice - entryPrice
        stopLossPct = (distance / entryPrice) * 100
        if (quantity != null) loss = quantity * distance
      }
    }

    return {
      entry: entryPrice,
      takeProfit: takeProfitPrice,
      stopLoss: stopLossPrice,
      quantity,
      notional,
      profit,
      loss,
      rewardRisk: takeProfitPct != null && stopLossPct != null ? takeProfitPct / stopLossPct : null,
      takeProfitPct,
      stopLossPct,
      takeProfitIssue,
      stopLossIssue,
    }
  }, [direction, positionMode, entry, position, takeProfit, stopLoss])

  const useCurrentPrice = () => {
    const value = cleanInitialPrice(initialPrice)
    if (value) setEntry(value)
  }

  const clear = () => {
    setEntry('')
    setPosition('')
    setTakeProfit('')
    setStopLoss('')
  }

  const rrClass = calculation.rewardRisk != null
    ? calculation.rewardRisk >= 2
      ? 'good'
      : calculation.rewardRisk >= 1
        ? 'neutral'
        : 'bad'
    : ''

  return (
    <div className="stats-view rrc-view">
      <div className="sv-head">
        <div className="sv-title">盈亏比计算器</div>
        <div className="rrc-symbol">{symbol}</div>
        <div className="sv-actions">
          {initialPrice != null && initialPrice > 0 && <button onClick={useCurrentPrice}>带入当前价</button>}
          <button onClick={clear}>清空</button>
          <button onClick={onClose}>关闭</button>
        </div>
      </div>

      <div className="rrc-body">
        <section className="rrc-card rrc-form-card">
          <h3>交易参数</h3>

          <div className="rrc-toggle-row">
            <span>方向</span>
            <div className="rrc-segment">
              <button className={direction === 'long' ? 'active long' : ''} onClick={() => setDirection('long')}>
                做多
              </button>
              <button className={direction === 'short' ? 'active short' : ''} onClick={() => setDirection('short')}>
                做空
              </button>
            </div>
          </div>

          <NumberField label="开仓价" value={entry} onChange={setEntry} placeholder="例如 100000" unit="价格" />

          <div className="rrc-toggle-row">
            <span>仓位输入</span>
            <div className="rrc-segment">
              <button
                className={positionMode === 'notional' ? 'active' : ''}
                onClick={() => setPositionMode('notional')}
                title="实际名义仓位；合约中通常等于保证金 × 杠杆"
              >
                名义金额
              </button>
              <button
                className={positionMode === 'quantity' ? 'active' : ''}
                onClick={() => setPositionMode('quantity')}
              >
                持仓数量
              </button>
            </div>
          </div>

          <NumberField
            label={positionMode === 'notional' ? '名义仓位金额' : '持仓数量'}
            value={position}
            onChange={setPosition}
            placeholder={positionMode === 'notional' ? '例如 10000' : '例如 0.1'}
            unit={positionMode === 'notional' ? '计价币' : '数量'}
          />
          <NumberField label="止盈价" value={takeProfit} onChange={setTakeProfit} placeholder="输入目标价格" unit="价格" />
          <NumberField label="止损价" value={stopLoss} onChange={setStopLoss} placeholder="输入保护价格" unit="价格" />

          <div className="rrc-form-hint">
            名义仓位是实际持仓价值；如果填写的是合约保证金，请先乘以杠杆倍数。
          </div>
        </section>

        <section className="rrc-card rrc-result-card">
          <h3>实时计算结果</h3>
          <div className="rrc-primary-results">
            <div className={`rrc-result profit ${calculation.takeProfitIssue ? 'invalid' : ''}`}>
              <span>预计盈利金额</span>
              <strong>{calculation.takeProfitIssue ? '无效' : calculation.profit != null ? `+${fmtAmount(calculation.profit)}` : '—'}</strong>
              <em>
                {calculation.takeProfitIssue ??
                  (calculation.takeProfitPct != null
                    ? `止盈幅度 +${calculation.takeProfitPct.toFixed(2)}%${calculation.profit == null ? ' · 填仓位后显示金额' : ''}`
                    : calculation.takeProfit != null
                      ? '填写开仓价后计算'
                      : '填写止盈价后立即显示')}
              </em>
            </div>
            <div className={`rrc-result loss ${calculation.stopLossIssue ? 'invalid' : ''}`}>
              <span>预计亏损金额</span>
              <strong>{calculation.stopLossIssue ? '无效' : calculation.loss != null ? `−${fmtAmount(calculation.loss)}` : '—'}</strong>
              <em>
                {calculation.stopLossIssue ??
                  (calculation.stopLossPct != null
                    ? `止损幅度 −${calculation.stopLossPct.toFixed(2)}%${calculation.loss == null ? ' · 填仓位后显示金额' : ''}`
                    : calculation.stopLoss != null
                      ? '填写开仓价后计算'
                      : '填写止损价后立即显示')}
              </em>
            </div>
            <div className={`rrc-result ratio ${rrClass}`}>
              <span>盈亏比（盈利 ÷ 亏损）</span>
              <strong>{calculation.rewardRisk != null ? `${calculation.rewardRisk.toFixed(2)} : 1` : '—'}</strong>
              <em>
                {calculation.rewardRisk != null
                  ? `每承担 1 单位风险，目标盈利 ${calculation.rewardRisk.toFixed(2)} 单位`
                  : '同时填写有效止盈价和止损价后显示'}
              </em>
            </div>
          </div>

          <div className="rrc-details">
            <div>
              <span>开仓价格</span>
              <b>{calculation.entry != null ? fmtAmount(calculation.entry) : '—'}</b>
            </div>
            <div>
              <span>持仓数量</span>
              <b>{calculation.quantity != null ? fmtQuantity(calculation.quantity) : '—'}</b>
            </div>
            <div>
              <span>名义仓位金额</span>
              <b>{calculation.notional != null ? fmtAmount(calculation.notional) : '—'}</b>
            </div>
            <div>
              <span>当前方向</span>
              <b className={direction === 'long' ? 'rrc-long' : 'rrc-short'}>{direction === 'long' ? '做多' : '做空'}</b>
            </div>
          </div>

          <div className="rrc-chart-shell">
            <div className="rrc-chart-head">
              <span>{symbol} · {timeframe.toUpperCase()} K线</span>
              <div className="rrc-chart-legend">
                <i className="entry">开仓</i>
                <i className="profit">止盈</i>
                <i className="loss">止损</i>
              </div>
            </div>
            <div className="rrc-chart-stage">
              <RiskRewardChart
                klines={klines}
                entry={calculation.entry}
                takeProfit={calculation.takeProfit}
                stopLoss={calculation.stopLoss}
                profit={calculation.profit}
                loss={calculation.loss}
              />
              {klines.length === 0 && <div className="rrc-chart-empty">当前标的暂无可显示的K线数据</div>}
            </div>
          </div>

          <div className="rrc-disclaimer">
            按现货／U 本位线性合约计算，结果与输入价格使用相同计价单位；未计手续费、资金费率、滑点和税费。
          </div>
        </section>
      </div>
    </div>
  )
}
