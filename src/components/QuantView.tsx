import { useEffect, useMemo, useRef, useState } from 'react'
import { STRATEGIES, getStrategy } from '../lib/quant/strategies'
import { runBacktest } from '../lib/quant/engine'
import { loadHistory, LoadProgress } from '../lib/quant/data'
import { BacktestResult, QEquityPoint, QParamDef, QParams } from '../lib/quant/types'
import { SEGMENT_LABELS, SegmentKey, SplitSpec, segmentRange, sliceWithLeadIn } from '../lib/quant/split'
import { MAX_COMBOS, OBJECTIVES, ScanAxis, ScanResult, WfResult, axisValues } from '../lib/quant/scan'
import { RunProgress, runScan, runWalkForward } from '../lib/quant/scanClient'
import { RunnerState, quantRunner } from '../lib/quant/runner'
import QuantHeatmap from './QuantHeatmap'
import { TIMEFRAMES, TimeframeKey } from '../lib/timeframes'
import { Kline } from '../lib/binance'

interface Props {
  onClose: () => void
}

/** 量化页配置持久化（localStorage，纯配置无敏感数据） */
const CFG_KEY = 'chart-trainer-quant-config-v1'
/** 测试集动用次数记录：测试集只许碰一次，多碰一次效力降一级——记下来给用户看 */
const TESTUSE_KEY = 'chart-trainer-quant-testuse-v1'

interface AxisCfg {
  on: boolean
  from: number
  to: number
  step: number
}

interface QuantCfg {
  strategyId: string
  symbol: string
  tf: TimeframeKey
  fromDate: string
  toDate: string
  feePct: number
  slipPct: number
  capital: number
  sizePct: number
  params: Record<string, QParams>
  trainPct: number
  validPct: number
  seg: SegmentKey
  objectiveKey: string
  axes: Record<string, Record<string, AxisCfg>>
  wfTrainBars: number
  wfTestBars: number
  pollSec: number
}

const today = () => new Date().toISOString().slice(0, 10)

function defaultCfg(): QuantCfg {
  return {
    strategyId: STRATEGIES[0].id,
    symbol: 'BTCUSDT',
    tf: '1d',
    fromDate: '2021-01-01',
    toDate: today(),
    feePct: 0.05,
    slipPct: 0.05,
    capital: 10_000,
    sizePct: 100,
    params: {},
    trainPct: 60,
    validPct: 20,
    seg: 'all',
    objectiveKey: 'sharpe',
    axes: {},
    wfTrainBars: 500,
    wfTestBars: 100,
    pollSec: 20,
  }
}

function loadCfg(): QuantCfg {
  try {
    const raw = localStorage.getItem(CFG_KEY)
    if (raw) return { ...defaultCfg(), ...JSON.parse(raw), toDate: today() }
  } catch {
    // 损坏回默认
  }
  return defaultCfg()
}

/** 参数的默认扫描轴：围绕默认值的 0.5~2 倍，步长放大到值数≤25 */
function defaultAxis(p: QParamDef, idx: number): AxisCfg {
  const from = Math.max(p.min, Math.round((p.def / 2) / p.step) * p.step)
  const to = Math.min(p.max, Math.round((p.def * 2) / p.step) * p.step)
  let step = p.step
  while ((to - from) / step > 25) step += p.step
  return { on: idx < 2, from, to, step: Number(step.toPrecision(12)) }
}

const fmtUsd = (v: number) =>
  v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })
const fmtPct = (v: number, digits = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`
const fmtTs = (ts: number) => {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const fmtPrice = (v: number) => (v >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : v.toPrecision(5))

/** 权益曲线+回撤 SVG（无第三方依赖，随容器宽度自适应） */
function EquityChart({ points }: { points: QEquityPoint[] }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(900)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const H_EQ = 220
  const H_DD = 80
  const PAD_L = 64
  const PAD_R = 12

  const { eqPath, ddPath, yTicks, xTicks, ddMin } = useMemo(() => {
    const pts = points
    const w = Math.max(width - PAD_L - PAD_R, 50)
    const t0 = pts[0].ts
    const t1 = pts[pts.length - 1].ts
    const tSpan = Math.max(t1 - t0, 1)
    const x = (ts: number) => PAD_L + ((ts - t0) / tSpan) * w

    let eqMin = Infinity
    let eqMax = -Infinity
    for (const p of pts) {
      if (p.equity < eqMin) eqMin = p.equity
      if (p.equity > eqMax) eqMax = p.equity
    }
    if (eqMax - eqMin < 1e-9) eqMax = eqMin + 1
    const yEq = (v: number) => 8 + (1 - (v - eqMin) / (eqMax - eqMin)) * (H_EQ - 16)

    const step = Math.max(1, Math.floor(pts.length / (w / 2))) // 每2px最多1点，长曲线降采样
    let d = ''
    for (let i = 0; i < pts.length; i += step) {
      d += `${d ? 'L' : 'M'}${x(pts[i].ts).toFixed(1)},${yEq(pts[i].equity).toFixed(1)}`
    }
    const lastP = pts[pts.length - 1]
    d += `L${x(lastP.ts).toFixed(1)},${yEq(lastP.equity).toFixed(1)}`

    let dMin = 0
    for (const p of pts) if (p.drawdown < dMin) dMin = p.drawdown
    if (dMin > -0.001) dMin = -0.001
    const yDd = (v: number) => H_EQ + 14 + (v / dMin) * (H_DD - 8)
    let dd = `M${x(pts[0].ts).toFixed(1)},${(H_EQ + 14).toFixed(1)}`
    for (let i = 0; i < pts.length; i += step) {
      dd += `L${x(pts[i].ts).toFixed(1)},${yDd(pts[i].drawdown).toFixed(1)}`
    }
    dd += `L${x(lastP.ts).toFixed(1)},${yDd(lastP.drawdown).toFixed(1)}L${x(lastP.ts).toFixed(1)},${(H_EQ + 14).toFixed(1)}Z`

    const yTicks = [eqMin, (eqMin + eqMax) / 2, eqMax].map((v) => ({ y: yEq(v), label: fmtUsd(v) }))
    const n = Math.max(2, Math.min(6, Math.floor(w / 130)))
    const xTicks = Array.from({ length: n }, (_, i) => {
      const ts = t0 + (tSpan * i) / (n - 1)
      return { x: x(ts), label: fmtTs(ts) }
    })
    return { eqPath: d, ddPath: dd, yTicks, xTicks, ddMin: dMin }
  }, [points, width])

  return (
    <div className="qv-chart" ref={boxRef}>
      <svg width="100%" height={H_EQ + H_DD + 34}>
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={PAD_L} x2="100%" y1={t.y} y2={t.y} className="qv-grid" />
            <text x={PAD_L - 6} y={t.y + 4} className="qv-axis" textAnchor="end">
              {t.label}
            </text>
          </g>
        ))}
        <path d={eqPath} className="qv-eq-line" fill="none" />
        <path d={ddPath} className="qv-dd-area" />
        <text x={PAD_L - 6} y={H_EQ + H_DD + 6} className="qv-axis" textAnchor="end">
          {fmtPct(ddMin * 100, 1)}
        </text>
        {xTicks.map((t, i) => (
          <text
            key={i}
            x={t.x}
            y={H_EQ + H_DD + 28}
            className="qv-axis"
            textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
          >
            {t.label}
          </text>
        ))}
      </svg>
      <div className="qv-chart-legend">
        <span className="qv-leg-eq">— 权益</span>
        <span className="qv-leg-dd">▨ 回撤</span>
      </div>
    </div>
  )
}

type TabKey = 'bt' | 'scan' | 'wf' | 'run'

export default function QuantView({ onClose }: Props) {
  const [cfg, setCfg] = useState<QuantCfg>(loadCfg)
  const [tab, setTab] = useState<TabKey>('bt')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [scanResult, setScanResult] = useState<ScanResult | null>(null)
  const [wfResult, setWfResult] = useState<WfResult | null>(null)
  const [testConfirm, setTestConfirm] = useState(false)
  const [runner, setRunner] = useState<RunnerState | null>(null)
  // K线缓存：同 品种|周期|区间 复用，不重复拉
  const barsRef = useRef<{ key: string; bars: Kline[] } | null>(null)

  useEffect(() => quantRunner.subscribe(setRunner), [])

  const strategy = useMemo(() => getStrategy(cfg.strategyId), [cfg.strategyId])
  const params: QParams = useMemo(() => {
    const saved = cfg.params[cfg.strategyId] ?? {}
    const out: QParams = {}
    for (const p of strategy.params) out[p.key] = saved[p.key] ?? p.def
    return out
  }, [cfg, strategy])

  const axesCfg: Record<string, AxisCfg> = useMemo(() => {
    const saved = cfg.axes[cfg.strategyId] ?? {}
    const out: Record<string, AxisCfg> = {}
    strategy.params.forEach((p, i) => {
      out[p.key] = saved[p.key] ?? defaultAxis(p, i)
    })
    return out
  }, [cfg, strategy])

  const activeAxes: ScanAxis[] = useMemo(
    () =>
      strategy.params
        .filter((p) => axesCfg[p.key]?.on)
        .map((p) => ({ key: p.key, from: axesCfg[p.key].from, to: axesCfg[p.key].to, step: axesCfg[p.key].step })),
    [strategy, axesCfg],
  )

  const comboCount = useMemo(
    () => activeAxes.reduce((n, a) => n * axisValues(a).length, activeAxes.length > 0 ? 1 : 0),
    [activeAxes],
  )

  useEffect(() => {
    localStorage.setItem(CFG_KEY, JSON.stringify(cfg))
  }, [cfg])

  useEffect(() => setTestConfirm(false), [cfg.seg, cfg.strategyId, tab])

  const setParam = (key: string, v: number) =>
    setCfg((c) => ({ ...c, params: { ...c.params, [c.strategyId]: { ...params, [key]: v } } }))

  const setAxis = (key: string, patch: Partial<AxisCfg>) =>
    setCfg((c) => {
      const cur = { ...axesCfg, [key]: { ...axesCfg[key], ...patch } }
      // 最多2个扫描维度：开第3个时把最早开的关掉
      const on = strategy.params.filter((p) => cur[p.key].on).map((p) => p.key)
      if (on.length > 2) {
        const drop = on.find((k) => k !== key)
        if (drop) cur[drop] = { ...cur[drop], on: false }
      }
      return { ...c, axes: { ...c.axes, [c.strategyId]: cur } }
    })

  const testUseKey = () => `${cfg.strategyId}|${cfg.symbol}|${cfg.tf}|${cfg.fromDate}|${cfg.toDate}`
  const testUseCount = (): number => {
    try {
      return JSON.parse(localStorage.getItem(TESTUSE_KEY) ?? '{}')[testUseKey()] ?? 0
    } catch {
      return 0
    }
  }
  const bumpTestUse = () => {
    try {
      const m = JSON.parse(localStorage.getItem(TESTUSE_KEY) ?? '{}')
      m[testUseKey()] = (m[testUseKey()] ?? 0) + 1
      localStorage.setItem(TESTUSE_KEY, JSON.stringify(m))
    } catch {
      localStorage.setItem(TESTUSE_KEY, JSON.stringify({ [testUseKey()]: 1 }))
    }
  }

  const ensureBars = async (): Promise<Kline[]> => {
    const key = `${cfg.symbol.trim().toUpperCase()}|${cfg.tf}|${cfg.fromDate}|${cfg.toDate}`
    if (barsRef.current?.key === key) return barsRef.current.bars
    const fromTs = new Date(`${cfg.fromDate}T00:00:00Z`).getTime()
    const toTs = new Date(`${cfg.toDate}T23:59:59Z`).getTime()
    if (!(fromTs < toTs)) throw new Error('起始日期必须早于结束日期')
    const bars = await loadHistory(cfg.symbol.trim().toUpperCase(), cfg.tf, fromTs, toTs, (p: LoadProgress) =>
      setProgress(`${p.phase}…已 ${p.loaded} 根`),
    )
    barsRef.current = { key, bars }
    return bars
  }

  const btConfig = () => ({
    symbol: cfg.symbol.trim().toUpperCase(),
    tf: cfg.tf,
    feeRate: cfg.feePct / 100,
    slippagePct: cfg.slipPct / 100,
    initialCapital: cfg.capital,
    sizePct: cfg.sizePct,
  })

  const splitSpec: SplitSpec = { trainPct: cfg.trainPct, validPct: cfg.validPct }

  const guardTest = (): boolean => {
    if (cfg.seg !== 'test') return true
    if (!testConfirm) {
      setError(null)
      setTestConfirm(true)
      return false
    }
    bumpTestUse()
    setTestConfirm(false)
    return true
  }

  const wrap = async (fn: () => Promise<void>) => {
    if (running) return
    setRunning(true)
    setError(null)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRunning(false)
      setProgress(null)
    }
  }

  const runBt = () =>
    wrap(async () => {
      if (!guardTest()) return
      setResult(null)
      const bars = await ensureBars()
      const range = segmentRange(bars.length, splitSpec, cfg.seg)
      const slice = sliceWithLeadIn(bars, range, strategy.warmup(params) + 1)
      setProgress('回测中…')
      setResult(runBacktest(slice, strategy, params, btConfig()))
    })

  const runScanTab = () =>
    wrap(async () => {
      if (activeAxes.length === 0) throw new Error('至少勾选一个「扫」参数')
      if (comboCount > MAX_COMBOS) throw new Error(`组合数${comboCount}超上限${MAX_COMBOS}，步长调大`)
      if (!guardTest()) return
      setScanResult(null)
      const bars = await ensureBars()
      const range = segmentRange(bars.length, splitSpec, cfg.seg)
      const res = await runScan(
        { bars, strategyId: cfg.strategyId, fixed: params, axes: activeAxes, config: btConfig(), range },
        (p: RunProgress) => setProgress(`${p.msg} ${p.done}/${p.total}`),
      )
      setScanResult(res)
    })

  const runWfTab = () =>
    wrap(async () => {
      if (activeAxes.length === 0) throw new Error('至少勾选一个「扫」参数（每折训练期用它选参）')
      setWfResult(null)
      const bars = await ensureBars()
      const res = await runWalkForward(
        {
          bars,
          strategyId: cfg.strategyId,
          fixed: params,
          axes: activeAxes,
          config: btConfig(),
          trainBars: cfg.wfTrainBars,
          testBars: cfg.wfTestBars,
          objectiveKey: cfg.objectiveKey,
        },
        (p: RunProgress) => setProgress(`${p.msg} ${p.done}/${p.total}`),
      )
      setWfResult(res)
    })

  const pickParams = (p: QParams) => {
    setCfg((c) => ({ ...c, params: { ...c.params, [c.strategyId]: p } }))
    setTab('bt')
  }

  const m = result?.metrics
  const cards = m
    ? [
        { label: '总收益', value: fmtPct(m.totalReturnPct), cls: m.totalReturnPct >= 0 ? 'up' : 'down' },
        {
          label: '买入持有基准',
          value: fmtPct(m.buyHoldReturnPct),
          cls: '',
          hint: '同段时间一直拿着不动的收益——策略跑不赢它就没有存在意义',
        },
        { label: '年化收益', value: fmtPct(m.cagrPct), cls: m.cagrPct >= 0 ? 'up' : 'down' },
        { label: '最大回撤', value: fmtPct(m.maxDrawdownPct), cls: 'down' },
        { label: '夏普比率', value: m.sharpe.toFixed(2), cls: '' },
        { label: '交易次数', value: String(m.tradeCount), cls: '', hint: '<100笔时统计意义有限' },
        { label: '胜率', value: `${m.winRate.toFixed(1)}%`, cls: '' },
        {
          label: '盈亏因子',
          value: m.profitFactor === Infinity ? '∞' : m.profitFactor.toFixed(2),
          cls: '',
          hint: '总盈利÷总亏损，>1才赚钱',
        },
        { label: '单笔均益', value: fmtPct(m.avgTradePct), cls: m.avgTradePct >= 0 ? 'up' : 'down' },
        { label: '平均持仓', value: `${m.avgBarsHeld.toFixed(1)}根`, cls: '' },
        { label: '持仓占比', value: `${m.exposurePct.toFixed(1)}%`, cls: '' },
        { label: '手续费累计', value: `$${fmtUsd(m.feePaid)}`, cls: '', hint: '双边手续费（滑点已含在成交价里）' },
      ]
    : []

  const bestCells = useMemo(() => {
    if (!scanResult) return []
    const obj = OBJECTIVES.find((o) => o.key === cfg.objectiveKey) ?? OBJECTIVES[0]
    return scanResult.cells
      .filter((c) => c.metrics && c.metrics.tradeCount >= 3)
      .sort((a, b) => obj.get(b.metrics!) - obj.get(a.metrics!))
      .slice(0, 5)
  }, [scanResult, cfg.objectiveKey])

  const segBar = (
    <div className="qv-segbar" title="按时间顺序切三段：训练集调参数，验证集挑参数，测试集只许碰一次">
      <div className="qv-seg-train" style={{ width: `${cfg.trainPct}%` }}>
        训练 {cfg.trainPct}%
      </div>
      <div className="qv-seg-valid" style={{ width: `${cfg.validPct}%` }}>
        验证 {cfg.validPct}%
      </div>
      <div className="qv-seg-test" style={{ width: `${100 - cfg.trainPct - cfg.validPct}%` }}>
        测试 {100 - cfg.trainPct - cfg.validPct}%
      </div>
    </div>
  )

  const axesEditor = (
    <div className="qv-axes">
      <div className="qv-axes-head">
        扫描维度（最多2个）｜组合数：<b>{comboCount}</b>
        {comboCount > MAX_COMBOS && <span className="qv-error-inline">超上限{MAX_COMBOS}</span>}
      </div>
      {strategy.params.map((p) => {
        const a = axesCfg[p.key]
        return (
          <div key={p.key} className="qv-axis-row">
            <label className="qv-axis-check">
              <input type="checkbox" checked={a.on} onChange={(e) => setAxis(p.key, { on: e.target.checked })} />
              扫
            </label>
            <span className="qv-axis-name">{p.label}</span>
            {a.on ? (
              <>
                <input type="number" value={a.from} step={p.step} onChange={(e) => setAxis(p.key, { from: Number(e.target.value) })} />
                <span>~</span>
                <input type="number" value={a.to} step={p.step} onChange={(e) => setAxis(p.key, { to: Number(e.target.value) })} />
                <span>步长</span>
                <input type="number" value={a.step} step={p.step} min={p.step} onChange={(e) => setAxis(p.key, { step: Number(e.target.value) })} />
                <span className="qv-axis-count">{axisValues({ key: p.key, from: a.from, to: a.to, step: a.step }).length}个值</span>
              </>
            ) : (
              <>
                <span className="qv-axis-fixed">固定 =</span>
                <input type="number" value={params[p.key]} min={p.min} max={p.max} step={p.step} onChange={(e) => setParam(p.key, Number(e.target.value))} />
              </>
            )}
          </div>
        )
      })}
    </div>
  )

  const testGuardUi = testConfirm && cfg.seg === 'test' && (
    <div className="qv-test-guard">
      ⚠ 你正要动用<b>测试集</b>（此配置已动用 {testUseCount()} 次）。测试集的判决只有第一次有效——看了结果再回头改任何东西，它就变成了训练集。确定吗？
      <button className="mode-btn" onClick={tab === 'scan' ? runScanTab : runBt}>
        确认动用（第 {testUseCount() + 1} 次）
      </button>
      <button className="mode-btn" onClick={() => setTestConfirm(false)}>
        取消
      </button>
    </div>
  )

  return (
    <div className="stats-view">
      <div className="sv-head">
        <h2>🧪 量化回测</h2>
        <div className="qv-head-note">信号收盘产生·次根开盘成交 ｜ 同根止损止盈按止损 ｜ 未收盘K线不参与</div>
        <button className="mode-btn" onClick={onClose}>
          ✕ 关闭
        </button>
      </div>
      <div className="qv-body">
        <div className="qv-config">
          <div className="qv-row">
            <label>策略</label>
            <select value={cfg.strategyId} onChange={(e) => setCfg((c) => ({ ...c, strategyId: e.target.value }))}>
              {STRATEGIES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <label>品种</label>
            <input value={cfg.symbol} onChange={(e) => setCfg((c) => ({ ...c, symbol: e.target.value }))} placeholder="BTCUSDT" style={{ width: 100 }} />
            <label>周期</label>
            <select value={cfg.tf} onChange={(e) => setCfg((c) => ({ ...c, tf: e.target.value as TimeframeKey }))}>
              {TIMEFRAMES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
            <label>区间</label>
            <input type="date" value={cfg.fromDate} onChange={(e) => setCfg((c) => ({ ...c, fromDate: e.target.value }))} />
            <span>→</span>
            <input type="date" value={cfg.toDate} onChange={(e) => setCfg((c) => ({ ...c, toDate: e.target.value }))} />
            <span className="qv-param">
              <label>手续费%</label>
              <input type="number" value={cfg.feePct} step={0.01} min={0} onChange={(e) => setCfg((c) => ({ ...c, feePct: Number(e.target.value) }))} />
            </span>
            <span className="qv-param">
              <label>滑点%</label>
              <input type="number" value={cfg.slipPct} step={0.01} min={0} onChange={(e) => setCfg((c) => ({ ...c, slipPct: Number(e.target.value) }))} />
            </span>
            <span className="qv-param">
              <label>初始资金</label>
              <input type="number" value={cfg.capital} step={1000} min={100} onChange={(e) => setCfg((c) => ({ ...c, capital: Number(e.target.value) }))} />
            </span>
          </div>
          <div className="qv-row">
            <label>数据切分</label>
            <span className="qv-param">
              <label>训练%</label>
              <input type="number" value={cfg.trainPct} min={10} max={90} step={5} onChange={(e) => setCfg((c) => ({ ...c, trainPct: Number(e.target.value) }))} />
            </span>
            <span className="qv-param">
              <label>验证%</label>
              <input type="number" value={cfg.validPct} min={0} max={50} step={5} onChange={(e) => setCfg((c) => ({ ...c, validPct: Number(e.target.value) }))} />
            </span>
            {segBar}
            <label>运行段</label>
            <select value={cfg.seg} onChange={(e) => setCfg((c) => ({ ...c, seg: e.target.value as SegmentKey }))}>
              {(Object.keys(SEGMENT_LABELS) as SegmentKey[]).map((k) => (
                <option key={k} value={k}>
                  {SEGMENT_LABELS[k]}
                  {k === 'test' ? `（已动用${testUseCount()}次）` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="qv-tabs">
          {(
            [
              ['bt', '回测'],
              ['scan', '参数扫描'],
              ['wf', 'Walk-forward'],
              ['run', runner?.running ? '模拟盘 ●' : '模拟盘'],
            ] as [TabKey, string][]
          ).map(([k, label]) => (
            <button key={k} className={`qv-tab${tab === k ? ' qv-tab-on' : ''}${k === 'run' && runner?.running ? ' qv-tab-live' : ''}`} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
          {running && <span className="qv-progress">{progress ?? '运行中…'}</span>}
        </div>

        {error && <div className="qv-error">⚠ {error}</div>}
        {testGuardUi}

        {tab === 'bt' && (
          <>
            <div className="qv-config">
              <div className="qv-row">
                {strategy.params.map((p) => (
                  <span key={p.key} className="qv-param">
                    <label>{p.label}</label>
                    <input type="number" value={params[p.key]} min={p.min} max={p.max} step={p.step} onChange={(e) => setParam(p.key, Number(e.target.value))} />
                  </span>
                ))}
                <span className="qv-param">
                  <label>仓位%</label>
                  <input type="number" value={cfg.sizePct} step={5} min={1} max={100} onChange={(e) => setCfg((c) => ({ ...c, sizePct: Number(e.target.value) }))} />
                </span>
                <button className="mode-btn qv-run" onClick={runBt} disabled={running}>
                  {running ? '运行中…' : `▶ 跑回测（${SEGMENT_LABELS[cfg.seg]}）`}
                </button>
              </div>
              <div className="qv-desc">{strategy.description}</div>
            </div>

            {result && (
              <>
                <div className="qv-run-meta">
                  {result.config.symbol} · {result.config.tf} · {fmtTs(result.fromTs)} ~ {fmtTs(result.toTs)} · 共 {result.bars} 根（预热 {result.warmupBars} 根不交易）· 期末权益 ${fmtUsd(result.finalEquity)}
                </div>
                <div className="sv-cards qv-cards">
                  {cards.map((c) => (
                    <div key={c.label} className="sv-card" title={c.hint ?? ''}>
                      <div className="qv-card-label">
                        {c.label}
                        {c.hint ? ' ⓘ' : ''}
                      </div>
                      <div className={`qv-card-value ${c.cls}`}>{c.value}</div>
                    </div>
                  ))}
                </div>
                <EquityChart points={result.equity} />
                <div className="qv-trades">
                  <h3>交易明细（{result.trades.length} 笔）</h3>
                  <table className="qv-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>方向</th>
                        <th>入场</th>
                        <th>入场价</th>
                        <th>出场</th>
                        <th>出场价</th>
                        <th>持仓</th>
                        <th>盈亏$</th>
                        <th>收益%</th>
                        <th>出场原因</th>
                        <th>入场依据</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.trades.map((t, i) => (
                        <tr key={i}>
                          <td>{i + 1}</td>
                          <td>{t.direction === 'long' ? '多' : '空'}</td>
                          <td>{fmtTs(t.entryTs)}</td>
                          <td>{fmtPrice(t.entry)}</td>
                          <td>{fmtTs(t.exitTs)}</td>
                          <td>{fmtPrice(t.exit)}</td>
                          <td>{t.barsHeld}根</td>
                          <td className={t.pnl >= 0 ? 'up' : 'down'}>{fmtUsd(t.pnl)}</td>
                          <td className={t.retPct >= 0 ? 'up' : 'down'}>{fmtPct(t.retPct)}</td>
                          <td>{t.exitReason}</td>
                          <td className="qv-reason">{t.entryReason ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {!result && !running && (
              <div className="qv-empty">
                选择策略与区间后点「▶ 跑回测」。
                <br />
                提醒：回测赚钱只是必要条件——先看交易次数够不够、再和买入持有比、参数改一点绩效是否大变。
              </div>
            )}
          </>
        )}

        {tab === 'scan' && (
          <>
            <div className="qv-config">
              {axesEditor}
              <div className="qv-row">
                <label>着色指标</label>
                <select value={cfg.objectiveKey} onChange={(e) => setCfg((c) => ({ ...c, objectiveKey: e.target.value }))}>
                  {OBJECTIVES.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {cfg.seg !== 'train' && <span className="qv-warn">⚠ 惯例：扫参数只在训练集上做（当前：{SEGMENT_LABELS[cfg.seg]}）</span>}
                <button className="mode-btn qv-run" onClick={runScanTab} disabled={running}>
                  {running ? '运行中…' : `▶ 扫描（${SEGMENT_LABELS[cfg.seg]}）`}
                </button>
              </div>
            </div>
            {scanResult && (
              <>
                <QuantHeatmap result={scanResult} objectiveKey={cfg.objectiveKey} onPick={pickParams} />
                {bestCells.length > 0 && (
                  <div className="qv-trades">
                    <h3>前5名（≥3笔交易；只挑最亮点=过拟合，先看色块成不成片）</h3>
                    <table className="qv-table">
                      <thead>
                        <tr>
                          <th>参数</th>
                          <th>总收益</th>
                          <th>最大回撤</th>
                          <th>夏普</th>
                          <th>盈亏因子</th>
                          <th>交易数</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {bestCells.map((c, i) => (
                          <tr key={i}>
                            <td>
                              {Object.entries(c.params)
                                .map(([k, v]) => `${k}=${v}`)
                                .join(' ')}
                            </td>
                            <td className={c.metrics!.totalReturnPct >= 0 ? 'up' : 'down'}>{fmtPct(c.metrics!.totalReturnPct, 1)}</td>
                            <td className="down">{fmtPct(c.metrics!.maxDrawdownPct, 1)}</td>
                            <td>{c.metrics!.sharpe.toFixed(2)}</td>
                            <td>{c.metrics!.profitFactor === Infinity ? '∞' : c.metrics!.profitFactor.toFixed(2)}</td>
                            <td>{c.metrics!.tradeCount}</td>
                            <td>
                              <button className="mode-btn" onClick={() => pickParams(c.params)}>
                                带回回测
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
            {!scanResult && !running && (
              <div className="qv-empty">
                勾选1~2个要扫的参数（其余固定），点「▶ 扫描」看整片参数地形。
                <br />
                这是诊断工具不是寻优器：<b>成片亮=高原（稳健），孤点亮=尖峰（噪音）</b>。
              </div>
            )}
          </>
        )}

        {tab === 'wf' && (
          <>
            <div className="qv-config">
              {axesEditor}
              <div className="qv-row">
                <span className="qv-param">
                  <label>训练窗口(根)</label>
                  <input type="number" value={cfg.wfTrainBars} step={50} min={50} onChange={(e) => setCfg((c) => ({ ...c, wfTrainBars: Number(e.target.value) }))} />
                </span>
                <span className="qv-param">
                  <label>实测窗口(根)</label>
                  <input type="number" value={cfg.wfTestBars} step={10} min={10} onChange={(e) => setCfg((c) => ({ ...c, wfTestBars: Number(e.target.value) }))} />
                </span>
                <span className="qv-param">
                  <label>选参目标</label>
                  <select value={cfg.objectiveKey} onChange={(e) => setCfg((c) => ({ ...c, objectiveKey: e.target.value }))}>
                    {OBJECTIVES.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </span>
                <button className="mode-btn qv-run" onClick={runWfTab} disabled={running}>
                  {running ? '运行中…' : '▶ 跑 Walk-forward（全区间滚动）'}
                </button>
              </div>
              <div className="qv-desc">
                滚动流程：用过去{cfg.wfTrainBars}根训练选参 → 下{cfg.wfTestBars}根真实测 → 窗口前移。缝合出的曲线里每笔交易都只用了当时已有的数据——这是「当年真这么跑能赚多少」的最诚实估计。选参要求训练期≥3笔交易。
              </div>
            </div>
            {wfResult && (
              <>
                <div className="sv-cards qv-cards qv-cards-4">
                  <div className="sv-card">
                    <div className="qv-card-label">样本外总收益</div>
                    <div className={`qv-card-value ${wfResult.oosTotalReturnPct >= 0 ? 'up' : 'down'}`}>{fmtPct(wfResult.oosTotalReturnPct)}</div>
                  </div>
                  <div className="sv-card">
                    <div className="qv-card-label">样本外最大回撤</div>
                    <div className="qv-card-value down">{fmtPct(wfResult.oosMaxDrawdownPct)}</div>
                  </div>
                  <div className="sv-card">
                    <div className="qv-card-label">样本外交易数</div>
                    <div className="qv-card-value">{wfResult.oosTrades}</div>
                  </div>
                  <div className="sv-card" title="样本外单位时间收益÷训练期单位时间收益。<0.5说明训练成绩水分大；负数=样本外在亏钱">
                    <div className="qv-card-label">WF效率 ⓘ</div>
                    <div className={`qv-card-value ${wfResult.wfEfficiency >= 0.5 ? 'up' : 'down'}`}>{(wfResult.wfEfficiency * 100).toFixed(0)}%</div>
                  </div>
                </div>
                <EquityChart points={wfResult.oosEquity} />
                <div className="qv-trades">
                  <h3>逐折明细（{wfResult.folds.length} 折）——看「选中参数」列稳不稳：每折乱跳=方法不稳定</h3>
                  <table className="qv-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>训练区间</th>
                        <th>实测区间</th>
                        <th>选中参数</th>
                        <th>训练收益</th>
                        <th>实测收益</th>
                        <th>实测笔数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {wfResult.folds.map((f, i) => (
                        <tr key={i}>
                          <td>{i + 1}</td>
                          <td>
                            {fmtTs(f.trainFromTs)} ~ {fmtTs(f.trainToTs)}
                          </td>
                          <td>
                            {fmtTs(f.testFromTs)} ~ {fmtTs(f.testToTs)}
                          </td>
                          <td className="qv-reason">
                            {f.params
                              ? Object.entries(f.params)
                                  .map(([k, v]) => `${k}=${v}`)
                                  .join(' ')
                              : '（无合格参数，空仓）'}
                          </td>
                          <td className={f.trainReturnPct >= 0 ? 'up' : 'down'}>{fmtPct(f.trainReturnPct, 1)}</td>
                          <td className={f.testReturnPct >= 0 ? 'up' : 'down'}>{fmtPct(f.testReturnPct, 1)}</td>
                          <td>{f.testTrades}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            {!wfResult && !running && (
              <div className="qv-empty">
                设好窗口点运行。它自动做「训练选参→样本外实测→前移」的滚动循环，
                <br />
                训练期表现好只是入场券，<b>这里的样本外曲线才是策略的真实成绩单</b>。
              </div>
            )}
          </>
        )}

        {tab === 'run' && runner && (
          <>
            {!runner.running ? (
              <div className="qv-config">
                <div className="qv-row">
                  <span className="qv-desc" style={{ borderTop: 'none', paddingTop: 0 }}>
                    纸面账本空跑：策略接实时行情，按现价纸面撮合，<b>不动任何真实资金</b>。
                    时序与回测引擎逐笔一致（已测试验证），面板关闭甚至应用重启都会继续跑并补算错过的K线。
                  </span>
                </div>
                <div className="qv-row">
                  <span className="qv-param">
                    <label>轮询秒</label>
                    <input type="number" value={cfg.pollSec} min={5} max={300} step={5} onChange={(e) => setCfg((c) => ({ ...c, pollSec: Number(e.target.value) }))} />
                  </span>
                  <span className="qv-desc" style={{ borderTop: 'none', paddingTop: 0 }}>
                    将以当前配置启动：{cfg.symbol} · {cfg.tf} · {strategy.name} ·{' '}
                    {Object.entries(params)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(' ')}{' '}
                    · 本金 ${fmtUsd(cfg.capital)} · 仓位 {cfg.sizePct}%
                  </span>
                  <button
                    className="mode-btn qv-run"
                    onClick={() =>
                      wrap(async () =>
                        quantRunner.start({
                          strategyId: cfg.strategyId,
                          params,
                          symbol: cfg.symbol.trim().toUpperCase(),
                          tf: cfg.tf,
                          feeRate: cfg.feePct / 100,
                          slippagePct: cfg.slipPct / 100,
                          sizePct: cfg.sizePct,
                          initialCapital: cfg.capital,
                          pollSec: cfg.pollSec,
                        }),
                      )
                    }
                  >
                    ▶ 启动模拟盘
                  </button>
                  {(runner.trades.length > 0 || runner.position) && (
                    <button className="mode-btn" onClick={() => void quantRunner.resetAccount()}>
                      🗑 清空账本
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="qv-config">
                <div className="qv-row">
                  <span className="qv-runner-live">● 运行中</span>
                  <span className="qv-run-meta">
                    {runner.cfg!.symbol} · {runner.cfg!.tf} · {runner.cfg!.strategyId} ·{' '}
                    {Object.entries(runner.cfg!.params)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(' ')}{' '}
                    · 自 {runner.startedAt ? fmtTs(runner.startedAt) : ''} · 每{runner.cfg!.pollSec}秒轮询
                  </span>
                  <button className="mode-btn qv-run" onClick={() => quantRunner.stop()}>
                    ⏹ 停止
                  </button>
                </div>
                {runner.lastError && <div className="qv-error">⚠ {runner.lastError}</div>}
              </div>
            )}

            {(runner.running || runner.trades.length > 0 || runner.position) && (
              <>
                <div className="sv-cards qv-cards qv-cards-4">
                  <div className="sv-card">
                    <div className="qv-card-label">纸面权益</div>
                    <div className="qv-card-value">
                      ${fmtUsd(runner.lastPrice != null ? (runner.position ? (runner.position.side === 'long' ? runner.cash + runner.position.qty * runner.lastPrice : runner.cash - runner.position.qty * runner.lastPrice) : runner.cash) : runner.cash)}
                    </div>
                  </div>
                  <div className="sv-card">
                    <div className="qv-card-label">总收益</div>
                    {(() => {
                      const cap = runner.cfg?.initialCapital ?? 0
                      const eq = runner.lastPrice != null && runner.position ? (runner.position.side === 'long' ? runner.cash + runner.position.qty * runner.lastPrice : runner.cash - runner.position.qty * runner.lastPrice) : runner.cash
                      const ret = cap > 0 ? (eq / cap - 1) * 100 : 0
                      return <div className={`qv-card-value ${ret >= 0 ? 'up' : 'down'}`}>{fmtPct(ret)}</div>
                    })()}
                  </div>
                  <div className="sv-card">
                    <div className="qv-card-label">当前持仓</div>
                    <div className="qv-card-value">
                      {runner.position ? `${runner.position.side === 'long' ? '多' : '空'} @${fmtPrice(runner.position.entry)}${runner.position.stop != null ? ` ⛔${fmtPrice(runner.position.stop)}` : ''}` : '空仓'}
                    </div>
                  </div>
                  <div className="sv-card">
                    <div className="qv-card-label">交易数 / 最新价</div>
                    <div className="qv-card-value">
                      {runner.trades.length} / {runner.lastPrice != null ? fmtPrice(runner.lastPrice) : '—'}
                    </div>
                  </div>
                </div>
                {runner.equity.length >= 2 && <EquityChart points={runner.equity} />}
                {runner.trades.length > 0 && (
                  <div className="qv-trades">
                    <h3>纸面成交（{runner.trades.length} 笔）</h3>
                    <table className="qv-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>方向</th>
                          <th>入场</th>
                          <th>入场价</th>
                          <th>出场</th>
                          <th>出场价</th>
                          <th>盈亏$</th>
                          <th>收益%</th>
                          <th>原因</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...runner.trades].reverse().map((t, i) => (
                          <tr key={i}>
                            <td>{runner.trades.length - i}</td>
                            <td>{t.direction === 'long' ? '多' : '空'}</td>
                            <td>{fmtTs(t.entryTs)}</td>
                            <td>{fmtPrice(t.entry)}</td>
                            <td>{fmtTs(t.exitTs)}</td>
                            <td>{fmtPrice(t.exit)}</td>
                            <td className={t.pnl >= 0 ? 'up' : 'down'}>{fmtUsd(t.pnl)}</td>
                            <td className={t.retPct >= 0 ? 'up' : 'down'}>{fmtPct(t.retPct)}</td>
                            <td>{t.exitReason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {runner.log.length > 0 && (
                  <div className="qv-trades">
                    <h3>运行日志</h3>
                    <div className="qv-log">
                      {[...runner.log].reverse().slice(0, 60).map((l, i) => (
                        <div key={i} className="qv-log-line">
                          <span className="qv-log-ts">{new Date(l.ts).toLocaleString('zh-CN', { hour12: false })}</span>
                          {l.msg}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
            {!runner.running && runner.trades.length === 0 && !runner.position && (
              <div className="qv-empty">
                模拟盘=第五步流程里的「模拟盘空跑」：在P2里活下来的策略，先来这里接实时行情跑1~3个月，
                <br />
                核对实际信号与回测逻辑一致、滑点假设成立——这一步抓的是执行偏差，不是绩效。
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
