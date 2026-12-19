import { registerOverlay } from 'klinecharts'
// KLineChart Pro 开源扩展工具（Apache-2.0，见 overlays-pro/LICENSE）：
// arrow/circle/rect/triangle/parallelogram/斐波系列/江恩箱/艾略特浪型/ABCD/XABCD
import proOverlays from './overlays-pro'

/**
 * 自定义标注 overlay（TradingView 式工具集里库没有内置的部分）。
 * 库内置可直接用：segment/rayLine/straightLine/horizontal*/
/* vertical*/
/* priceChannelLine/parallelStraightLine/fibonacciLine/priceLine/simpleAnnotation/simpleTag */

interface Coord {
  x: number
  y: number
}

interface FigureCtx {
  overlay: {
    extendData?: unknown
    points?: { value?: number; dataIndex?: number; timestamp?: number }[]
  }
  coordinates: Coord[]
  precision: { price: number; volume: number }
  bounding?: { width: number; height?: number }
}

/** 计划价位线的 extendData（AI交易计划：挂单/止损/止盈；笔记点位上图复用并加柔和样式） */
export interface PlanLineData {
  text?: string
  color?: string
  /** 线透明度 0~1（笔记点位按重要度分层用；不传=1 实线原样） */
  alpha?: number
  /** 柔和标签：半透明底+彩色字（默认=实色底+深色字，AI交易计划风格） */
  soft?: boolean
}

const GOLD = '#e8b339'
const GREEN = '#26a69a'
const RED = '#ef5350'

/** VPVR 数据源：ChartPanel 每次数据变化时喂入当前可见K线 */
interface VpvrBar {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

let vpvrSource: VpvrBar[] = []

export function setVpvrSource(data: VpvrBar[]) {
  vpvrSource = data
}

/** VPVR 专属设置（存在 overlay.extendData，改动即重绘） */
export interface VpvrSettings {
  rows: number
  barOpacity: number // 0~1 量柱透明度
  upColor: string
  dnColor: string
}

export const DEFAULT_VPVR: VpvrSettings = {
  rows: 24,
  barOpacity: 0.35,
  upColor: '#26a69a',
  dnColor: '#ef5350',
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

let registered = false

export function registerCustomOverlays() {
  if (registered) return
  registered = true

  // KLineChart Pro 的17个扩展工具
  for (const o of proOverlays) {
    registerOverlay(o as never)
  }

  // 有限长度的平行通道/平行直线（内置版无限延伸，这版端点画到哪线就到哪，拖点控制长度）
  const projOffset = (a: Coord, b: Coord, c: Coord): Coord => {
    const abx = b.x - a.x
    const aby = b.y - a.y
    const len2 = abx * abx + aby * aby || 1
    const t = ((c.x - a.x) * abx + (c.y - a.y) * aby) / len2
    return { x: c.x - (a.x + t * abx), y: c.y - (a.y + t * aby) }
  }
  const boundedParallel = (name: string, fill: boolean) =>
    registerOverlay({
      name,
      totalStep: 4,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: true,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ coordinates }: FigureCtx) => {
        if (coordinates.length < 2) return []
        const [a, b, c] = coordinates
        const figs: unknown[] = [{ type: 'line', attrs: { coordinates: [a, b] } }]
        if (c) {
          const v = projOffset(a, b, c)
          const a2 = { x: a.x + v.x, y: a.y + v.y }
          const b2 = { x: b.x + v.x, y: b.y + v.y }
          figs.push({ type: 'line', attrs: { coordinates: [a2, b2] } })
          if (fill) {
            figs.push({ type: 'polygon', attrs: { coordinates: [a, b, b2, a2] }, styles: { style: 'fill' } })
          }
        }
        return figs
      },
    } as never)
  boundedParallel('channelSegment', true)
  boundedParallel('parallelSegment', false)

  // 文字标注 / 威科夫阶段标记（extendData = 文本，或 {text,color} 自定义底色）
  registerOverlay({
    name: 'textMark',
    totalStep: 2,
    createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
      if (coordinates.length === 0) return []
      const ed = overlay.extendData
      let text = '标注'
      let bg = GOLD
      if (typeof ed === 'string') text = ed
      else if (ed && typeof ed === 'object') {
        const o = ed as { text?: string; color?: string }
        text = o.text ?? '标注'
        bg = o.color ?? GOLD
      }
      return [
        {
          type: 'text',
          attrs: { x: coordinates[0].x, y: coordinates[0].y, text, align: 'center', baseline: 'bottom' },
          styles: {
            color: '#0b0e14',
            size: 12,
            weight: 'bold',
            backgroundColor: bg,
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 3,
            paddingBottom: 3,
          },
        },
      ]
    },
  } as never)

  // 价格标签（显示所在价位）
  registerOverlay({
    name: 'priceLabel',
    totalStep: 2,
    createPointFigures: ({ overlay, coordinates, precision }: FigureCtx) => {
      if (coordinates.length === 0) return []
      const v = overlay.points?.[0]?.value
      const text = typeof v === 'number' ? v.toFixed(precision.price) : ''
      return [
        {
          type: 'text',
          attrs: { x: coordinates[0].x, y: coordinates[0].y, text, align: 'center', baseline: 'bottom' },
          styles: {
            color: '#0b0e14',
            size: 12,
            weight: 'bold',
            backgroundColor: '#d0d6e0',
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 3,
            paddingBottom: 3,
          },
        },
      ]
    },
  } as never)

  // 计划价位线：整宽虚线 + 右侧彩色标签（名称/仓位 @价格），AI交易计划的挂单/止损/止盈用
  registerOverlay({
    name: 'planLine',
    totalStep: 2,
    createPointFigures: ({ overlay, coordinates, precision, bounding }: FigureCtx) => {
      if (coordinates.length === 0) return []
      const ed = (overlay.extendData ?? {}) as PlanLineData
      const color = ed.color ?? '#4dd0e1'
      const a = ed.alpha ?? 1
      const lineColor = a < 1 ? hexToRgba(color, a) : color
      const v = overlay.points?.[0]?.value
      const price = typeof v === 'number' ? v.toFixed(precision.price) : ''
      const text = `${ed.text ?? '价位'} @${price}`
      const y = coordinates[0].y
      const w = bounding?.width ?? coordinates[0].x + 4000
      return [
        {
          type: 'line',
          attrs: { coordinates: [{ x: 0, y }, { x: w, y }] },
          styles: { style: 'dashed', dashedValue: [5, 4], color: lineColor, size: 1 },
        },
        {
          type: 'text',
          attrs: { x: w - 6, y: y - 3, text, align: 'right', baseline: 'bottom' },
          styles: ed.soft
            ? {
                color: hexToRgba(color, Math.min(1, a + 0.25)),
                size: 10,
                backgroundColor: hexToRgba(color, 0.10 + a * 0.10),
                borderRadius: 3,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 1,
                paddingBottom: 1,
              }
            : {
                color: '#0b0e14',
                size: 11,
                weight: 'bold',
                backgroundColor: color,
                borderRadius: 3,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 2,
                paddingBottom: 2,
              },
        },
      ]
    },
  } as never)

  // 计划价位区间带：两价位间整宽半透明色带 + 上下虚线边 + 右侧标签（笔记点位上图用）
  registerOverlay({
    name: 'planBand',
    totalStep: 3,
    lock: true,
    createPointFigures: ({ overlay, coordinates, precision, bounding }: FigureCtx) => {
      if (coordinates.length < 2) return []
      const ed = (overlay.extendData ?? {}) as PlanLineData
      const color = ed.color ?? '#4dd0e1'
      const a = ed.alpha ?? 1
      const lineColor = a < 1 ? hexToRgba(color, a) : color
      const w = bounding?.width ?? 4000
      const y0 = Math.min(coordinates[0].y, coordinates[1].y)
      const y1 = Math.max(coordinates[0].y, coordinates[1].y)
      const p = overlay.points ?? []
      const vLo = Math.min(p[0]?.value ?? 0, p[1]?.value ?? 0)
      const vHi = Math.max(p[0]?.value ?? 0, p[1]?.value ?? 0)
      const text = `${ed.text ?? '区间'} ${vLo.toFixed(precision.price)}~${vHi.toFixed(precision.price)}`
      return [
        {
          type: 'rect',
          attrs: { x: 0, y: y0, width: w, height: Math.max(y1 - y0, 1) },
          styles: { style: 'fill', color: hexToRgba(color.startsWith('#') ? color : '#4dd0e1', 0.1 * a) },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: 0, y: y0 }, { x: w, y: y0 }] },
          styles: { style: 'dashed', dashedValue: [5, 4], color: lineColor, size: 1 },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: 0, y: y1 }, { x: w, y: y1 }] },
          styles: { style: 'dashed', dashedValue: [5, 4], color: lineColor, size: 1 },
        },
        {
          type: 'text',
          attrs: { x: w - 6, y: y0 - 3, text, align: 'right', baseline: 'bottom' },
          styles: ed.soft
            ? {
                color: hexToRgba(color, Math.min(1, a + 0.25)),
                size: 10,
                backgroundColor: hexToRgba(color, 0.10 + a * 0.10),
                borderRadius: 3,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 1,
                paddingBottom: 1,
              }
            : {
                color: '#0b0e14',
                size: 11,
                weight: 'bold',
                backgroundColor: color,
                borderRadius: 3,
                paddingLeft: 5,
                paddingRight: 5,
                paddingTop: 2,
                paddingBottom: 2,
              },
        },
      ]
    },
  } as never)

  // 笔记点位单体overlay：一次承载全部价位线+区间带，标签在右侧做全局防重叠排布
  // （每级独立overlay时标签互不知情必然撞车，同 execChain 的解法）。
  // points 顺序 = items 顺序展开：line占1个点(price)，band占2个点(high,low)。
  // totalStep 必须≤点数+1：点数<totalStep-1 时 overlay 停在"绘制中"，而全图只有一个
  // 绘制中槽位，后创建的会顶掉先创建的（曾用9999导致价位线被 timeMarks 顶掉不显示）
  registerOverlay({
    name: 'noteLevels',
    totalStep: 2,
    lock: true,
    createPointFigures: ({ overlay, coordinates, precision, bounding }: FigureCtx) => {
      const d = (overlay.extendData ?? {}) as {
        items?: { label: string; color: string; alpha?: number; band?: boolean }[]
      }
      const items = d.items ?? []
      if (coordinates.length === 0 || items.length === 0) return []
      const w = bounding?.width ?? 4000
      const pts = overlay.points ?? []
      const fmt = (v: unknown) => (typeof v === 'number' ? v.toFixed(precision.price) : '')
      const figures: unknown[] = []
      // 第一遍：画线/带，收集标签（自然位置=线上方/带上沿上方）
      const labs: { text: string; color: string; alpha: number; lineY: number }[] = []
      let ci = 0
      for (const it of items) {
        const color = it.color
        const a = it.alpha ?? 1
        const lineColor = hexToRgba(color, a)
        if (it.band) {
          const c0 = coordinates[ci]
          const c1 = coordinates[ci + 1]
          const vHi = fmt(pts[ci]?.value)
          const vLo = fmt(pts[ci + 1]?.value)
          ci += 2
          if (!c0 || !c1) continue
          const y0 = Math.min(c0.y, c1.y)
          const y1 = Math.max(c0.y, c1.y)
          figures.push(
            {
              type: 'rect',
              attrs: { x: 0, y: y0, width: w, height: Math.max(y1 - y0, 1) },
              styles: { style: 'fill', color: hexToRgba(color, 0.05 * a) },
            },
            {
              type: 'line',
              attrs: { coordinates: [{ x: 0, y: y0 }, { x: w, y: y0 }] },
              styles: { style: 'dashed', dashedValue: [5, 4], color: lineColor, size: 1 },
            },
            {
              type: 'line',
              attrs: { coordinates: [{ x: 0, y: y1 }, { x: w, y: y1 }] },
              styles: { style: 'dashed', dashedValue: [5, 4], color: lineColor, size: 1 },
            },
          )
          labs.push({ text: `${it.label} ${vLo}~${vHi}`, color, alpha: a, lineY: y0 })
        } else {
          const c = coordinates[ci]
          const price = fmt(pts[ci]?.value)
          ci += 1
          if (!c) continue
          figures.push({
            type: 'line',
            attrs: { coordinates: [{ x: 0, y: c.y }, { x: w, y: c.y }] },
            styles: { style: 'dashed', dashedValue: [5, 4], color: lineColor, size: 1 },
          })
          labs.push({ text: `${it.label} @${price}`, color, alpha: a, lineY: c.y })
        }
      }
      // 第二遍：标签全局排布——全部右对齐（横向必然重叠），按自然位置从上到下顺排，
      // 冲突就下移；离所属线超过12px补一条细连接线指回去
      const H = 17
      labs.sort((p, q) => p.lineY - q.lineY)
      let prevBottom = -Infinity
      for (const lb of labs) {
        const top = Math.max(lb.lineY - H - 2, prevBottom + 2)
        prevBottom = top + H
        const mid = top + H / 2
        if (Math.abs(mid - lb.lineY) > 12) {
          figures.push({
            type: 'line',
            attrs: { coordinates: [{ x: w - 3, y: lb.lineY }, { x: w - 3, y: mid }] },
            styles: { color: hexToRgba(lb.color, 0.35), size: 1 },
          })
        }
        figures.push({
          type: 'text',
          attrs: { x: w - 6, y: top, text: lb.text, align: 'right', baseline: 'top' },
          styles: {
            color: hexToRgba(lb.color, Math.min(1, lb.alpha + 0.25)),
            size: 10,
            backgroundColor: hexToRgba(lb.color, 0.1 + lb.alpha * 0.1),
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 1,
            paddingBottom: 1,
          },
        })
      }
      return figures
    },
  } as never)

  // 时间标记单体overlay：一次承载全部竖虚线（单日）/时间窗色带（区间）+顶部标签
  // （每条独立overlay时标签互不知情必然撞车，同 noteLevels/execChain 的解法）。
  // points 顺序 = items 顺序展开：每项固定2个点，单日两点重合按单线画。
  // 标签防重叠：按x从左到右贪心放行，与本行上一个标签横向冲突就换下一行。
  registerOverlay({
    name: 'timeMarks',
    totalStep: 2, // 见 noteLevels：>点数+1 会滞留"绘制中"槽位被互相顶掉
    lock: true,
    createPointFigures: ({ overlay, coordinates, bounding }: FigureCtx) => {
      const d = (overlay.extendData ?? {}) as { items?: { text: string; color?: string }[] }
      const items = d.items ?? []
      if (coordinates.length === 0 || items.length === 0) return []
      const h = bounding?.height ?? 4000
      const w = bounding?.width ?? 4000
      const figures: unknown[] = []
      const labs: { text: string; color: string; x: number }[] = []
      for (let i = 0; i < items.length; i++) {
        const c0 = coordinates[i * 2]
        const c1raw = coordinates[i * 2 + 1]
        if (!c0) continue
        const color = items[i].color ?? '#ab47bc'
        const x0 = c0.x
        const x1 = c1raw != null && Math.abs(c1raw.x - x0) >= 1 ? c1raw.x : null
        figures.push({
          type: 'line',
          attrs: { coordinates: [{ x: x0, y: 0 }, { x: x0, y: h }] },
          styles: { style: 'dashed', dashedValue: [5, 4], color, size: 1 },
        })
        if (x1 != null) {
          figures.push(
            {
              type: 'line',
              attrs: { coordinates: [{ x: x1, y: 0 }, { x: x1, y: h }] },
              styles: { style: 'dashed', dashedValue: [5, 4], color, size: 1 },
            },
            {
              type: 'rect',
              attrs: { x: Math.min(x0, x1), y: 0, width: Math.abs(x1 - x0), height: h },
              styles: { style: 'fill', color: hexToRgba(color.startsWith('#') ? color : '#ab47bc', 0.08) },
            },
          )
        }
        labs.push({ text: items[i].text ?? '时间点', color, x: x1 != null ? (x0 + x1) / 2 : x0 })
      }
      // 估算标签宽度（11px字号：CJK≈11px/字、ASCII≈6px，左右padding共10）——canvas文本无法在此precise测量
      const estWidth = (t: string) => {
        let px = 10
        for (const ch of t) px += ch.charCodeAt(0) > 255 ? 11 : 6
        return px
      }
      const ROW_H = 19
      labs.sort((a, b) => a.x - b.x)
      const rowRight: number[] = []
      for (const lb of labs) {
        const wd = estWidth(lb.text)
        // 中心点夹回图内，防止边缘标签被裁掉
        const cx = Math.min(Math.max(lb.x, wd / 2 + 2), w - wd / 2 - 2)
        const left = cx - wd / 2
        let row = 0
        while (row < rowRight.length && left < rowRight[row] + 4) row++
        if (row === rowRight.length) rowRight.push(-Infinity)
        rowRight[row] = left + wd
        figures.push({
          type: 'text',
          attrs: { x: cx, y: 4 + row * ROW_H, text: lb.text, align: 'center', baseline: 'top' },
          styles: {
            color: '#fff',
            size: 11,
            weight: 'bold',
            backgroundColor: lb.color,
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
          },
        })
      }
      return figures
    },
  } as never)

  // 上/下箭头标记（买卖点）
  registerOverlay({
    name: 'arrowUpMark',
    totalStep: 2,
    createPointFigures: ({ coordinates }: FigureCtx) =>
      coordinates.length > 0
        ? [
            {
              type: 'text',
              attrs: { x: coordinates[0].x, y: coordinates[0].y, text: '▲', align: 'center', baseline: 'top' },
              styles: { color: GREEN, size: 16, backgroundColor: 'transparent' },
            },
          ]
        : [],
  } as never)

  registerOverlay({
    name: 'arrowDownMark',
    totalStep: 2,
    createPointFigures: ({ coordinates }: FigureCtx) =>
      coordinates.length > 0
        ? [
            {
              type: 'text',
              attrs: { x: coordinates[0].x, y: coordinates[0].y, text: '▼', align: 'center', baseline: 'bottom' },
              styles: { color: RED, size: 16, backgroundColor: 'transparent' },
            },
          ]
        : [],
  } as never)

  // 笔记标记（📝画在对应K线上方，extendData={count}，点击弹出笔记内容）
  registerOverlay({
    name: 'noteMark',
    totalStep: 2,
    lock: true,
    createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
      if (coordinates.length === 0) return []
      // color=来源色（对齐笔记页），stack=同一根K线多来源时的纵向堆叠层号
      const d = (overlay.extendData ?? {}) as { count?: number; color?: string; stack?: number }
      const label = d.count && d.count > 1 ? `📝${d.count}` : '📝'
      return [
        {
          type: 'text',
          attrs: {
            x: coordinates[0].x,
            y: coordinates[0].y - 6 - (d.stack ?? 0) * 23,
            text: label,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            color: '#1a1a1a',
            size: 12,
            weight: 'bold',
            backgroundColor: d.color ?? 'rgba(232, 179, 57, 0.92)',
            borderRadius: 4,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
          },
        },
      ]
    },
  } as never)

  // 成交标记（复盘跳转用：开仓/加仓/减仓/平仓点位，extendData={text,color}）
  registerOverlay({
    name: 'execMark',
    totalStep: 2,
    lock: true,
    createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
      if (coordinates.length === 0) return []
      const d = (overlay.extendData ?? {}) as { text?: string; color?: string }
      const color = d.color ?? GOLD
      return [
        {
          type: 'circle',
          attrs: { x: coordinates[0].x, y: coordinates[0].y, r: 4 },
          styles: { style: 'stroke_fill', color, borderColor: '#fff' },
        },
        {
          type: 'text',
          attrs: { x: coordinates[0].x, y: coordinates[0].y - 8, text: d.text ?? '', align: 'center', baseline: 'bottom' },
          styles: {
            color: '#fff',
            size: 11,
            weight: 'bold',
            backgroundColor: color,
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
          },
        },
      ]
    },
  } as never)

  // 成交链标记（复盘跳转用v2）：一个overlay承载整笔交易全部成交点，
  // 标签做防重叠布局——按x贪心放置，冲突则上下交错逐档抬升，离点远时画引线
  registerOverlay({
    name: 'execChain',
    totalStep: 2, // 见 noteLevels：>点数+1 会滞留"绘制中"槽位被互相顶掉
    lock: true,
    createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
      const d = (overlay.extendData ?? {}) as { items?: { text: string; color: string }[] }
      const items = d.items ?? []
      if (coordinates.length === 0 || items.length === 0) return []
      const figures: unknown[] = []
      for (let i = 0; i < coordinates.length; i++) {
        figures.push({
          type: 'circle',
          attrs: { x: coordinates[i].x, y: coordinates[i].y, r: 4 },
          styles: { style: 'stroke_fill', color: items[i]?.color ?? GOLD, borderColor: '#fff' },
        })
      }
      // 标签尺寸估算（11px字号：CJK≈11px/半角≈6.4px + 内边距）
      const estWidth = (t: string) => {
        let w = 12
        for (const ch of t) w += ch.charCodeAt(0) > 0x2e80 ? 11 : 6.4
        return w
      }
      const H = 20
      const placed: { x0: number; x1: number; y0: number; y1: number }[] = []
      const order = coordinates
        .map((_, i) => i)
        .filter((i) => items[i])
        .sort((a, b) => coordinates[a].x - coordinates[b].x)
      for (const i of order) {
        const it = items[i]
        const c = coordinates[i]
        const w = estWidth(it.text)
        let rect: { x0: number; x1: number; y0: number; y1: number } | null = null
        let above = true
        for (let tier = 0; tier < 16; tier++) {
          const tryAbove = tier % 2 === 0
          const lift = Math.floor(tier / 2)
          const yTop = tryAbove ? c.y - 12 - lift * (H + 2) - H : c.y + 12 + lift * (H + 2)
          const r = { x0: c.x - w / 2, x1: c.x + w / 2, y0: yTop, y1: yTop + H }
          if (!placed.some((p) => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0)) {
            rect = r
            above = tryAbove
            break
          }
        }
        if (!rect) {
          // 16档还放不下就硬放最远上方（极端密集时至少不叠在一起看不清点）
          const top = Math.min(...placed.map((p) => p.y0), c.y) - H - 2
          rect = { x0: c.x - w / 2, x1: c.x + w / 2, y0: top, y1: top + H }
          above = true
        }
        placed.push(rect)
        // 引线：标签离点超过一档距离时补一条淡线连回成交点
        const gap = above ? c.y - rect.y1 : rect.y0 - c.y
        if (gap > 14) {
          figures.push({
            type: 'line',
            attrs: {
              coordinates: [
                { x: c.x, y: above ? c.y - 5 : c.y + 5 },
                { x: c.x, y: above ? rect.y1 : rect.y0 },
              ],
            },
            styles: { color: 'rgba(255,255,255,0.3)', size: 1 },
          })
        }
        figures.push({
          type: 'text',
          attrs: {
            x: c.x,
            y: above ? rect.y1 : rect.y0,
            text: it.text,
            align: 'center',
            baseline: above ? 'bottom' : 'top',
          },
          styles: {
            color: '#fff',
            size: 11,
            weight: 'bold',
            backgroundColor: it.color,
            borderRadius: 3,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
          },
        })
      }
      return figures
    },
  } as never)

  // 多空仓位工具（TradingView Long/Short Position）：3点 = 入场 → 止损 → 目标
  const positionOverlay = (name: string, long: boolean) =>
    registerOverlay({
      name,
      totalStep: 4,
      needDefaultPointFigure: true,
      createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
        if (coordinates.length < 2) return []
        const [en, st, tg] = coordinates
        const x0 = en.x
        const x1 = en.x + 150
        const figures: unknown[] = []
        // 止损区
        figures.push({
          type: 'polygon',
          attrs: {
            coordinates: [
              { x: x0, y: en.y },
              { x: x1, y: en.y },
              { x: x1, y: st.y },
              { x: x0, y: st.y },
            ],
          },
          styles: { style: 'stroke_fill', color: 'rgba(239,83,80,0.15)', borderColor: RED },
        })
        // 目标区
        if (tg) {
          figures.push({
            type: 'polygon',
            attrs: {
              coordinates: [
                { x: x0, y: en.y },
                { x: x1, y: en.y },
                { x: x1, y: tg.y },
                { x: x0, y: tg.y },
              ],
            },
            styles: { style: 'stroke_fill', color: 'rgba(38,166,154,0.15)', borderColor: GREEN },
          })
          const pv = overlay.points ?? []
          const e = pv[0]?.value
          const s = pv[1]?.value
          const t = pv[2]?.value
          if (e != null && s != null && t != null && e !== s) {
            const rr = Math.abs(t - e) / Math.abs(e - s)
            const stopPct = ((Math.abs(e - s) / e) * 100).toFixed(2)
            const tgPct = ((Math.abs(t - e) / e) * 100).toFixed(2)
            figures.push({
              type: 'text',
              attrs: {
                x: (x0 + x1) / 2,
                y: en.y,
                text: `${long ? '多' : '空'} 盈亏比 1:${rr.toFixed(2)} · 目标${tgPct}% 止损${stopPct}%`,
                align: 'center',
                baseline: 'bottom',
              },
              styles: {
                color: '#0b0e14',
                size: 11,
                weight: 'bold',
                backgroundColor: long ? GREEN : RED,
                borderRadius: 2,
                paddingLeft: 4,
                paddingRight: 4,
                paddingTop: 2,
                paddingBottom: 2,
              },
            })
          }
        }
        // 入场线
        figures.push({
          type: 'line',
          attrs: { coordinates: [{ x: x0, y: en.y }, { x: x1, y: en.y }] },
          styles: { color: '#d0d6e0', size: 1 },
        })
        return figures
      },
    } as never)

  positionOverlay('longPosition', true)
  positionOverlay('shortPosition', false)

  // ---- 测量家族 ----
  const fmtDuration = (ms: number): string => {
    const d = Math.floor(ms / 86_400_000)
    const h = Math.floor((ms % 86_400_000) / 3_600_000)
    const m = Math.floor((ms % 3_600_000) / 60_000)
    if (d > 0) return h > 0 ? `${d}天${h}小时` : `${d}天`
    if (h > 0) return m > 0 ? `${h}小时${m}分` : `${h}小时`
    return `${m}分`
  }

  const measureText = (text: string, x: number, y: number, color: string) => ({
    type: 'text',
    attrs: { x, y, text, align: 'center', baseline: 'bottom' },
    styles: {
      color: '#fff',
      size: 11,
      weight: 'bold',
      backgroundColor: color,
      borderRadius: 2,
      paddingLeft: 5,
      paddingRight: 5,
      paddingTop: 2,
      paddingBottom: 2,
    },
  })

  // 50% 中线（虚线）
  const midLine = (a: Coord, b: Coord, color: string) => ({
    type: 'line',
    attrs: {
      coordinates: [
        { x: Math.min(a.x, b.x), y: (a.y + b.y) / 2 },
        { x: Math.max(a.x, b.x), y: (a.y + b.y) / 2 },
      ],
    },
    styles: { style: 'dashed', color },
  })

  // 测量（价格+日期区间：Δ价 / Δ% / 根数 / 时长，默认画出50%位置）
  registerOverlay({
    name: 'measure',
    totalStep: 3,
    needDefaultPointFigure: true,
    createPointFigures: ({ overlay, coordinates, precision }: FigureCtx) => {
      if (coordinates.length !== 2) return []
      const [a, b] = coordinates
      const p = overlay.points ?? []
      const v1 = p[0]?.value
      const v2 = p[1]?.value
      const dv = v1 != null && v2 != null ? v2 - v1 : 0
      const pct = v1 ? (dv / v1) * 100 : 0
      const bars = (p[1]?.dataIndex ?? 0) - (p[0]?.dataIndex ?? 0)
      const dur =
        p[0]?.timestamp != null && p[1]?.timestamp != null
          ? fmtDuration(Math.abs(p[1].timestamp - p[0].timestamp))
          : ''
      const up = dv >= 0
      const color = up ? GREEN : RED
      return [
        {
          type: 'polygon',
          attrs: { coordinates: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }] },
          styles: {
            style: 'stroke_fill',
            color: up ? 'rgba(38,166,154,0.10)' : 'rgba(239,83,80,0.10)',
            borderColor: color,
          },
        },
        midLine(a, b, color),
        measureText(
          `${dv >= 0 ? '+' : ''}${dv.toFixed(precision.price)}（${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%）· ${Math.abs(bars)}根${dur ? ` · ${dur}` : ''}`,
          (a.x + b.x) / 2,
          Math.min(a.y, b.y),
          color,
        ),
      ]
    },
  } as never)

  // 价格范围（只量价格：Δ价 / Δ%，带50%中线）
  registerOverlay({
    name: 'priceRange',
    totalStep: 3,
    needDefaultPointFigure: true,
    createPointFigures: ({ overlay, coordinates, precision }: FigureCtx) => {
      if (coordinates.length !== 2) return []
      const [a, b] = coordinates
      const p = overlay.points ?? []
      const v1 = p[0]?.value
      const v2 = p[1]?.value
      const dv = v1 != null && v2 != null ? v2 - v1 : 0
      const pct = v1 ? (dv / v1) * 100 : 0
      const up = dv >= 0
      const color = up ? GREEN : RED
      const x0 = Math.min(a.x, b.x)
      const x1 = Math.max(a.x, b.x)
      return [
        {
          type: 'line',
          attrs: { coordinates: [{ x: x0, y: a.y }, { x: x1, y: a.y }] },
          styles: { color },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: x0, y: b.y }, { x: x1, y: b.y }] },
          styles: { color },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: (x0 + x1) / 2, y: a.y }, { x: (x0 + x1) / 2, y: b.y }] },
          styles: { color },
        },
        midLine(a, b, color),
        measureText(
          `${dv >= 0 ? '+' : ''}${dv.toFixed(precision.price)}（${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%）`,
          (x0 + x1) / 2,
          Math.min(a.y, b.y),
          color,
        ),
      ]
    },
  } as never)

  // VPVR 成交量分布（框选两点，统计框内K线的量价分布；两点需上下错开）
  registerOverlay({
    name: 'vpvr',
    totalStep: 3,
    needDefaultPointFigure: true,
    createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
      if (coordinates.length !== 2) return []
      const p = overlay.points ?? []
      const t1 = p[0]?.timestamp
      const t2 = p[1]?.timestamp
      const v1 = p[0]?.value
      const v2 = p[1]?.value
      const [c1, c2] = coordinates
      if (t1 == null || t2 == null || v1 == null || v2 == null) return []
      if (Math.abs(v2 - v1) < 1e-12) return []
      // 用两个锚点的 (价格,像素y) 线性映射任意价格到像素
      const yOf = (price: number) => c1.y + ((price - v1) * (c2.y - c1.y)) / (v2 - v1)
      const tLo = Math.min(t1, t2)
      const tHi = Math.max(t1, t2)
      const bars = vpvrSource.filter((k) => k.timestamp >= tLo && k.timestamp <= tHi)
      if (bars.length === 0) return []
      let pLo = Infinity
      let pHi = -Infinity
      for (const b of bars) {
        if (b.low < pLo) pLo = b.low
        if (b.high > pHi) pHi = b.high
      }
      if (!(pHi > pLo)) return []
      const cfg =
        overlay.extendData && typeof overlay.extendData === 'object'
          ? { ...DEFAULT_VPVR, ...(overlay.extendData as Partial<VpvrSettings>) }
          : DEFAULT_VPVR
      const ROWS = Math.max(4, Math.min(96, Math.round(cfg.rows)))
      const step = (pHi - pLo) / ROWS
      const up = new Array<number>(ROWS).fill(0)
      const dn = new Array<number>(ROWS).fill(0)
      for (const b of bars) {
        const span = Math.max(b.high - b.low, 1e-12)
        const isUp = b.close >= b.open
        for (let i = 0; i < ROWS; i++) {
          const bLo = pLo + i * step
          const bHi = bLo + step
          const ov = Math.min(bHi, b.high) - Math.max(bLo, b.low)
          if (ov <= 0) continue
          const vol = (b.volume * ov) / span
          if (isUp) up[i] += vol
          else dn[i] += vol
        }
      }
      const totals = up.map((u, i) => u + dn[i])
      const maxV = Math.max(...totals)
      if (maxV <= 0) return []
      const pocIdx = totals.indexOf(maxV)
      const x0 = Math.min(c1.x, c2.x)
      const x1 = Math.max(c1.x, c2.x)
      const maxW = (x1 - x0) * 0.95
      const figs: unknown[] = [
        {
          type: 'line',
          attrs: { coordinates: [{ x: x0, y: yOf(pLo) }, { x: x0, y: yOf(pHi) }] },
          styles: { style: 'dashed', color: 'rgba(232,179,57,0.5)' },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: x1, y: yOf(pLo) }, { x: x1, y: yOf(pHi) }] },
          styles: { style: 'dashed', color: 'rgba(232,179,57,0.5)' },
        },
      ]
      const pocAlpha = Math.min(cfg.barOpacity + 0.25, 0.9)
      for (let i = 0; i < ROWS; i++) {
        if (totals[i] <= 0) continue
        const yA = yOf(pLo + (i + 1) * step)
        const yB = yOf(pLo + i * step)
        const y = Math.min(yA, yB) + 0.5
        const h = Math.max(Math.abs(yB - yA) - 1, 1)
        const wU = (up[i] / maxV) * maxW
        const wD = (dn[i] / maxV) * maxW
        const isPoc = i === pocIdx
        if (wU > 0) {
          figs.push({
            type: 'rect',
            attrs: { x: x0, y, width: wU, height: h },
            styles: {
              style: 'fill',
              color: isPoc ? hexToRgba(GOLD, pocAlpha) : hexToRgba(cfg.upColor, cfg.barOpacity),
            },
          })
        }
        if (wD > 0) {
          figs.push({
            type: 'rect',
            attrs: { x: x0 + wU, y, width: wD, height: h },
            styles: {
              style: 'fill',
              color: isPoc ? hexToRgba(GOLD, pocAlpha * 0.8) : hexToRgba(cfg.dnColor, cfg.barOpacity),
            },
          })
        }
      }
      const pocY = yOf(pLo + (pocIdx + 0.5) * step)
      figs.push({
        type: 'line',
        attrs: { coordinates: [{ x: x0, y: pocY }, { x: x1, y: pocY }] },
        styles: { color: GOLD, size: 1 },
      })
      return figs
    },
  } as never)

  // 日期范围（只量时间：根数 / 时长）
  registerOverlay({
    name: 'dateRange',
    totalStep: 3,
    needDefaultPointFigure: true,
    createPointFigures: ({ overlay, coordinates }: FigureCtx) => {
      if (coordinates.length !== 2) return []
      const [a, b] = coordinates
      const p = overlay.points ?? []
      const bars = (p[1]?.dataIndex ?? 0) - (p[0]?.dataIndex ?? 0)
      const dur =
        p[0]?.timestamp != null && p[1]?.timestamp != null
          ? fmtDuration(Math.abs(p[1].timestamp - p[0].timestamp))
          : ''
      const y0 = Math.min(a.y, b.y)
      const y1 = Math.max(a.y, b.y)
      const color = GOLD
      return [
        {
          type: 'line',
          attrs: { coordinates: [{ x: a.x, y: y0 }, { x: a.x, y: y1 }] },
          styles: { color },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: b.x, y: y0 }, { x: b.x, y: y1 }] },
          styles: { color },
        },
        {
          type: 'line',
          attrs: { coordinates: [{ x: a.x, y: (y0 + y1) / 2 }, { x: b.x, y: (y0 + y1) / 2 }] },
          styles: { color },
        },
        measureText(`${Math.abs(bars)}根${dur ? ` · ${dur}` : ''}`, (a.x + b.x) / 2, y0, '#8a6d1f'),
      ]
    },
  } as never)
}

export interface ToolDef {
  key: string
  name: string
  icon: string
}

export interface ToolGroup {
  id: string
  title: string
  tools: ToolDef[]
}

/** TradingView 式分组工具清单（key = overlay 名） */
export const TOOL_GROUPS: ToolGroup[] = [
  {
    id: 'lines',
    title: '线条',
    tools: [
      { key: 'segment', name: '趋势线', icon: '╱' },
      { key: 'rayLine', name: '射线', icon: '↗' },
      { key: 'straightLine', name: '延长线', icon: '⟷' },
      { key: 'horizontalStraightLine', name: '水平线', icon: '─' },
      { key: 'horizontalRayLine', name: '水平射线', icon: '⇢' },
      { key: 'horizontalSegment', name: '水平线段', icon: '⊣⊢' },
      { key: 'verticalStraightLine', name: '垂直线', icon: '│' },
      { key: 'channelSegment', name: '平行通道（长度可控）', icon: '⫽' },
      { key: 'parallelSegment', name: '平行直线（长度可控）', icon: '∥' },
    ],
  },
  {
    id: 'fib',
    title: '斐波那契 / 江恩',
    tools: [
      { key: 'fibonacciLine', name: '斐波回撤', icon: 'Fib' },
      { key: 'fibonacciSegment', name: '斐波线段', icon: 'F╱' },
      { key: 'fibonacciExtension', name: '斐波扩展（三点）', icon: 'Fx' },
      { key: 'fibonacciCircle', name: '斐波圆环', icon: 'F◯' },
      { key: 'fibonacciSpiral', name: '斐波螺旋', icon: '🌀' },
      { key: 'fibonacciSpeedResistanceFan', name: '斐波速阻扇', icon: 'F⛛' },
      { key: 'gannBox', name: '江恩箱', icon: 'G▦' },
    ],
  },
  {
    id: 'patterns',
    title: '形态（艾略特/谐波）',
    tools: [
      { key: 'threeWaves', name: '三浪', icon: '3W' },
      { key: 'fiveWaves', name: '五浪', icon: '5W' },
      { key: 'eightWaves', name: '八浪', icon: '8W' },
      { key: 'anyWaves', name: '任意浪', icon: 'nW' },
      { key: 'abcd', name: 'ABCD 形态', icon: 'AB' },
      { key: 'xabcd', name: 'XABCD 形态', icon: 'XA' },
    ],
  },
  {
    id: 'shapes',
    title: '形状',
    tools: [
      { key: 'rect', name: '矩形', icon: '▭' },
      { key: 'parallelogram', name: '平行四边形', icon: '▱' },
      { key: 'circle', name: '圆形', icon: '◯' },
      { key: 'triangle', name: '三角形', icon: '△' },
      { key: 'arrow', name: '箭头', icon: '➚' },
    ],
  },
  {
    id: 'marks',
    title: '标记',
    tools: [
      { key: 'arrowUpMark', name: '上箭头（买点）', icon: '▲' },
      { key: 'arrowDownMark', name: '下箭头（卖点）', icon: '▼' },
      { key: 'priceLabel', name: '价格标签', icon: '¤' },
    ],
  },
  {
    id: 'position',
    title: '仓位与测量',
    tools: [
      { key: 'longPosition', name: '多头仓位（入场→止损→目标）', icon: 'L↑' },
      { key: 'shortPosition', name: '空头仓位（入场→止损→目标）', icon: 'S↓' },
      { key: 'measure', name: '测量（价格+日期，含50%线）', icon: '⤢' },
      { key: 'priceRange', name: '价格范围（Δ价/Δ%，含50%线）', icon: '↕' },
      { key: 'dateRange', name: '日期范围（根数/时长）', icon: '↔' },
      { key: 'vpvr', name: 'VPVR 成交量分布（框选纳入的K线）', icon: 'V▤' },
    ],
  },
]

/** 工具key → 中文名（标注管理面板显示用） */
export const TOOL_NAMES: Record<string, string> = {
  ...Object.fromEntries(TOOL_GROUPS.flatMap((g) => g.tools.map((t) => [t.key, t.name] as const))),
  textMark: '文字标注',
  planLine: '计划线',
}

/** 威科夫阶段标记 */
export const WYCKOFF_MARKS = [
  'PS', 'SC', 'AR', 'ST', 'Spring', 'Test', 'SOS', 'LPS', 'JAC',
  'PSY', 'BC', 'UT', 'UTAD', 'SOW', 'LPSY',
] as const
