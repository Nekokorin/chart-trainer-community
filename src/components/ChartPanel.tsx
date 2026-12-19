import { useCallback, useEffect, useRef, useState } from 'react'
import { init, dispose, Chart } from 'klinecharts'
import { Kline, guessPricePrecision } from '../lib/binance'
import { DEFAULT_VPVR, registerCustomOverlays, setVpvrSource, TOOL_NAMES } from '../lib/overlays'
import { loadDrawings, saveDrawings, SavedDrawing } from '../lib/drawingStore'
import { AiOverlaySpec } from '../lib/aiClient'
import { levelColor, NoteChartMarks, TIME_MARK_COLOR } from '../lib/noteChartMarks'
import { ActiveIndicator, INDICATORS } from '../lib/indicators'
import { cssVar } from '../lib/theme'
import DrawToolbar from './DrawToolbar'
import AnnotationPanel, { AnnMeta, AnnStyleEditor } from './AnnotationPanel'

registerCustomOverlays()

function withAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** 把可见性/颜色/线与填充透明度设置应用到图上的overlay */
function applyAnnMeta(chart: Chart, meta: AnnMeta) {
  // VPVR 专属：设置走 extendData，重算重绘
  if (meta.vpvr) {
    chart.overrideOverlay({ id: meta.id, visible: meta.visible, extendData: meta.vpvr } as never)
    return
  }
  const border = withAlpha(meta.borderColor, meta.lineOpacity)
  const fill = withAlpha(meta.fillColor, meta.fillOpacity)
  chart.overrideOverlay({
    id: meta.id,
    visible: meta.visible,
    styles: {
      point: { color: meta.borderColor, borderColor: withAlpha(meta.borderColor, 0.35) },
      line: { color: border, style: meta.lineStyle, size: meta.lineSize, dashedValue: [4, 4] },
      polygon: { color: fill, borderColor: border },
      rect: { color: fill, borderColor: border },
      circle: { color: fill, borderColor: border },
      arc: { color: border },
      text: { color: border },
    },
  } as never)
}

/** 图表配色跟随当前主题的CSS变量生成（主题切换时经 'ct-theme' 事件重建） */
function buildChartStyles() {
  const grid = cssVar('--chart-grid')
  const up = cssVar('--up')
  const down = cssVar('--down')
  const text1 = cssVar('--text-1')
  const text2 = cssVar('--text-2')
  const axis = cssVar('--bg-3')
  const accent = cssVar('--accent')
  return {
    grid: {
      horizontal: { color: grid },
      vertical: { color: grid },
    },
    candle: {
      bar: {
        upColor: up,
        downColor: down,
        upBorderColor: up,
        downBorderColor: down,
        upWickColor: up,
        downWickColor: down,
      },
      priceMark: {
        high: { color: text2 },
        low: { color: text2 },
        last: {
          upColor: up,
          downColor: down,
          noChangeColor: accent,
          text: { color: cssVar('--ws-on-solid') || '#ffffff' },
        },
      },
      tooltip: {
        text: { color: text1 },
      },
    },
    indicator: {
      tooltip: { text: { color: text2 } },
      bars: [{ upColor: withAlpha(up, 0.6), downColor: withAlpha(down, 0.6), noChangeColor: withAlpha(text2, 0.45) }],
    },
    xAxis: {
      axisLine: { color: axis },
      tickText: { color: text2 },
      tickLine: { color: axis },
    },
    yAxis: {
      axisLine: { color: axis },
      tickText: { color: text2 },
      tickLine: { color: axis },
    },
    separator: { color: axis },
    // 标注overlay全局配色（Pro扩展工具默认亮色主题，这里统一成主题强调色系）
    overlay: {
      point: {
        color: accent,
        borderColor: withAlpha(accent, 0.35),
        activeColor: accent,
        activeBorderColor: withAlpha(accent, 0.35),
      },
      line: { color: accent },
      rect: { color: withAlpha(accent, 0.12), borderColor: accent },
      polygon: { color: withAlpha(accent, 0.2), borderColor: accent },
      circle: { color: withAlpha(accent, 0.12), borderColor: accent },
      arc: { color: accent },
      text: { color: accent, backgroundColor: 'transparent', borderColor: 'transparent' },
    },
    crosshair: {
      horizontal: {
        line: { color: cssVar('--border-hi') },
        text: { color: text1, backgroundColor: cssVar('--chart-label') },
      },
      vertical: {
        line: { color: cssVar('--border-hi') },
        text: { color: text1, backgroundColor: cssVar('--chart-label') },
      },
    },
  }
}

// 悬浮数据条：盲测时去掉时间字段，防止从tooltip看出日期
const TOOLTIP_BASE = [
  { title: '开', value: '{open}' },
  { title: '高', value: '{high}' },
  { title: '低', value: '{low}' },
  { title: '收', value: '{close}' },
  { title: '量', value: '{volume}' },
]
const TOOLTIP_WITH_TIME = [{ title: '时间', value: '{time}' }, ...TOOLTIP_BASE]

export interface PriceLine {
  id: string
  price: number
  color: string
  dashed?: boolean
  draggable?: boolean
  /** 拖动结束后回调新价格（仅 draggable 生效） */
  onDrag?: (newPrice: number) => void
}

/** 复盘成交标记（统计页跳转过来时画在K线上的开/加/减/平点位） */
export interface ReviewMark {
  ts: number
  price: number
  text: string
  color: string
}

/** 笔记标记（📝画在K线上方，点击弹出笔记） */
export interface NoteMark {
  ts: number
  price: number
  count: number
  /** App侧用它找回这根K线上的笔记id列表 */
  key: string
  /** 来源色（对齐笔记页来源配色），缺省金色 */
  color?: string
  /** 同一根K线多来源时的纵向堆叠层号 */
  stack?: number
}

interface Props {
  klines: Kline[]
  symbol: string
  selecting: boolean
  hideTime: boolean
  priceLines: PriceLine[]
  indicators: ActiveIndicator[]
  reviewMarks: ReviewMark[]
  /** false=复盘中临时隐藏成交标记看纯K线（不清状态、不触发重新定位） */
  reviewMarksVisible?: boolean
  /** 复盘定位请求序号：变化才滚动到入场K线；导航就地切换交易时不变（图不位移） */
  reviewFocusSeq?: number
  noteMarks: NoteMark[]
  onNoteMarkClick?: (key: string) => void
  /** 笔记点位上图：AI从笔记提取的价位/区间/时间重点（null=不显示） */
  noteChartMarks: NoteChartMarks | null
  /** AI标注指令：seq变化时执行（replace=清旧画新，append=增量追加，clear=清除全部AI标注） */
  aiCommand: { seq: number; action: 'replace' | 'append' | 'clear'; specs?: AiOverlaySpec[] } | null
  /** 标注列表变化时上报（AI分析把用户标注作为上下文用） */
  onAnnotationsChange?: (list: { label: string; pts?: { ts: number; value?: number }[] }[]) => void
  onCandleClick: (barTimestamp: number) => void
}

interface TrackedLine {
  line: PriceLine
  overlayId: string
}

export default function ChartPanel({
  klines,
  symbol,
  selecting,
  hideTime,
  priceLines,
  indicators,
  reviewMarks,
  reviewMarksVisible = true,
  reviewFocusSeq = 0,
  noteMarks,
  onNoteMarkClick,
  noteChartMarks,
  aiCommand,
  onAnnotationsChange,
  onCandleClick,
}: Props) {
  const noteClickRef = useRef(onNoteMarkClick)
  noteClickRef.current = onNoteMarkClick
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<Chart | null>(null)
  // 十字线当前悬停的K线时间戳（点击选起点用）
  const hoverTsRef = useRef<number | null>(null)
  // 数据右侧空白区（未来）的十字线时间标签：库不画，自己按K线间隔外推（K线数据用下方已有的 klinesRef）
  const futureLabelRef = useRef<HTMLDivElement>(null)
  const hideTimeRef = useRef(hideTime)
  hideTimeRef.current = hideTime
  const prevRef = useRef<{ first: number | null; len: number }>({ first: null, len: 0 })
  const selectingRef = useRef(selecting)
  selectingRef.current = selecting
  const clickCbRef = useRef(onCandleClick)
  clickCbRef.current = onCandleClick
  // 当前图上的价位线（含对应overlay id），拖拽命中检测用
  const trackedRef = useRef<TrackedLine[]>([])
  const dragRef = useRef<{ entry: TrackedLine; lastPrice: number } | null>(null)
  // ---- 标注工具状态 ----
  const [activeTool, setActiveTool] = useState<string | null>(null)
  const activeToolRef = useRef(activeTool)
  activeToolRef.current = activeTool
  const [magnetOn, setMagnetOn] = useState(false)
  const magnetRef = useRef(magnetOn)
  magnetRef.current = magnetOn
  const [managerOpen, setManagerOpen] = useState(false)
  const [annotations, setAnnotations] = useState<AnnMeta[]>([])
  const annotationsRef = useRef(annotations)
  annotationsRef.current = annotations
  // 当前点中的标注（弹样式条）
  const [selectedAnn, setSelectedAnn] = useState<string | null>(null)
  const selectedAnnRef = useRef(selectedAnn)
  selectedAnnRef.current = selectedAnn
  const allVisible = annotations.length === 0 || annotations.every((a) => a.visible)

  const removeAnnotation = useCallback((id: string) => {
    const chart = chartRef.current
    if (!chart) return
    chart.removeOverlay(id)
    setAnnotations((list) => list.filter((a) => a.id !== id))
    setSelectedAnn((cur) => (cur === id ? null : cur))
  }, [])

  const patchAnnotation = useCallback((id: string, patch: Partial<AnnMeta>) => {
    setAnnotations((list) =>
      list.map((a) => {
        if (a.id !== id) return a
        const next = { ...a, ...patch }
        const chart = chartRef.current
        if (chart) applyAnnMeta(chart, next)
        return next
      }),
    )
  }, [])

  const startDraw = useCallback(
    (tool: string, extendData?: string) => {
      const chart = chartRef.current
      if (!chart) return
      setActiveTool(tool)
      const created = chart.createOverlay({
        name: tool,
        groupId: 'ann',
        extendData: tool === 'vpvr' ? { ...DEFAULT_VPVR } : extendData,
        mode: magnetRef.current ? 'weak_magnet' : 'normal',
        ...annOverlayEvents(),
        onDrawEnd: (e: { overlay: { id: string; points?: { timestamp?: number; dataIndex?: number; value?: number }[] } }) => {
          updateMetaPts(e.overlay)
          setActiveTool(null)
          return false
        },
      } as never)
      const id = Array.isArray(created) ? created[0] : created
      if (typeof id === 'string') {
        const sameTool = annotationsRef.current.filter((a) => a.tool === tool).length + 1
        const label = extendData ? String(extendData) : `${TOOL_NAMES[tool] ?? tool} ${sameTool}`
        setAnnotations((list) => [
          ...list,
          {
            id,
            tool,
            label,
            visible: true,
            borderColor: '#e8b339',
            fillColor: '#e8b339',
            lineOpacity: 1,
            fillOpacity: 0.25,
            lineStyle: 'solid',
            lineSize: 1,
            ...(tool === 'vpvr' ? { vpvr: { ...DEFAULT_VPVR } } : {}),
          },
        ])
      }
    },
    [removeAnnotation],
  )

  const toggleAnnotationsVisible = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    const next = !(annotationsRef.current.length === 0 || annotationsRef.current.every((a) => a.visible))
    setAnnotations((list) =>
      list.map((a) => {
        const m = { ...a, visible: next }
        applyAnnMeta(chart, m)
        return m
      }),
    )
  }, [])

  // ---- 撤销（Ctrl+Z）：标注状态历史快照，覆盖移动/新建/删除/改样式/AI标注 ----
  const historyRef = useRef<AnnMeta[][]>([])
  const suppressHistoryRef = useRef(false)
  useEffect(() => {
    if (suppressHistoryRef.current) {
      suppressHistoryRef.current = false
      return
    }
    historyRef.current.push(annotations.map((a) => ({ ...a, pts: a.pts?.map((p) => ({ ...p })) })))
    if (historyRef.current.length > 40) historyRef.current.shift()
  }, [annotations])

  const clearAnnotations = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    // 按组整体清除，连异常残留的都一起扫掉
    chart.removeOverlay({ groupId: 'ann' } as never)
    setAnnotations([])
    setSelectedAnn(null)
    setActiveTool(null)
  }, [])

  // ---- 技术指标同步：勾选/取消/改参数 → 增删改图上的指标 ----
  // chartReady：图表init在后面的effect里，首挂载时本effect先跑会拿到null；
  // 依赖chartReady让图表建好后再补一次，否则默认勾选的VOL开机不显示（2026-07-21修）
  const [chartReady, setChartReady] = useState(false)
  const indicatorPanesRef = useRef<Map<string, string>>(new Map())
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const paneMap = indicatorPanesRef.current
    for (const [name, paneId] of [...paneMap]) {
      if (!indicators.some((i) => i.name === name)) {
        chart.removeIndicator(paneId, name)
        paneMap.delete(name)
      }
    }
    for (const ind of indicators) {
      const def = INDICATORS.find((d) => d.name === ind.name)
      if (!def) continue
      const existing = paneMap.get(ind.name)
      if (!existing) {
        const paneId =
          def.pane === 'main'
            ? chart.createIndicator({ name: ind.name, calcParams: ind.params } as never, true, {
                id: 'candle_pane',
              })
            : chart.createIndicator({ name: ind.name, calcParams: ind.params } as never, false)
        if (paneId) paneMap.set(ind.name, paneId)
      } else {
        chart.overrideIndicator({ name: ind.name, calcParams: ind.params } as never, existing)
      }
    }
  }, [indicators, chartReady])

  // 标注变化上报给App（AI分析用作上下文；不含AI自己画的）
  const annChangeCbRef = useRef(onAnnotationsChange)
  annChangeCbRef.current = onAnnotationsChange
  useEffect(() => {
    annChangeCbRef.current?.(
      annotations
        .filter((a) => !a.label.startsWith('AI·'))
        .map((a) => ({ label: a.label, pts: a.pts })),
    )
  }, [annotations])

  // 换品种时清掉全部标注（时间戳对不上新品种）
  const prevSymbolRef = useRef(symbol)
  useEffect(() => {
    if (prevSymbolRef.current !== symbol) {
      prevSymbolRef.current = symbol
      clearAnnotations()
    }
  }, [symbol, clearAnnotations])

  // ---- 坐标归一化：解决"未来空白区的点只有索引没有时间戳、切周期会移位"----
  const klinesRef = useRef(klines)
  klinesRef.current = klines

  interface RawPt {
    timestamp?: number
    dataIndex?: number
    value?: number
  }

  const barMs = () => {
    const list = klinesRef.current
    return list.length >= 2 ? list[1].timestamp - list[0].timestamp : 0
  }

  /** 原始点 → 归一化点（未来点外推虚拟时间戳） */
  const normalizePts = useCallback((raw: RawPt[]): { ts: number; value?: number }[] => {
    const list = klinesRef.current
    const n = list.length
    const bm = barMs()
    const lastTs = n > 0 ? list[n - 1].timestamp : 0
    const firstTs = n > 0 ? list[0].timestamp : 0
    return raw.map((p) => {
      if (typeof p.timestamp === 'number') return { ts: p.timestamp, value: p.value }
      const di = p.dataIndex ?? 0
      const ts = di >= n ? lastTs + (di - (n - 1)) * bm : firstTs + di * bm
      return { ts, value: p.value }
    })
  }, [])

  /** 归一化点 → 传给createOverlay的点（未来虚拟时间戳换算成当前周期的索引） */
  const denormalizePts = useCallback((pts: { ts: number; value?: number }[]): RawPt[] => {
    const list = klinesRef.current
    const n = list.length
    const bm = barMs()
    const lastTs = n > 0 ? list[n - 1].timestamp : 0
    return pts.map((p) => {
      if (n === 0 || p.ts <= lastTs) return { timestamp: p.ts, value: p.value }
      const di = bm > 0 ? n - 1 + Math.round((p.ts - lastTs) / bm) : n - 1
      return { dataIndex: di, value: p.value }
    })
  }, [])

  /** 画完/拖完后刷新该标注的归一化坐标档案 */
  const updateMetaPts = useCallback(
    (ov: { id: string; points?: RawPt[] }) => {
      if (!ov.points || ov.points.length === 0) return
      const pts = normalizePts(ov.points)
      setAnnotations((l) => l.map((a) => (a.id === ov.id ? { ...a, pts } : a)))
    },
    [normalizePts],
  )

  // 标注overlay的通用事件（选中弹样式条/右键删除/拖完刷新坐标档案）
  const annOverlayEvents = useCallback(
    () => ({
      onSelected: (e: { overlay: { id: string } }) => {
        setSelectedAnn(e.overlay.id)
        return false
      },
      onDeselected: () => {
        setSelectedAnn(null)
        return false
      },
      onRightClick: (e: { overlay: { id: string } }) => {
        removeAnnotation(e.overlay.id)
        return true
      },
      onPressedMoveEnd: (e: { overlay: { id: string; points?: RawPt[] } }) => {
        updateMetaPts(e.overlay)
        return false
      },
    }),
    [removeAnnotation, updateMetaPts],
  )

  /**
   * 数据整体替换（切周期/换时段）后按时间戳+价格重建全部标注：
   * 库内部按数据索引定位，不重建会错位
   */
  const rebuildAnnotations = useCallback(() => {
    const chart = chartRef.current
    if (!chart || annotationsRef.current.length === 0) return
    const getById = (
      chart as unknown as {
        getOverlayById?: (id: string) => { points?: { timestamp?: number; value?: number }[]; extendData?: unknown } | null
      }
    ).getOverlayById
    // 先读出每个标注的坐标/扩展数据，再按组整体清除，最后重建（防漏删导致重影）
    const snapshot = annotationsRef.current.map((a) => {
      const ov = getById?.call(chart, a.id)
      return {
        meta: a,
        pts: a.pts ?? (ov?.points ? normalizePts(ov.points) : []),
        extendData: ov?.extendData,
      }
    })
    chart.removeOverlay({ groupId: 'ann' } as never)
    const next: AnnMeta[] = []
    for (const { meta: a, pts, extendData } of snapshot) {
      if (pts.length === 0) continue
      const created = chart.createOverlay({
        name: a.tool,
        groupId: 'ann',
        points: denormalizePts(pts),
        extendData,
        ...annOverlayEvents(),
      } as never)
      const id = Array.isArray(created) ? created[0] : created
      if (typeof id === 'string') {
        const meta = { ...a, id, pts }
        next.push(meta)
        applyAnnMeta(chart, meta)
      }
    }
    setAnnotations(next)
    setSelectedAnn(null)
  }, [annOverlayEvents, normalizePts, denormalizePts])

  // ---- AI标注：画到标注系统里（青色、AI·前缀，可管理可删） ----
  const prevAiSeqRef = useRef(0)
  useEffect(() => {
    if (!aiCommand || aiCommand.seq === prevAiSeqRef.current) return
    prevAiSeqRef.current = aiCommand.seq
    const chart = chartRef.current
    if (!chart) return
    // replace/clear 移除已有AI标注；append 保留（对话中增量加标记）
    let kept = annotationsRef.current
    if (aiCommand.action !== 'append') {
      const oldAi = kept.filter((a) => a.label.startsWith('AI·'))
      for (const a of oldAi) chart.removeOverlay(a.id)
      kept = kept.filter((a) => !a.label.startsWith('AI·'))
    }
    if (aiCommand.action === 'clear') {
      setAnnotations(kept)
      return
    }
    const metas: AnnMeta[] = []
    for (const spec of aiCommand.specs ?? []) {
      const created = chart.createOverlay({
        name: spec.tool,
        groupId: 'ann',
        points: spec.points,
        extendData: spec.extendData,
        ...annOverlayEvents(),
      } as never)
      const id = Array.isArray(created) ? created[0] : created
      if (typeof id === 'string') {
        const color = spec.color ?? '#4dd0e1'
        const meta: AnnMeta = {
          id,
          tool: spec.tool,
          label: spec.label,
          visible: true,
          borderColor: color,
          fillColor: color,
          lineOpacity: 0.9,
          fillOpacity: 0.15,
          lineStyle: 'solid',
          lineSize: 1,
          plan: spec.tool === 'planLine' ? (spec.extendData as AnnMeta['plan']) : undefined,
          pts: spec.points.map((p) => ({ ts: p.timestamp, value: p.value })),
        }
        metas.push(meta)
        applyAnnMeta(chart, meta)
      }
    }
    setAnnotations([...kept, ...metas])
  }, [aiCommand, annOverlayEvents])

  /** 把某个历史快照恢复到图上（新建overlay换新id） */
  const restoreSnapshot = useCallback(
    (snap: AnnMeta[]) => {
      const chart = chartRef.current
      if (!chart) return
      chart.removeOverlay({ groupId: 'ann' } as never)
      const metas: AnnMeta[] = []
      for (const a of snap) {
        if (!a.pts || a.pts.length === 0) continue
        const extendData =
          a.tool === 'textMark'
            ? a.label.startsWith('AI·')
              ? { text: a.label.slice(3), color: '#4dd0e1' }
              : a.label
            : a.tool === 'vpvr'
              ? a.vpvr
              : a.tool === 'planLine'
                ? a.plan
                : undefined
        const created = chart.createOverlay({
          name: a.tool,
          groupId: 'ann',
          points: denormalizePts(a.pts),
          extendData,
          ...annOverlayEvents(),
        } as never)
        const id = Array.isArray(created) ? created[0] : created
        if (typeof id === 'string') {
          const meta = { ...a, id }
          metas.push(meta)
          applyAnnMeta(chart, meta)
        }
      }
      suppressHistoryRef.current = true
      setAnnotations(metas)
      setSelectedAnn(null)
    },
    [denormalizePts, annOverlayEvents],
  )

  const undoHistory = useCallback(() => {
    const h = historyRef.current
    if (h.length < 2) return
    h.pop() // 弹掉当前状态
    restoreSnapshot(h[h.length - 1])
  }, [restoreSnapshot])
  const undoRef = useRef(undoHistory)
  undoRef.current = undoHistory

  // ---- 画图存档：按标的保存/恢复标注 ----
  const [dockMsg, setDockMsg] = useState<string | null>(null)
  const [savedCnt, setSavedCnt] = useState(0)
  useEffect(() => {
    setSavedCnt(loadDrawings(symbol).length)
  }, [symbol])

  const flashDockMsg = useCallback((msg: string) => {
    setDockMsg(msg)
    setTimeout(() => setDockMsg(null), 3500)
  }, [])

  const saveCurrentDrawings = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    const getById = (
      chart as unknown as {
        getOverlayById?: (id: string) => { points?: { timestamp?: number; value?: number }[]; extendData?: unknown } | null
      }
    ).getOverlayById
    const out: SavedDrawing[] = []
    for (const a of annotationsRef.current) {
      const ov = getById?.call(chart, a.id)
      const pts = a.pts ?? (ov?.points ? normalizePts(ov.points) : [])
      if (pts.length === 0) continue
      out.push({
        tool: a.tool,
        extendData: ov?.extendData,
        points: pts.map((p) => ({ timestamp: p.ts, value: p.value })),
        meta: {
          label: a.label,
          visible: a.visible,
          borderColor: a.borderColor,
          fillColor: a.fillColor,
          lineOpacity: a.lineOpacity,
          fillOpacity: a.fillOpacity,
          lineStyle: a.lineStyle,
          lineSize: a.lineSize,
          vpvr: a.vpvr,
          plan: a.plan,
        },
      })
    }
    saveDrawings(symbol, out)
    setSavedCnt(out.length)
    flashDockMsg(out.length > 0 ? `已保存 ${out.length} 个标注` : '图上没有标注，已清空该标的存档')
  }, [symbol, flashDockMsg, normalizePts])

  const restoreDrawings = useCallback(() => {
    const chart = chartRef.current
    if (!chart) return
    const saved = loadDrawings(symbol)
    if (saved.length === 0) return
    chart.removeOverlay({ groupId: 'ann' } as never)
    const metas: AnnMeta[] = []
    for (const d of saved) {
      const pts = d.points
        .filter((p) => typeof p.timestamp === 'number')
        .map((p) => ({ ts: p.timestamp as number, value: p.value }))
      const created = chart.createOverlay({
        name: d.tool,
        groupId: 'ann',
        points: denormalizePts(pts),
        extendData: d.extendData,
        ...annOverlayEvents(),
      } as never)
      const id = Array.isArray(created) ? created[0] : created
      if (typeof id === 'string') {
        const meta: AnnMeta = { id, tool: d.tool, ...d.meta, pts }
        metas.push(meta)
        applyAnnMeta(chart, meta)
      }
    }
    setAnnotations(metas)
    setSelectedAnn(null)
    flashDockMsg(`已恢复 ${metas.length} 个标注`)
  }, [symbol, flashDockMsg, annOverlayEvents, denormalizePts])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = init(el)
    if (!chart) return
    chartRef.current = chart
    setChartReady(true)
    chart.setStyles(buildChartStyles())

    // 主题切换：CSS变量已更新，重建图表配色
    const onThemeChange = () => {
      chartRef.current?.setStyles(buildChartStyles())
    }
    window.addEventListener('ct-theme', onThemeChange)

    chart.subscribeAction('onCrosshairChange' as never, (data: unknown) => {
      const d = data as
        | { kLineData?: { timestamp?: number }; realDataIndex?: number; x?: number }
        | undefined
      hoverTsRef.current = d?.kLineData?.timestamp ?? null
      // 十字线在数据右侧空白区（未来）：库因 dataIndex≠realDataIndex 不画X轴时间标签，
      // 这里按最近K线间隔外推时间，自绘一个同款标签
      const label = futureLabelRef.current
      if (!label) return
      const ks = klinesRef.current
      const last = ks.length - 1
      if (!hideTimeRef.current && last >= 1 && d?.x != null && d.realDataIndex != null && d.realDataIndex > last) {
        const diffs: number[] = []
        for (let i = Math.max(1, last - 19); i <= last; i++) diffs.push(ks[i].timestamp - ks[i - 1].timestamp)
        diffs.sort((a, b) => a - b)
        const interval = diffs[Math.floor(diffs.length / 2)]
        const t = new Date(ks[last].timestamp + (d.realDataIndex - last) * interval)
        const p = (n: number) => String(n).padStart(2, '0')
        label.textContent = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`
        label.style.left = `${d.x}px`
        label.style.display = 'block'
      } else {
        label.style.display = 'none'
      }
    })

    const onClick = () => {
      if (selectingRef.current && hoverTsRef.current != null) {
        clickCbRef.current(hoverTsRef.current)
      }
    }
    el.addEventListener('click', onClick)

    // ---- 价位线拖拽（自实现：库的原生拖拽命中率太差）----
    const relY = (ev: MouseEvent) => ev.clientY - el.getBoundingClientRect().top
    const relX = (ev: MouseEvent) => ev.clientX - el.getBoundingClientRect().left
    const yOfPrice = (price: number): number | null => {
      const c = chart.convertToPixel([{ value: price }], { paneId: 'candle_pane' }) as
        | { y?: number }
        | { y?: number }[]
      const pt = Array.isArray(c) ? c[0] : c
      return pt && typeof pt.y === 'number' ? pt.y : null
    }
    const priceOfY = (y: number): number | null => {
      const c = chart.convertFromPixel([{ x: 10, y }], { paneId: 'candle_pane' }) as
        | { value?: number }
        | { value?: number }[]
      const pt = Array.isArray(c) ? c[0] : c
      return pt && typeof pt.value === 'number' ? pt.value : null
    }
    // 线身判定±10px；左侧价格数字标签区（前120px）放宽到±14px，点数字也能拖
    const hitLine = (y: number, x: number): TrackedLine | undefined => {
      const tolerance = x <= 120 ? 14 : 10
      return trackedRef.current.find((t) => {
        if (!t.line.draggable) return false
        const ly = yOfPrice(t.line.price)
        return ly != null && Math.abs(ly - y) <= tolerance
      })
    }

    const onMouseDown = (ev: MouseEvent) => {
      // 正在画标注时不启动价位线拖拽，避免抢事件
      if (selectingRef.current || activeToolRef.current != null || ev.button !== 0) return
      const hit = hitLine(relY(ev), relX(ev))
      if (hit) {
        ev.preventDefault()
        ev.stopPropagation()
        dragRef.current = { entry: hit, lastPrice: hit.line.price }
        el.classList.add('line-hover')
        chart.setScrollEnabled(false)
        chart.setZoomEnabled(false)
      }
    }
    const onMouseMove = (ev: MouseEvent) => {
      const y = relY(ev)
      const d = dragRef.current
      if (d) {
        const p = priceOfY(y)
        if (p != null && p > 0) {
          d.lastPrice = p
          chart.overrideOverlay({ id: d.entry.overlayId, points: [{ value: p }] } as never)
        }
      } else {
        // 库会在内部画布上设自己的光标，改容器style无效，只能用带!important的类覆盖
        el.classList.toggle('line-hover', !!hitLine(y, relX(ev)))
      }
    }
    const onMouseUp = () => {
      const d = dragRef.current
      if (!d) return
      dragRef.current = null
      chart.setScrollEnabled(true)
      chart.setZoomEnabled(true)
      if (d.lastPrice !== d.entry.line.price) d.entry.line.onDrag?.(d.lastPrice)
    }
    el.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)

    // 选中某个标注后按 Delete/Backspace 单删
    const onKeyDel = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        undoRef.current()
        return
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnRef.current) {
        const id = selectedAnnRef.current
        chart.removeOverlay(id)
        setAnnotations((list) => list.filter((a) => a.id !== id))
        setSelectedAnn(null)
      }
    }
    window.addEventListener('keydown', onKeyDel)

    // 容器尺寸任何变化（含布局挤压）都重算画布，防止K线/副图溢出错位
    const ro = new ResizeObserver(() => chart.resize())
    ro.observe(el)
    return () => {
      ro.disconnect()
      window.removeEventListener('ct-theme', onThemeChange)
      el.removeEventListener('click', onClick)
      el.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('keydown', onKeyDel)
      dispose(el)
      chartRef.current = null
      indicatorPanesRef.current.clear() // 旧pane随图表销毁，防止重建后override到不存在的pane
      setChartReady(false)
    }
  }, [])

  // 持仓价位线（入场/止损/止盈/保本）：数据或价位变化时整组重建，量少不影响性能
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    for (const t of trackedRef.current) chart.removeOverlay(t.overlayId)
    trackedRef.current = []
    for (const line of priceLines) {
      const created = chart.createOverlay({
        name: 'priceLine',
        groupId: 'trade',
        points: [{ value: line.price }],
        lock: true,
        styles: {
          line: { color: line.color, style: line.dashed ? 'dashed' : 'solid' },
        },
      } as never)
      const ids = Array.isArray(created) ? created : [created]
      for (const id of ids) {
        if (typeof id === 'string') trackedRef.current.push({ line, overlayId: id })
      }
    }
  }, [priceLines, klines])

  // 笔记点位上图：价位线/区间带/时间标记，悬浮窗开关控制，整组重建
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.removeOverlay({ groupId: 'noteChart' } as never)
    if (!noteChartMarks || klines.length === 0) return
    // 时间→点位规格：图内时间钉到最近K线；未来时间按K线间隔外推dataIndex画进右侧空白区
    const last = klines.length - 1
    const diffs: number[] = []
    for (let i = Math.max(1, klines.length - 20); i < klines.length; i++) {
      diffs.push(klines[i].timestamp - klines[i - 1].timestamp)
    }
    diffs.sort((a, b) => a - b)
    const interval = diffs[Math.floor(diffs.length / 2)] || 86_400_000
    const tsPoint = (ts: number): { timestamp: number } | { dataIndex: number } | null => {
      if (ts < klines[0].timestamp - interval) return null // 早于图内数据：不画
      if (ts <= klines[last].timestamp) {
        let best = 0
        let diff = Infinity
        for (let i = 0; i < klines.length; i++) {
          const d = Math.abs(klines[i].timestamp - ts)
          if (d < diff) {
            diff = d
            best = i
          }
        }
        return { timestamp: klines[best].timestamp }
      }
      const ahead = Math.round((ts - klines[last].timestamp) / interval)
      if (ahead > 500) return null // 太远的未来：不画
      return { dataIndex: last + ahead }
    }
    // 全部价位合成单个 noteLevels overlay：标签才能全局防重叠排布（独立overlay互不知情必撞车）
    // 按重要度分层透明度：1级醒目、2级中等、3级淡显
    const nlPts: { value: number }[] = []
    const nlItems: { label: string; color: string; alpha: number; band: boolean }[] = []
    for (const lv of noteChartMarks.levels) {
      const color = levelColor(lv.kind)
      const imp = lv.importance ?? 2
      const alpha = imp === 1 ? 0.95 : imp === 2 ? 0.6 : 0.32
      if (lv.price != null) {
        nlPts.push({ value: lv.price })
        nlItems.push({ label: `📝${lv.label}`, color, alpha, band: false })
      } else if (lv.low != null && lv.high != null) {
        nlPts.push({ value: lv.high }, { value: lv.low })
        nlItems.push({ label: `📝${lv.label}`, color, alpha, band: true })
      }
    }
    if (nlItems.length > 0) {
      chart.createOverlay({
        name: 'noteLevels',
        groupId: 'noteChart',
        points: nlPts,
        lock: true,
        extendData: { items: nlItems },
      } as never)
    }
    // 全部时间标记合成单个 timeMarks overlay：顶部标签才能全局防重叠分行（同 noteLevels）
    const tmPts: ({ timestamp: number } | { dataIndex: number })[] = []
    const tmItems: { text: string; color: string }[] = []
    for (const tm of noteChartMarks.times) {
      const p0 = tsPoint(tm.ts)
      if (!p0) continue
      const p1 = tm.endTs != null ? tsPoint(tm.endTs) : null
      // 单日期也占两个点（重合），overlay按每项2点解包
      tmPts.push(p0, p1 ?? p0)
      tmItems.push({ text: `📝${tm.label}`, color: TIME_MARK_COLOR })
    }
    if (tmItems.length > 0) {
      chart.createOverlay({
        name: 'timeMarks',
        groupId: 'noteChart',
        points: tmPts,
        lock: true,
        extendData: { items: tmItems },
      } as never)
    }
  }, [noteChartMarks, klines])

  // 复盘成交标记：统计页跳转过来时画开/加/减/平点位，并按focus请求滚动到入场位置
  const scrolledSeqRef = useRef(0)
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.removeOverlay({ groupId: 'review' } as never)
    if (reviewMarks.length > 0 && reviewMarksVisible) {
      // 单overlay承载全部成交点：标签才能全局防重叠布局（execChain）
      chart.createOverlay({
        name: 'execChain',
        groupId: 'review',
        lock: true,
        points: reviewMarks.map((m) => ({ timestamp: m.ts, value: m.price })),
        extendData: { items: reviewMarks.map((m) => ({ text: m.text, color: m.color })) },
      } as never)
    }
    // 滚动定位只消费focus序号变化（跳转/跨范围导航），且等目标时间进了数据范围（重拉完成）再滚
    if (reviewMarks.length > 0 && reviewFocusSeq !== scrolledSeqRef.current) {
      const t = reviewMarks[0].ts
      const covered = klines.length > 0 && t >= klines[0].timestamp && t <= klines[klines.length - 1].timestamp
      if (covered) {
        const scrollTo = (chart as unknown as { scrollToTimestamp?: (ts: number, d?: number) => void })
          .scrollToTimestamp
        scrollTo?.call(chart, t, 200)
        scrolledSeqRef.current = reviewFocusSeq
      }
    }
  }, [reviewMarks, reviewMarksVisible, reviewFocusSeq, klines])

  // 笔记标记：📝画在对应K线上方，点击回调App弹出笔记内容
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.removeOverlay({ groupId: 'notemark' } as never)
    for (const m of noteMarks) {
      chart.createOverlay({
        name: 'noteMark',
        groupId: 'notemark',
        lock: true,
        points: [{ timestamp: m.ts, value: m.price }],
        extendData: { count: m.count, color: m.color, stack: m.stack },
        onClick: () => {
          noteClickRef.current?.(m.key)
          return true
        },
      } as never)
    }
  }, [noteMarks, klines])

  // 盲测隐藏一切时间信息：X轴刻度、十字线时间标签、tooltip时间字段
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.setStyles({
      xAxis: { tickText: { show: !hideTime } },
      crosshair: { vertical: { text: { show: !hideTime } } },
      candle: { tooltip: { custom: hideTime ? TOOLTIP_BASE : TOOLTIP_WITH_TIME } },
    } as never)
    if (hideTime && futureLabelRef.current) futureLabelRef.current.style.display = 'none'
  }, [hideTime])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    // VPVR 工具的统计数据源始终跟随当前可见K线
    setVpvrSource(klines)
    const prev = prevRef.current
    const first = klines.length > 0 ? klines[0].timestamp : null
    const isAppendOne = prev.len > 0 && klines.length === prev.len + 1 && first === prev.first

    if (isAppendOne) {
      // 回放逐根推进：增量追加，不整图重绘
      chart.updateData(klines[klines.length - 1])
    } else {
      // 数据整体替换（换品种/换时段）：先清空，防止纵轴残留上一个品种的价格区间
      chart.clearData()
      // 拖过纵轴后轴会锁定手动区间，clearData/applyNewData都不会解锁，
      // 换标的后K线会画到屏幕外；重设yAxis.type是库解锁自动适配的唯一公开入口
      chart.setStyles({ yAxis: { type: 'normal' } } as never)
      if (klines.length > 0) {
        chart.setPriceVolumePrecision(guessPricePrecision(klines[klines.length - 1].close), 0)
      }
      chart.applyNewData(klines)
      // 切周期后标注按时间戳重新定位，否则挂在旧数据索引上会移位
      if (klines.length > 0) rebuildAnnotations()
    }
    prevRef.current = { first, len: klines.length }
  }, [klines, rebuildAnnotations])

  return (
    <div className="chart-wrap">
      {!selecting && (
        <DrawToolbar
          activeTool={activeTool}
          magnetOn={magnetOn}
          annotationsVisible={allVisible}
          managerOpen={managerOpen}
          onStartDraw={startDraw}
          onToggleMagnet={() => setMagnetOn((v) => !v)}
          onToggleVisible={toggleAnnotationsVisible}
          onToggleManager={() => setManagerOpen((v) => !v)}
          onUndo={undoHistory}
          onClear={clearAnnotations}
        />
      )}
      <div className="chart-panel-stack">
        <div
          className={selecting ? 'chart-panel selecting' : 'chart-panel'}
          ref={containerRef}
        />
        <div className="future-time-label" ref={futureLabelRef} />
        {(() => {
          const sel = annotations.find((a) => a.id === selectedAnn)
          return sel ? (
            <AnnStyleEditor
              ann={sel}
              onChange={patchAnnotation}
              onDelete={removeAnnotation}
              onClose={() => setSelectedAnn(null)}
            />
          ) : null
        })()}
      </div>
      {managerOpen && !selecting && (
        <AnnotationPanel
          annotations={annotations}
          selectedId={selectedAnn}
          savedCount={savedCnt}
          showStore={!hideTime}
          storeMsg={dockMsg}
          onSave={saveCurrentDrawings}
          onRestore={restoreDrawings}
          onSelect={(id) => setSelectedAnn((cur) => (cur === id ? null : id))}
          onToggleVisible={(id) => {
            const a = annotations.find((x) => x.id === id)
            if (a) patchAnnotation(id, { visible: !a.visible })
          }}
          onDelete={removeAnnotation}
        />
      )}
    </div>
  )
}
