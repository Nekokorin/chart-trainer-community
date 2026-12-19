import { useEffect, useMemo, useRef, useState } from 'react'
import { Direction } from '../lib/trading'
import { guessPricePrecision } from '../lib/binance'
import { loadJournal, usedTags } from '../lib/journal'

interface Props {
  currentPrice: number
  balance: number
  initial: number // 账户初始资金（固定分仓的"份"基准：份恒定不随浮动盈亏变化）
  onConfirm: (
    d: Direction,
    notional: number,
    stop: number,
    tp: number | null,
    note: string,
    tag: string | null,
  ) => void
  onClose: () => void
}

const NOTIONALS = [100, 1000, 10000, 100000]

// ---- 仓位管理方法（以损定仓模式下选择，决定单笔风险占账户的百分比） ----
type MethodKey = 'fixed3' | 'conserv' | 'kelly' | 'custom'

const METHODS: { key: MethodKey; name: string; chips: number[]; hint: string }[] = [
  {
    key: 'fixed3',
    name: '固定风险 3%',
    chips: [3],
    hint: '每笔最多亏账户的3%。进攻型固定风险：机会明确时用，连亏时注意回撤累积（连亏5笔≈-14%）。',
  },
  {
    key: 'conserv',
    name: '保守 1%',
    chips: [1],
    hint: '每笔最多亏账户的1%：连亏10笔回撤也只有约10%，新体系磨合期/连亏后降档用，先活下来再谈增长。',
  },
  {
    key: 'kelly',
    name: '半凯利',
    chips: [],
    hint: '', // 动态生成（基于自己最近的模拟交易统计）
  },
  {
    key: 'custom',
    name: '自定义',
    chips: [0.5, 1, 2, 3, 5],
    hint: '手动指定单笔风险占账户的百分比。',
  },
]

const FIXED_LEVERS = [3, 5, 10]
const FIXED_HINT = '固定使用模拟初始资金的三分之一作为保证金。杠杆会同时放大模拟盈利和亏损。'

/** 半凯利：用最近50笔模拟交易的胜率/盈亏比估算凯利分数，取一半防过拟合 */
function calcKelly(): { n: number; W: number; rr: number; half: number } | null {
  const list = loadJournal().slice(-50)
  const n = list.length
  if (n === 0) return null
  const wins = list.filter((e) => e.pnl > 0)
  const losses = list.filter((e) => e.pnl <= 0)
  const W = wins.length / n
  const avgWinR = wins.length > 0 ? wins.reduce((s, e) => s + e.r, 0) / wins.length : 0
  const avgLossR = losses.length > 0 ? Math.abs(losses.reduce((s, e) => s + e.r, 0) / losses.length) : 1
  const rr = avgLossR > 0 ? avgWinR / avgLossR : 0
  const f = rr > 0 ? W - (1 - W) / rr : 0
  return { n, W, rr, half: (f / 2) * 100 }
}

export default function OrderPopup({ currentPrice, balance, initial, onConfirm, onClose }: Props) {
  const [direction, setDirection] = useState<Direction | null>(null)
  // 仓位方式：以损定仓（止损+风险%→自动仓位） / 固定分仓（固定份×杠杆） / 名义金额（直接选金额）
  const [sizeMode, setSizeMode] = useState<'risk' | 'fixed' | 'notional'>('risk')
  const [method, setMethod] = useState<MethodKey>('fixed3')
  const [riskPctStr, setRiskPctStr] = useState('3')
  const [lever, setLever] = useState(5)
  const [notional, setNotional] = useState<number | null>(null)
  const [customStr, setCustomStr] = useState('')
  const [stopStr, setStopStr] = useState('')
  const [tpStr, setTpStr] = useState('')
  const [note, setNote] = useState('')
  const [tag, setTag] = useState('')
  const [tagOptions] = useState<string[]>(() => usedTags())
  const [err, setErr] = useState<string | null>(null)

  const kelly = useMemo(() => calcKelly(), [])

  // ---- 拖动窗口（按住标题栏） ----
  const boxRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{ dx: number; dy: number } | null>(null)

  const onHeadMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('button')) return
    const box = boxRef.current
    const parent = box?.offsetParent as HTMLElement | null
    if (!box || !parent) return
    const b = box.getBoundingClientRect()
    const p = parent.getBoundingClientRect()
    dragRef.current = { dx: e.clientX - b.left, dy: e.clientY - b.top }
    setPos({ x: b.left - p.left, y: b.top - p.top })
    e.preventDefault()
  }

  useEffect(() => {
    const move = (e: MouseEvent) => {
      const d = dragRef.current
      const box = boxRef.current
      const parent = box?.offsetParent as HTMLElement | null
      if (!d || !box || !parent) return
      const p = parent.getBoundingClientRect()
      const x = Math.max(0, Math.min(e.clientX - p.left - d.dx, p.width - box.offsetWidth))
      const y = Math.max(0, Math.min(e.clientY - p.top - d.dy, p.height - 60))
      setPos({ x, y })
    }
    const up = () => {
      dragRef.current = null
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
    }
  }, [])

  const fmt = (p: number) => p.toFixed(guessPricePrecision(p))

  // 止损输入支持两种写法：直接价格，或"2%"=距当前价2%（方向自动取亏损侧）
  const resolvedStop = useMemo((): number | null => {
    const s = stopStr.trim()
    if (s === '') return null
    if (s.endsWith('%')) {
      const pct = parseFloat(s.slice(0, -1))
      if (!isFinite(pct) || pct <= 0 || pct >= 100 || !direction) return null
      return direction === 'long' ? currentPrice * (1 - pct / 100) : currentPrice * (1 + pct / 100)
    }
    const p = parseFloat(s)
    return isFinite(p) && p > 0 ? p : null
  }, [stopStr, direction, currentPrice])

  const riskPct = useMemo(() => {
    const v = parseFloat(riskPctStr)
    return isFinite(v) && v > 0 && v <= 100 ? v : null
  }, [riskPctStr])

  // 以损定仓：数量 = 账户×风险% / 止损距离；名义 = 数量×现价
  const riskSizing = useMemo((): { qty: number; notional: number } | null => {
    if (sizeMode !== 'risk' || resolvedStop == null || riskPct == null) return null
    const dist = Math.abs(currentPrice - resolvedStop)
    if (dist <= 0) return null
    const qty = (balance * riskPct) / 100 / dist
    return { qty, notional: qty * currentPrice }
  }, [sizeMode, resolvedStop, riskPct, currentPrice, balance])

  // 固定分仓：每份 = 初始资金÷3（恒定），名义 = 份×杠杆
  const fixedShare = initial / 3
  const fixedNotional = fixedShare * lever

  const chosenNotional = (): number | null => {
    if (sizeMode === 'risk') return riskSizing ? riskSizing.notional : null
    if (sizeMode === 'fixed') return fixedNotional
    if (notional != null) return notional
    const n = parseFloat(customStr)
    return isFinite(n) && n > 0 ? n : null
  }

  const pickMethod = (k: MethodKey) => {
    setMethod(k)
    const def = METHODS.find((x) => x.key === k)
    if (k === 'kelly') {
      if (kelly && kelly.n >= 20 && kelly.half > 0) {
        setRiskPctStr(Math.min(5, Math.max(0.25, kelly.half)).toFixed(2))
      } else {
        setRiskPctStr('1')
      }
    } else if (def && def.chips.length > 0) {
      setRiskPctStr(String(def.chips[0]))
    }
  }

  const methodHint = (): string => {
    if (method !== 'kelly') return METHODS.find((x) => x.key === method)?.hint ?? ''
    if (!kelly || kelly.n < 20)
      return `凯利需要足够的模拟交易样本（现有${kelly?.n ?? 0}笔，建议≥20笔）。样本不足时估计不可靠，已回退1%。`
    if (kelly.half <= 0)
      return `你最近${kelly.n}笔：胜率${(kelly.W * 100).toFixed(0)}%、盈亏比${kelly.rr.toFixed(
        2,
      )} → 凯利值≤0，系统期望为负，理论上不该下注。先修体系，风险已回退1%。`
    return `你最近${kelly.n}笔：胜率${(kelly.W * 100).toFixed(0)}%、盈亏比${kelly.rr.toFixed(2)} → 凯利${(
      kelly.half * 2
    ).toFixed(1)}%，取一半=${kelly.half.toFixed(2)}%（防样本过拟合）。`
  }

  const validate = (): { n: number; stop: number; tp: number | null } | string => {
    if (!direction) return '先选择方向'
    const stop = resolvedStop
    if (stop == null) return '止损必填（可输价格，或如 2% 表示距现价百分比）'
    if (direction === 'long' && stop >= currentPrice) return '做多止损需低于当前价'
    if (direction === 'short' && stop <= currentPrice) return '做空止损需高于当前价'
    const n = chosenNotional()
    if (n == null) return sizeMode === 'risk' ? '填写风险百分比' : '选择或填写仓位（USDT 名义价值）'
    let tp: number | null = null
    if (tpStr.trim() !== '') {
      tp = parseFloat(tpStr)
      if (!isFinite(tp) || tp <= 0) return '止盈价无效'
      if (direction === 'long' && tp <= currentPrice) return '做多止盈需高于当前价'
      if (direction === 'short' && tp >= currentPrice) return '做空止盈需低于当前价'
    }
    return { n, stop, tp }
  }

  const v = validate()
  const preview = typeof v === 'string' ? null : v
  const qty = preview ? preview.n / currentPrice : null
  const riskUsd = preview && qty ? qty * Math.abs(currentPrice - preview.stop) : null
  const rr =
    preview && preview.tp != null
      ? Math.abs(preview.tp - currentPrice) / Math.abs(currentPrice - preview.stop)
      : null

  const submit = () => {
    const r = validate()
    if (typeof r === 'string') {
      setErr(r)
      return
    }
    onConfirm(direction!, r.n, r.stop, r.tp, note.trim(), tag.trim() || null)
  }

  const showSize = direction != null
  const showDetail = direction != null && (sizeMode === 'risk' || chosenNotional() != null)
  const curMethod = METHODS.find((x) => x.key === method)!

  return (
    <div
      className="order-popup"
      ref={boxRef}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined}
    >
      <div className="op-head" onMouseDown={onHeadMouseDown} title="按住拖动窗口">
        <span>
          ⠿ 下单 · 当前价 <b>{fmt(currentPrice)}</b>
        </span>
        <button className="op-x" onClick={onClose}>
          ×
        </button>
      </div>

      <div className="op-dir">
        <button
          className={direction === 'long' ? 'dir long active' : 'dir long'}
          onClick={() => setDirection('long')}
        >
          做多
        </button>
        <button
          className={direction === 'short' ? 'dir short active' : 'dir short'}
          onClick={() => setDirection('short')}
        >
          做空
        </button>
      </div>

      {showSize && (
        <div className="op-size">
          <div className="op-mode">
            <button
              className={sizeMode === 'risk' ? 'mode active' : 'mode'}
              onClick={() => setSizeMode('risk')}
              title="输入止损和单笔风险%，仓位自动算出"
            >
              以损定仓
            </button>
            <button
              className={sizeMode === 'fixed' ? 'mode active' : 'mode'}
              onClick={() => setSizeMode('fixed')}
              title="模拟初始资金 ÷ 3 × 所选杠杆"
            >
              固定分仓
            </button>
            <button
              className={sizeMode === 'notional' ? 'mode active' : 'mode'}
              onClick={() => setSizeMode('notional')}
              title="直接指定名义金额"
            >
              名义金额
            </button>
          </div>

          {sizeMode === 'fixed' && (
            <>
              <div className="op-hint">{FIXED_HINT}</div>
              <div className="op-auto">
                每份保证金 <b>{fixedShare.toFixed(0)}U</b>（初始资金÷3，恒定）
              </div>
              <div className="op-risk-row">
                <span>杠杆</span>
                {FIXED_LEVERS.map((x) => (
                  <button
                    key={x}
                    className={lever === x ? 'size active' : 'size'}
                    onClick={() => setLever(x)}
                  >
                    {x} 倍
                  </button>
                ))}
              </div>
              <div className="op-auto">
                名义仓位 <b>{fixedNotional.toFixed(0)}U</b> · 数量 {(fixedNotional / currentPrice).toPrecision(4)}
              </div>
            </>
          )}

          {sizeMode === 'risk' ? (
            <>
              <label className="op-field">
                <span>止损*</span>
                <input
                  value={stopStr}
                  onChange={(e) => setStopStr(e.target.value)}
                  placeholder="价格，或 2% = 距现价2%"
                />
              </label>
              {resolvedStop != null && stopStr.trim().endsWith('%') && (
                <div className="op-sub">
                  止损价 ≈ {fmt(resolvedStop)}（距现价
                  {((Math.abs(currentPrice - resolvedStop) / currentPrice) * 100).toFixed(2)}%）
                </div>
              )}
              <div className="op-label">仓位管理方法</div>
              <div className="op-method">
                {METHODS.map((m) => (
                  <button
                    key={m.key}
                    className={method === m.key ? 'size active' : 'size'}
                    onClick={() => pickMethod(m.key)}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
              <div className="op-hint">{methodHint()}</div>
              <div className="op-risk-row">
                <span>单笔风险</span>
                {curMethod.chips.map((c) => (
                  <button
                    key={c}
                    className={riskPct === c ? 'size active' : 'size'}
                    onClick={() => setRiskPctStr(String(c))}
                  >
                    {c}%
                  </button>
                ))}
                <input
                  className="op-risk-input"
                  value={riskPctStr}
                  onChange={(e) => setRiskPctStr(e.target.value)}
                />
                <span>%</span>
              </div>
              {riskSizing && (
                <div className="op-auto">
                  自动仓位 <b>{riskSizing.notional.toFixed(2)}U</b> · 数量 {riskSizing.qty.toPrecision(4)}
                  {riskSizing.notional > balance &&
                    ` · ≈${(riskSizing.notional / balance).toFixed(1)}倍杠杆`}
                </div>
              )}
            </>
          ) : sizeMode === 'notional' ? (
            <>
              <div className="op-label">仓位（USDT）</div>
              <div className="op-size-btns">
                {NOTIONALS.map((n) => (
                  <button
                    key={n}
                    className={notional === n ? 'size active' : 'size'}
                    onClick={() => {
                      setNotional(n)
                      setCustomStr('')
                    }}
                  >
                    {n >= 10000 ? `${n / 10000}万` : n}
                  </button>
                ))}
              </div>
              <input
                className="op-custom"
                value={customStr}
                placeholder="自定义金额"
                onChange={(e) => {
                  setCustomStr(e.target.value)
                  setNotional(null)
                }}
              />
            </>
          ) : null}
        </div>
      )}

      {showDetail && (
        <div className="op-detail">
          {sizeMode !== 'risk' && (
            <label className="op-field">
              <span>止损*</span>
              <input
                value={stopStr}
                onChange={(e) => setStopStr(e.target.value)}
                placeholder={
                  '价格，或 2% = 距现价2%'
                }
              />
            </label>
          )}
          <label className="op-field">
            <span>止盈</span>
            <input value={tpStr} onChange={(e) => setTpStr(e.target.value)} placeholder="选填" />
          </label>
          <label className="op-field">
            <span>标签</span>
            <input
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              placeholder="选填：弹簧 / 突破回踩…"
              list="tag-suggestions"
            />
            <datalist id="tag-suggestions">
              {tagOptions.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
          <label className="op-field plan">
            <span>交易计划</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="选填：阶段判断 / 进场理由 / 预期"
              rows={3}
            />
          </label>
          {riskUsd != null && (
            <div className="op-preview">
              若打止损亏 {riskUsd.toFixed(2)}U（占账户 {((riskUsd / balance) * 100).toFixed(1)}%）
              {rr != null && ` · 盈亏比 1:${rr.toFixed(2)}`}
            </div>
          )}
          {err && <div className="op-error">{err}</div>}
          <button
            className={direction === 'long' ? 'op-submit long' : 'op-submit short'}
            onClick={submit}
          >
            {direction === 'long' ? '确认开多' : '确认开空'}
          </button>
        </div>
      )}
    </div>
  )
}
