import { useMemo, useState } from 'react'
import { ScanResult, axisValues, getObjective } from '../lib/quant/scan'
import { QParams } from '../lib/quant/types'

interface Props {
  result: ScanResult
  objectiveKey: string
  /** 点格子把该组参数带回回测页 */
  onPick: (params: QParams) => void
}

/**
 * 参数热力图：整片参数地形一眼看形状——成片亮=高原（稳健），孤点亮=尖峰（噪音/过拟合）。
 * 一维扫描渲染为单行。
 */
export default function QuantHeatmap({ result, objectiveKey, onPick }: Props) {
  const objective = getObjective(objectiveKey)
  const [hover, setHover] = useState<number | null>(null)

  const { xs, ys, xKey, yKey, values, vMin, vMax } = useMemo(() => {
    const ax = result.axes
    const xs = axisValues(ax[0])
    const ys = ax.length > 1 ? axisValues(ax[1]) : [NaN]
    const values: (number | null)[] = result.cells.map((c) => (c.metrics ? objective.get(c.metrics) : null))
    let vMin = Infinity
    let vMax = -Infinity
    for (const v of values) {
      if (v == null || !isFinite(v)) continue
      if (v < vMin) vMin = v
      if (v > vMax) vMax = v
    }
    if (!isFinite(vMin)) {
      vMin = 0
      vMax = 1
    }
    if (vMax - vMin < 1e-12) vMax = vMin + 1
    return { xs, ys, xKey: ax[0].key, yKey: ax.length > 1 ? ax[1].key : null, values, vMin, vMax }
  }, [result, objective])

  const color = (v: number | null) => {
    if (v == null || !isFinite(v)) return 'var(--bg-2)'
    const t = (v - vMin) / (vMax - vMin) // 0..1
    // 红(0) → 黄(0.5) → 绿(1)
    const hue = t * 120
    return `hsl(${hue.toFixed(0)} 65% ${(28 + t * 14).toFixed(0)}%)`
  }

  const cell = Math.max(9, Math.min(30, Math.floor(720 / Math.max(xs.length, 1))))
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2))

  const hoverCell = hover != null ? result.cells[hover] : null

  return (
    <div className="qh-box">
      <div className="qh-grid-wrap">
        {/* Y轴标签列 */}
        {yKey && (
          <div className="qh-ylabels" style={{ gridTemplateRows: `repeat(${ys.length}, ${cell}px)` }}>
            {ys.map((y, i) => (
              <span key={i} style={{ height: cell, lineHeight: `${cell}px` }}>
                {y}
              </span>
            ))}
          </div>
        )}
        <div>
          <div
            className="qh-grid"
            style={{
              gridTemplateColumns: `repeat(${xs.length}, ${cell}px)`,
              gridTemplateRows: `repeat(${ys.length}, ${cell}px)`,
            }}
          >
            {result.cells.map((c, i) => (
              <div
                key={i}
                className={`qh-cell${hover === i ? ' qh-hover' : ''}`}
                style={{ background: c.metrics ? color(values[i]) : 'var(--bg-2)' }}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => c.metrics && onPick(c.params)}
              />
            ))}
          </div>
          {/* X轴标签行：格子太密时隔位显示 */}
          <div className="qh-xlabels" style={{ gridTemplateColumns: `repeat(${xs.length}, ${cell}px)` }}>
            {xs.map((x, i) => (
              <span key={i}>{cell < 16 && i % 2 === 1 ? '' : x}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="qh-side">
        <div className="qh-legend">
          <span className="qh-leg-label">{objective.label}</span>
          <div className="qh-leg-bar" />
          <div className="qh-leg-range">
            <span>{fmt(vMin)}</span>
            <span>{fmt(vMax)}</span>
          </div>
          <div className="qh-axis-names">
            横轴 {xKey}
            {yKey ? ` ｜ 纵轴 ${yKey}` : ''}
          </div>
        </div>
        <div className="qh-tip">
          {hoverCell ? (
            hoverCell.metrics ? (
              <>
                <div className="qh-tip-params">
                  {Object.entries(hoverCell.params)
                    .map(([k, v]) => `${k}=${v}`)
                    .join('  ')}
                </div>
                <div>
                  {objective.label} {fmt(objective.get(hoverCell.metrics))} ｜ 总收益{' '}
                  {hoverCell.metrics.totalReturnPct.toFixed(1)}%
                </div>
                <div>
                  回撤 {hoverCell.metrics.maxDrawdownPct.toFixed(1)}% ｜ 夏普 {hoverCell.metrics.sharpe.toFixed(2)} ｜{' '}
                  {hoverCell.metrics.tradeCount} 笔
                </div>
                <div className="qh-tip-hint">点击格子把这组参数带回「回测」页签看逐笔明细</div>
              </>
            ) : (
              <div className="qh-tip-invalid">无效组合：{hoverCell.invalidReason}</div>
            )
          ) : (
            <div className="qh-tip-hint">
              悬停看数值，点击带回参数。
              <br />
              看形状不要只看最亮点：<b>成片亮=参数高原（稳健）</b>，
              <b>孤点亮=参数尖峰（大概率是噪音）</b>——需要精确参数才盈利的策略，盈利属于参数不属于策略。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
