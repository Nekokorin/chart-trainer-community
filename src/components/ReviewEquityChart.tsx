import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChartPoint } from '../lib/reviewAnalytics'
import { nearestReviewPoint, reviewTimeTicks, reviewValueScale } from '../lib/reviewChart'

const date = (ts: number) => new Date(ts).toLocaleDateString('zh-CN')
const timestamp = (p: ChartPoint) => p.label || new Date(p.ts).toLocaleString('zh-CN', { hour12: false })
const format = (value: number, percent: boolean) => `${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}${percent ? '%' : ' U'}`

function chartGeometry(points: ChartPoint[], width: number, percent: boolean, monthly: boolean, includeZero: boolean) {
  const height = width < 500 ? 285 : 320, top = 20, right = 18, bottom = 40
  const scale = reviewValueScale(points.map(p => p.value), includeZero)
  const axis = (value: number) => `${value.toLocaleString('en-US', { maximumFractionDigits: Math.max(0, Math.min(6, 1 - Math.floor(Math.log10(scale.step)))) })}${percent ? '%' : ''}`
  const left = Math.max(54, Math.min(width * .3, Math.max(...scale.ticks.map(v => axis(v).length)) * 7 + 16))
  const plotWidth = Math.max(1, width - left - right), plotHeight = height - top - bottom
  const minT = points[0].ts, maxT = points[points.length - 1].ts
  const x = (ts: number, i: number) => left + (monthly ? (i + .5) / points.length : minT === maxT ? .5 : (ts - minT) / (maxT - minT)) * plotWidth
  const y = (value: number) => top + (scale.high - value) / (scale.high - scale.low) * plotHeight
  const plotted = points.map((p, i) => ({ ...p, x: x(p.ts, i), y: y(p.value) }))
  const line = plotted.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ')
  const capacity = Math.max(2, Math.floor(plotWidth / 80)), every = Math.max(1, Math.ceil(points.length / capacity))
  const timeTicks = monthly ? plotted.filter((_, i) => i % every === 0).map(p => ({ x: p.x, label: p.label || date(p.ts), centered: true }))
    : reviewTimeTicks(minT, maxT, plotWidth).map(t => ({ x: x(t.ts, 0), label: t.label, centered: false }))
  let lowIndex = 0, highIndex = 0
  points.forEach((p, i) => { if (p.value < points[lowIndex].value) lowIndex = i; if (p.value > points[highIndex].value) highIndex = i })
  return { width, height, left, right, top, bottom, plotWidth, plotHeight, scale, axis, minT, maxT, plotted, line, timeTicks, lowIndex, highIndex, y }
}
type Geometry = ReturnType<typeof chartGeometry>

// Hover state lives below this memo boundary; moving the pointer does not rebuild the series or axes.
const StaticPlot = memo(function StaticPlot({ model: m, gradient, monthly, title }: { model: Geometry; gradient: string; monthly: boolean; title: string }) {
  return <svg viewBox={`0 0 ${m.width} ${m.height}`} width={m.width} height={m.height} className="rr-equity-chart" role="img" aria-label={`${title}，${date(m.minT)}至${date(m.maxT)}`}>
    <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#6495ff" stopOpacity=".25"/><stop offset="100%" stopColor="#6495ff" stopOpacity=".02"/></linearGradient></defs>
    {m.scale.ticks.map(v => <g key={v}><line x1={m.left} x2={m.width - m.right} y1={m.y(v)} y2={m.y(v)} className={v === 0 ? 'rr-chart-zero' : 'rr-chart-grid'}/><text x={m.left - 10} y={m.y(v) + 4} textAnchor="end">{m.axis(v)}</text></g>)}
    {m.timeTicks.map((t, i) => <g key={i}><line x1={t.x} x2={t.x} y1={m.top} y2={m.height - m.bottom} className="rr-chart-grid rr-chart-grid-vertical"/><text className="rr-chart-date-tick" x={t.x} y={m.height - 12} textAnchor={t.centered ? 'middle' : t.x < m.left + 34 ? 'start' : t.x > m.width - m.right - 34 ? 'end' : 'middle'}>{t.label}</text></g>)}
    {monthly ? m.plotted.map((p, i) => { const barWidth = Math.max(1, Math.min(38, m.plotWidth / m.plotted.length * .6)); return <rect key={i} x={p.x - barWidth / 2} y={Math.min(m.y(0), p.y)} width={barWidth} height={Math.max(1, Math.abs(p.y - m.y(0)))} rx="2" className={`rr-chart-bar${p.value < 0 ? ' negative' : ''}`}/> }) : <>
      <polygon points={`${m.plotted[0].x},${m.height - m.bottom} ${m.line} ${m.plotted[m.plotted.length - 1].x},${m.height - m.bottom}`} fill={`url(#${gradient})`}/>
      <polyline points={m.line} className="rr-chart-line"/>
      {[...new Set([m.lowIndex, m.highIndex, m.plotted.length - 1])].map(i => <circle key={i} cx={m.plotted[i].x} cy={m.plotted[i].y} r="4" className="rr-chart-extreme"/>)}
    </>}
  </svg>
})

function ChartInspector({ model: m, points, percent, monthly, title }: { model: Geometry; points: ChartPoint[]; percent: boolean; monthly: boolean; title: string }) {
  const [selection, setSelection] = useState<{ index: number; x: number } | null>(null), [pinned, setPinned] = useState(false), [announcement, setAnnouncement] = useState('')
  const pending = useRef(0), button = useRef<HTMLButtonElement>(null), touchStart = useRef<{ x: number; y: number } | null>(null)
  const cancel = () => { cancelAnimationFrame(pending.current); pending.current = 0 }
  useEffect(() => () => cancelAnimationFrame(pending.current), [])
  useEffect(() => { cancel(); setSelection(null); setPinned(false); setAnnouncement('') }, [m])
  const locate = (clientX: number) => {
    const rect = button.current!.getBoundingClientRect(), fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
    const index = monthly ? Math.min(points.length - 1, Math.floor(fraction * points.length)) : nearestReviewPoint(points, m.minT + fraction * (m.maxT - m.minT))
    return { index, x: m.left + fraction * m.plotWidth }
  }
  const select = (index: number) => { cancel(); const i = Math.min(points.length - 1, Math.max(0, index)); setSelection({ index: i, x: m.plotted[i].x }); setAnnouncement(`${timestamp(points[i])}，${title} ${format(points[i].value, percent)}`) }
  const active = selection ? m.plotted[selection.index] : null
  const tooltipWidth = Math.min(230, m.width - 16)
  return <>
    <svg viewBox={`0 0 ${m.width} ${m.height}`} className="rr-chart-hover-layer" aria-hidden="true">
      {active && selection && <><line x1={selection.x} x2={selection.x} y1={m.top} y2={m.height - m.bottom} className="rr-chart-cursor"/><circle cx={active.x} cy={active.y} r="5" className="rr-chart-active"/></>}
    </svg>
    <button ref={button} type="button" className="rr-chart-hit" aria-label={`查看${title}记录；左右方向键切换，回车固定，Escape取消`} aria-pressed={pinned}
      style={{ left: m.left, top: m.top, width: m.plotWidth, height: m.plotHeight }}
      onPointerMove={e => { if (pinned || e.pointerType === 'touch') return; const next = locate(e.clientX); cancel(); pending.current = requestAnimationFrame(() => { pending.current = 0; setSelection(next) }) }}
      onPointerLeave={() => { cancel(); if (!pinned) setSelection(null) }}
      onPointerDown={e => { touchStart.current = { x: e.clientX, y: e.clientY } }}
      onClick={e => { cancel(); if (e.detail && touchStart.current && Math.hypot(e.clientX - touchStart.current.x, e.clientY - touchStart.current.y) > 10) return; const next = e.detail ? locate(e.clientX) : selection || { index: points.length - 1, x: m.plotted[points.length - 1].x }; setSelection(next); setPinned(!pinned); setAnnouncement(`${timestamp(points[next.index])}，${title} ${format(points[next.index].value, percent)}，${pinned ? '已取消固定' : '已固定'}`) }}
      onKeyDown={e => { const index = selection?.index ?? points.length - 1; if (e.key === 'Escape') { cancel(); setPinned(false); setSelection(null); setAnnouncement('已取消固定') } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) { e.preventDefault(); select(e.key === 'Home' ? 0 : e.key === 'End' ? points.length - 1 : index + (e.key === 'ArrowLeft' ? -1 : 1)) } }}
      onBlur={() => { cancel(); if (!pinned) setSelection(null) }}/>
    {active && selection && <div className="rr-chart-tooltip" role="tooltip" style={{ width: tooltipWidth, left: Math.max(8, Math.min(m.width - tooltipWidth - 8, selection.x + 12)), top: Math.max(4, Math.min(m.height - m.bottom - 85, active.y - 90)) }}>
      <span>{timestamp(active)}{pinned ? ' · 已固定' : ''}</span><strong>{title} {format(active.value, percent)}</strong><small>{monthly ? '自然月统计' : '最近数据点 · 圆点对应记录位置'}</small>
    </div>}
    <span className="rr-chart-sr" aria-live="polite">{announcement}</span>
  </>
}

export default function ReviewEquityChart({ points, percent, title, monthly = false, includeZero = true }: { points: ChartPoint[]; percent: boolean; title: string; monthly?: boolean; includeZero?: boolean }) {
  const gradient = useId().replace(/:/g, ''), container = useRef<HTMLDivElement>(null), [width, setWidth] = useState(700)
  useLayoutEffect(() => {
    const node = container.current; if (!node) return
    let frame = 0
    const measure = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setWidth(Math.max(240, Math.floor(node.getBoundingClientRect().width)))) }
    const observer = new ResizeObserver(measure); observer.observe(node); measure()
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [])
  const model = useMemo(() => points.length ? chartGeometry(points, width, percent, monthly, includeZero) : null, [points, width, percent, monthly, includeZero])
  const latest = points[points.length - 1]
  return <div ref={container} className="rr-chart-wrap">
    {!model || !latest ? <div className="rr-chart-empty">所选时间范围内暂无可绘制的数据</div> : <>
      <div className="rr-chart-readout"><div><span>{monthly ? '最后一个月' : '区间末值'} · {latest.label || date(latest.ts)}</span><strong>{title} {format(latest.value, percent)}</strong></div><span>{monthly ? '自然月统计' : '移动查看记录 · 点击固定'}</span></div>
      <div className="rr-chart-stage" style={{ height: model.height }}>
        <StaticPlot model={model} gradient={gradient} monthly={monthly} title={title}/>
        <ChartInspector model={model} points={points} percent={percent} monthly={monthly} title={title}/>
      </div>
      <div className="rr-chart-extrema"><span>区间低点 <b>{format(points[model.lowIndex].value, percent)}</b> · {points[model.lowIndex].label || date(points[model.lowIndex].ts)}</span><span>区间高点 <b>{format(points[model.highIndex].value, percent)}</b> · {points[model.highIndex].label || date(points[model.highIndex].ts)}</span></div>
    </>}
  </div>
}
