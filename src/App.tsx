import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import TrainingCenter from './training/TrainingCenter'
import Overview from './components/Overview'
import Plans from './components/Plans'
import { createPlan, putLocal, readLocal, type Plan } from './lib/workspace'
import TopBar from './components/TopBar'
import WorkspaceNav, { WorkspaceIcon, WorkspaceSection } from './components/WorkspaceNav'
import { linkedDraft, type Link } from './integrated/reviewNote'
import ReviewHub from './integrated/ReviewHub'
import type { DrillIntent } from './training/drills'
import { ToolsHome, TrainingHome, WorkspaceSettings, WorkspaceTool } from './components/WorkspaceHome'
import ChartPanel, { NoteMark, PriceLine, ReviewMark } from './components/ChartPanel'
import {
  condenseNoteLevels,
  extractNoteChartMarks,
  NoteChartMarks,
  NoteLevelMark,
  NoteTimeMark,
  noteSymbolMatches,
} from './lib/noteChartMarks'
import NotePopover from './components/NotePopover'
import { TradeNote, emptyNote, loadNotes, splitSymbols } from './lib/notes'
import ReplayControls from './components/ReplayControls'
import TradePanel from './components/TradePanel'
import OrderPopup from './components/OrderPopup'
import StatsView from './components/StatsView'
import PositionView from './components/PositionView'
import RiskRewardCalculator from './components/RiskRewardCalculator'
import OptionsLab from './components/OptionsLab'
import NotesView from './components/NotesView'
import RealReviewView from './components/RealReviewView'
import LearnView from './components/LearnView'
import AiPanel from './components/AiPanel'
import QuantView from './components/QuantView'
import { quantRunner } from './lib/quant/runner'
import MarketNotes from './components/MarketNotes'
import {chartSymbolOf} from './lib/workspace'
import AiSettings from './components/AiSettings'
import { JournalEntry, appendJournal, archiveJournal, loadJournal, newEntryId } from './lib/journal'
import { ActiveIndicator, INDICATORS } from './lib/indicators'
import { AiConfig, loadAiConfig } from './lib/aiConfig'
import { AiOverlaySpec, UserAnnLite } from './lib/aiClient'
import { isStockSymbol } from './lib/stocks'
import { isCnSymbol } from './lib/cnstocks'
import { Kline, guessPricePrecision } from './lib/binance'
import { clearCache, getKlines, getKlinesForReplay, primeCache } from './lib/dataCache'
import { BlindMarketSel, pickBlindAny, pickBlindSegment } from './lib/blind'
import { DEFAULT_TIMEFRAME, TF_MS, TIMEFRAMES, TimeframeKey } from './lib/timeframes'
import {
  Account,
  Direction,
  FEE_RATE,
  newAccount,
  loadPersistedAccount,
  persistAccount,
  processBar,
  openPosition,
  closeAtMarket,
  cancelPending,
  addToPosition,
  reducePosition,
  moveStop,
  moveTp,
  grossUnrealized,
  Execution,
} from './lib/trading'

export type AppMode = 'browse' | 'selecting' | 'replay'

export const NOTE_SOURCE_OPTIONS = ['我', '研报', '观察']

const StructureLibrary = lazy(() => import('./structures/StructureLibrary'))
type WorkspacePage = WorkspaceSection | WorkspaceTool | 'stats' | 'learn'
type ResearchDock = 'views' | 'ai' | 'plan' | 'simulation'
type ReviewPage = 'review' | 'stats' | 'notes'

const workspaceTitles: Record<WorkspacePage, string> = {
  structures: '结构分析',
  overview: '今日概览', plans: '交易计划', market: '看盘', notes: '研究笔记', review: '复盘', training: '训练', tools: '工具', settings: '设置',
  stats: '训练统计', learn: '学习系统', quant: '量化回测', options: '期权实验室',
  riskReward: '盈亏比计算', position: '仓位管理',
}
const NOTE_SOURCE_COLORS: Record<string, string> = {
  我: 'rgba(232, 179, 57, 0.92)',
  研报: 'rgba(87, 164, 219, 0.92)',
  观察: 'rgba(219, 149, 87, 0.92)',
}

function fmtDate(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 一笔交易的成交链 → 复盘标记。
 *  配色=券商惯例买绿卖红，按交易方向映射实际买卖：
 *  做多：开仓/加仓=买入绿、减仓/平仓=卖出红；做空：开仓/加仓=卖出红、减仓/平仓=买回绿。
 *  深色=全量动作（开/平），浅色=部分动作（加/减）；盈亏看标签里的±U */
function buildReviewMarks(e: JournalEntry): ReviewMark[] {
  const dirText = e.direction === 'long' ? '多' : '空'
  const execs: Execution[] =
    e.executions && e.executions.length > 0
      ? e.executions
      : [
          { kind: '开仓', price: e.entry, qty: e.qty, ts: e.entryTs },
          {
            kind: e.exitReason === '手动' ? '平仓' : e.exitReason,
            price: e.exit,
            qty: e.qty,
            ts: e.exitTs,
            pnl: e.pnl,
          },
        ]
  const long = e.direction === 'long'
  const colorOf = (k: string) => {
    switch (k) {
      case '开仓':
        return long ? '#0f9d76' : '#ef5350'
      case '加仓':
        return long ? '#66bb6a' : '#f4845f'
      case '减仓':
        return long ? '#f4845f' : '#66bb6a'
      default:
        return long ? '#ef5350' : '#0f9d76' // 平仓/止损/止盈=离场
    }
  }
  return execs.map((x) => ({
    ts: x.ts,
    price: x.price,
    text: `${x.kind}${x.kind === '开仓' ? dirText : ''} ${x.qty.toPrecision(4)} @ ${x.price.toFixed(
      guessPricePrecision(x.price),
    )}${x.pnl != null ? ` ${x.pnl >= 0 ? '+' : ''}${x.pnl.toFixed(2)}U` : ''}`,
    color: colorOf(x.kind),
  }))
}

export default function App() {
  const [symbol, setSymbol] = useState('BTCUSDT')
  const [timeframe, setTimeframe] = useState<TimeframeKey>(DEFAULT_TIMEFRAME)
  const [fullKlines, setFullKlines] = useState<Kline[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // ---- 回放状态 ----
  // cursor：已揭示到的时刻（毫秒时间戳）。仅收盘时间 <= cursor 的K线可见，天然实现右侧遮挡。
  const [mode, setMode] = useState<AppMode>('browse')
  const [cursor, setCursor] = useState<number | null>(null)
  const [replayStart, setReplayStart] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1) // 根/秒

  // ---- 盲测状态 ----
  const [blind, setBlind] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [answer, setAnswer] = useState<string | null>(null)
  const hidden = blind && !revealed // 是否隐藏品种与时间

  // ---- 方向盲猜（纯盘感快练） ----
  const GUESS_CONTEXT = 60 // 展示的背景K线数
  const GUESS_FORWARD = 10 // 猜接下来多少根的方向
  const [guess, setGuess] = useState<{
    active: boolean
    phase: 'guessing' | 'revealed'
    right: number
    total: number
    lastCorrect: boolean | null
  }>({ active: false, phase: 'guessing', right: 0, total: 0, lastCorrect: null })
  const guessRef = useRef(guess)
  guessRef.current = guess

  // ---- 模拟账户（余额持久化，只有手动重置才归零） ----
  const [account, setAccount] = useState<Account>(() => loadPersistedAccount())
  const [orderOpen, setOrderOpen] = useState(false)
  // 拖动止损/止盈线后的待确认修改
  const [dragConfirm, setDragConfirm] = useState<{ kind: 'stop' | 'tp'; from: number | null; to: number } | null>(null)
  // 持久化交易记录 + 统计页
  const [journal, setJournal] = useState<JournalEntry[]>(() => loadJournal())
  const [page, setPage] = useState<WorkspacePage>('overview')
  const [inRoom, setInRoom] = useState(false)
  const [resumeTraining,resume] = useState(false)
  const [drill,requestDrill]=useState<DrillIntent>()
  const [hub,openHub]=useState<Link&{plan?:string}>()
  const [storeError,showFailure]=useState(false)
  useEffect(()=>{
    const fail=()=>showFailure(true)
    window.addEventListener('ct-config-write-failed',fail)
    return ()=>window.removeEventListener('ct-config-write-failed',fail)
  },[])
  const [compactNav, setCompactNav] = useState(()=>readLocal('compactNav',false))
  const [planInit,setPlanInit] = useState<Plan>()
  const showPlan = (plan?:Plan) => {
    setPlanInit(plan)
    if(plan&&!plan.changes.length) putLocal('planDrafts',{...readLocal<Record<string,Plan>>('planDrafts',{}),[plan.id]:plan})
    setPage('plans')
  }
  // 量化模拟盘：上次退出时在跑则自动续跑（纸面账本，无真实资金）
  useEffect(() => {
    void quantRunner.resumeIfWasRunning()
  }, [])
  // 笔记与图/交易联动：全部笔记缓存、笔记页打开参数（预填草稿/定位某条）、图上📝点击弹层
  const [allNotes, setAllNotes] = useState<TradeNote[]>([])
  const [notesInit, setNotesInit] = useState<{ draft?: TradeNote; selectId?: string } | null>(null)
  const [notePopup, setNotePopup] = useState<{ key: string; idx: number } | null>(null)
  const notePopupRef = useRef(notePopup)
  notePopupRef.current = notePopup

  // 笔记点位上图：按「当日×来源」整组提取（弹窗key），一天多条笔记合并；
  // 价格与时间共用一次AI解析结果，但通过两个独立开关控制显示。换标注或关窗即清除
  const [noteChartShow, setNoteChartShow] = useState<{ key: string; marks: NoteChartMarks } | null>(null)
  const [noteChartLayers, setNoteChartLayers] = useState({ price: false, time: false })
  const [noteChartLoading, setNoteChartLoading] = useState<'price' | 'time' | 'refresh' | null>(null)
  const [noteChartErr, setNoteChartErr] = useState<string | null>(null)
  // 全部/仅核心：默认只画 importance 1-2 的点位，防长笔记满屏都是线
  const [noteChartAll, setNoteChartAll] = useState(false)
  const notePopupKey = notePopup?.key ?? null
  useEffect(() => {
    setNoteChartShow((cur) => (cur && cur.key === notePopupKey ? cur : null))
    setNoteChartLayers({ price: false, time: false })
    setNoteChartLoading(null)
    setNoteChartErr(null)
    setNoteChartAll(false)
  }, [notePopupKey])
  const toggleNoteChart = useCallback(
    async (action: 'price' | 'time' | 'refresh', dayNotes: TradeNote[]) => {
      const key = notePopupRef.current?.key
      if (!key || dayNotes.length === 0) return
      const force = action === 'refresh'
      if (!force && noteChartShow?.key === key) {
        setNoteChartLayers((cur) => ({ ...cur, [action]: !cur[action] }))
        setNoteChartErr(null)
        return
      }
      setNoteChartErr(null)
      setNoteChartLoading(action)
      try {
        const results = await Promise.allSettled(dayNotes.map((n) => extractNoteChartMarks(n, force)))
        const ok = results
          .filter((r): r is PromiseFulfilledResult<NoteChartMarks> => r.status === 'fulfilled')
          .map((r) => r.value)
        if (ok.length === 0) {
          const firstErr = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
          throw firstErr?.reason instanceof Error ? firstErr.reason : new Error(String(firstErr?.reason ?? '解析失败'))
        }
        // 合并当日全部笔记，跨笔记完全相同的点位/时间去重（笔记互相引用的常见情况）
        const levels: NoteLevelMark[] = []
        const seenL = new Set<string>()
        for (const m of ok) {
          for (const l of m.levels) {
            const k = `${l.price ?? ''}|${l.low ?? ''}|${l.high ?? ''}|${l.label}`
            if (seenL.has(k)) continue
            seenL.add(k)
            levels.push(l)
          }
        }
        const times: NoteTimeMark[] = []
        const seenT = new Set<string>()
        for (const m of ok) {
          for (const t of m.times) {
            const k = `${t.ts}|${t.endTs ?? ''}|${t.label}`
            if (seenT.has(k)) continue
            seenT.add(k)
            times.push(t)
          }
        }
        // 解析期间若用户已切换/关闭笔记弹窗，不把旧结果画到新弹窗上
        if (notePopupRef.current?.key !== key) return
        setNoteChartShow({ key, marks: { levels, times } })
        if (!force) setNoteChartLayers({ price: action === 'price', time: action === 'time' })
        const failed = results.length - ok.length
        if (failed > 0) setNoteChartErr(`${failed} 条笔记解析失败，已显示其余 ${ok.length} 条的点位`)
      } catch (e) {
        if (notePopupRef.current?.key === key) setNoteChartErr(e instanceof Error ? e.message : String(e))
      } finally {
        setNoteChartLoading(null)
      }
    },
    [noteChartShow],
  )

  // ---- 复盘跳转：K线上标注某笔交易的开/加/减/平 ----
  const [reviewMarks, setReviewMarks] = useState<ReviewMark[]>([])
  // 复盘锚点时间：数据加载以它为中心拉历史（否则老交易不在最近1000根内）
  const reviewAnchorRef = useRef<number | null>(null)
  const [reloadTick, setReloadTick] = useState(0)
  // 复盘导航：同一存储（模拟/实盘）按入场时间排好的交易列表 + 当前位置，支持上一笔/下一笔
  const [reviewCtx, setReviewCtx] = useState<{ list: JournalEntry[]; idx: number } | null>(null)
  const [reviewFrom, setReviewFrom] = useState<ReviewPage | null>(null)
  const [reviewInitialId, setReviewInitialId] = useState<string>()
  const [reviewMarksVisible, setReviewMarksVisible] = useState(true) // 纯K线开关
  // 复盘定位请求序号：+1才滚动定位到入场K线；导航切换到视野内的交易时不+1（图不位移）
  const [reviewFocusSeq, setReviewFocusSeq] = useState(0)

  const clearReview = useCallback(() => {
    setReviewMarks([])
    setReviewCtx(null)
    setReviewFrom(null)
    reviewAnchorRef.current = null
  }, [])

  // ---- AI 分析 ----
  const [aiConfig, setAiConfig] = useState<AiConfig>(() => loadAiConfig())
  const [aiVisited, setAiVisited] = useState(false)
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false)
  const [dock, setDock] = useState<ResearchDock>('plan')
  const [dockVisible, setDockVisible] = useState(true)
  const selectDock = useCallback((next: ResearchDock) => {
    if (next === 'ai') setAiVisited(true)
    setDock(next)
    setDockVisible(true)
  }, [])

  // 图上笔记标记显隐开关（图层菜单）
  const [notesOn, setNotesOn] = useState(() => localStorage.getItem('chart-trainer-chart-notes-v1') !== '0')
  // 图上笔记的来源筛选（我/研报/观察 多选，记忆到localStorage）
  const [noteSources, setNoteSources] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('chart-trainer-chart-note-sources-v1')
      if (raw) {
        const arr = JSON.parse(raw) as unknown
        if (Array.isArray(arr)) return arr.filter((s): s is string => NOTE_SOURCE_OPTIONS.includes(s as string))
      }
    } catch {
      /* 解析失败回默认 */
    }
    return [...NOTE_SOURCE_OPTIONS]
  })
  const toggleNoteSource = useCallback((s: string) => {
    setNoteSources((prev) => {
      const next = prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]
      localStorage.setItem('chart-trainer-chart-note-sources-v1', JSON.stringify(next))
      return next
    })
  }, [])
  const toggleNotesOn = useCallback(() => {
    setNotesOn((v) => {
      localStorage.setItem('chart-trainer-chart-notes-v1', v ? '0' : '1')
      return !v
    })
  }, [])

  const [aiCommand, setAiCommand] = useState<{
    seq: number
    action: 'replace' | 'append' | 'clear'
    specs?: AiOverlaySpec[]
  } | null>(null)

  // replace=重新分析(先清旧AI标注) append=对话中增量追加
  const applyAiAnnotations = useCallback((specs: AiOverlaySpec[], mode: 'replace' | 'append') => {
    setAiCommand((c) => ({ seq: (c?.seq ?? 0) + 1, action: mode, specs }))
  }, [])

  const clearAiAnnotations = useCallback(() => {
    setAiCommand((c) => ({ seq: (c?.seq ?? 0) + 1, action: 'clear' }))
  }, [])

  // 用户当前标注（AI分析的上下文）
  const [userAnns, setUserAnns] = useState<UserAnnLite[]>([])

  // ---- 技术指标（默认只开成交量，无均线） ----
  const [indicators, setIndicators] = useState<ActiveIndicator[]>([{ name: 'VOL', params: [] }])

  const toggleIndicator = useCallback((name: string) => {
    setIndicators((list) =>
      list.some((i) => i.name === name)
        ? list.filter((i) => i.name !== name)
        : [...list, { name, params: INDICATORS.find((d) => d.name === name)?.defaultParams ?? [] }],
    )
  }, [])

  const setIndicatorParams = useCallback((name: string, params: number[]) => {
    setIndicators((list) => list.map((i) => (i.name === name ? { ...i, params } : i)))
  }, [])
  // 已经跑过成交判断的时刻（防止切周期/重开时重复结算同一段行情）
  const lastProcessedRef = useRef<number | null>(null)

  const modeRef = useRef(mode)
  modeRef.current = mode
  const cursorRef = useRef(cursor)
  cursorRef.current = cursor
  const orderOpenRef = useRef(orderOpen)
  orderOpenRef.current = orderOpen
  const accountRef = useRef(account)
  accountRef.current = account
  const dragConfirmRef = useRef(dragConfirm)
  dragConfirmRef.current = dragConfirm

  // 数据加载：品种/周期变化时触发。回放中保证数据覆盖游标（不够就以游标为中心拉前后各1000根）。
  useEffect(() => {
    let alive = true
    const load = async () => {
      setLoading(true)
      setError(null)
      try {
        const data =
          modeRef.current === 'replay' && cursorRef.current != null
            ? await getKlinesForReplay(symbol, timeframe, cursorRef.current)
            : reviewAnchorRef.current != null
              ? await getKlinesForReplay(symbol, timeframe, reviewAnchorRef.current)
              : await getKlines(symbol, timeframe)
        if (alive) setFullKlines(data)
      } catch (e) {
        if (alive) {
          setError(e instanceof Error ? e.message : String(e))
          setFullKlines([])
        }
      } finally {
        if (alive) setLoading(false)
      }
    }
    load()
    return () => {
      alive = false
    }
  }, [symbol, timeframe, reloadTick])

  const tfMs = TF_MS[timeframe]

  // 顶栏手动刷新：清当前品种全部周期缓存后重拉（getKlines命中内存缓存不会自己更新）
  const refreshKlines = useCallback(() => {
    clearCache(symbol)
    setReloadTick((t) => t + 1)
  }, [symbol])

  // 回放模式下的可见K线：只显示在游标时刻已经完整收盘的K线（跨周期联动的简化规则，暂不合成未收盘K线）
  const visibleKlines = useMemo(() => {
    if (mode !== 'replay' || cursor == null) return fullKlines
    return fullKlines.filter((k) => k.timestamp + tfMs <= cursor)
  }, [fullKlines, mode, cursor, tfMs])

  const dataEnd = useMemo(() => {
    const last = fullKlines[fullKlines.length - 1]
    return last ? last.timestamp + tfMs : null
  }, [fullKlines, tfMs])

  const atEnd = mode === 'replay' && cursor != null && dataEnd != null && cursor >= dataEnd

  const lastVisible = visibleKlines[visibleKlines.length - 1]
  const currentPrice = lastVisible?.close ?? null
  const priceRef = useRef(currentPrice)
  priceRef.current = currentPrice

  // ---- 成交结算：每根新揭示的K线跑一次挂单/止损/止盈判断 ----
  useEffect(() => {
    if (mode !== 'replay' || lastProcessedRef.current == null) return
    const lp = lastProcessedRef.current
    const newBars = visibleKlines.filter((k) => k.timestamp + tfMs > lp)
    if (newBars.length === 0) return
    lastProcessedRef.current = newBars[newBars.length - 1].timestamp + tfMs
    if (!account.position && !account.pending) return
    let a = account
    for (const b of newBars) a = processBar(a, b)
    if (a !== account) setAccount(a)
  }, [visibleKlines, account, mode, tfMs])

  // 余额落盘：随每次账户变动保存（只存initial+balance，持仓不跨会话保留）
  useEffect(() => {
    persistAccount(account)
  }, [account])

  // 每笔平仓自动写入持久化日志（含品种/周期/盲测上下文）
  const prevTradesLenRef = useRef(0)
  useEffect(() => {
    const trades = account.trades
    if (trades.length > prevTradesLenRef.current) {
      const fresh = trades.slice(prevTradesLenRef.current)
      const entries: JournalEntry[] = fresh.map((t) => ({
        ...t,
        id: newEntryId(),
        symbol,
        timeframe,
        blind,
        savedAt: Date.now(),
      }))
      setJournal(appendJournal(entries))
    }
    prevTradesLenRef.current = trades.length
  }, [account.trades, symbol, timeframe, blind])

  // 开新盘只重置回放游标相关状态，账户余额/记录延续（手动重置才归零）
  const resetSession = useCallback((startTs: number | null) => {
    setOrderOpen(false)
    setDragConfirm(null)
    lastProcessedRef.current = startTs
  }, [])

  // 应用内确认框（严禁 window.confirm/alert：Electron下原生弹窗关闭后键盘输入会失效）
  const [ask, setAsk] = useState<{ message: string; onOk: () => void } | null>(null)
  const askRef = useRef(ask)
  askRef.current = ask

  // 换盘/退出前的持仓处理：有持仓先确认并按现价平仓（正常计入统计），挂单直接撤销。
  // 确认通过（或本来就无仓）才执行 proceed；用户取消则什么都不做。
  const ensureFlat = useCallback((proceed: () => void) => {
    const a = accountRef.current
    if (a.position) {
      const price = priceRef.current
      const ts = cursorRef.current
      if (price == null || ts == null) return
      setPlaying(false)
      setAsk({
        message: `当前有持仓，离开本盘将按现价 ${price.toFixed(
          guessPricePrecision(price),
        )} 市价平仓并计入统计。继续？`,
        onOk: () => {
          setAccount((x) => cancelPending(closeAtMarket(x, price, ts)))
          proceed()
        },
      })
      return
    }
    if (a.pending) setAccount((x) => cancelPending(x))
    proceed()
  }, [])

  // 手动重置账户：先把本轮所有未归档记录打成新批次，再回到初始余额
  const handleResetAccount = useCallback(() => {
    const unarchived = journal.filter((e) => e.batch == null).length
    const posWarn = accountRef.current.position ? '注意：当前持仓将被直接丢弃，不计入统计。' : ''
    setAsk({
      message: `重置账户？余额回到 $10,000。${
        unarchived > 0 ? `本轮 ${unarchived} 笔交易记录将自动归档为新批次。` : '本轮没有未归档的交易记录。'
      }${posWarn}`,
      onOk: () => {
        if (unarchived > 0) setJournal(archiveJournal().list)
        setAccount(newAccount())
      },
    })
  }, [journal])

  // ---- 回放操作 ----
  const advance = useCallback(() => {
    setCursor((c) => {
      if (c == null || dataEnd == null) return c
      const next = c + tfMs
      if (next >= dataEnd) {
        setPlaying(false)
        return dataEnd
      }
      return next
    })
  }, [tfMs, dataEnd])

  const startSelecting = useCallback(() => {
    setPage('market')
    setMode('selecting')
    setPlaying(false)
    selectDock('simulation')
    clearReview()
  }, [clearReview, selectDock])

  const cancelSelecting = useCallback(() => {
    setMode('browse')
    setDock((current) => current === 'simulation' ? 'plan' : current)
  }, [])

  const restart = useCallback(() => {
    ensureFlat(() => {
      setPlaying(false)
      setCursor(replayStart)
      resetSession(replayStart)
    })
  }, [replayStart, resetSession, ensureFlat])

  // 无守卫的退出动作（仅供已确认平仓后的流程调用）
  const doExitReplay = useCallback(() => {
    setMode('browse')
    setPlaying(false)
    setCursor(null)
    setReplayStart(null)
    setBlind(false)
    setRevealed(false)
    setAnswer(null)
    setOrderOpen(false)
    setDragConfirm(null)
    setGuess((g) => ({ ...g, active: false }))
    setDock((current) => current === 'simulation' ? 'plan' : current)
  }, [])

  const exitReplay = useCallback(() => ensureFlat(doExitReplay), [ensureFlat, doExitReplay])

  const startTrainingReplay = useCallback(() => {
    if (mode === 'browse') startSelecting()
    else setPage('market')
  }, [mode, startSelecting])

  // 图表点击：仅用于选回放起点
  const handleChartClick = useCallback(
    (barTs: number) => {
      if (modeRef.current !== 'selecting') return
      ensureFlat(() => {
        const start = barTs + tfMs
        setReplayStart(start)
        setCursor(start)
        setMode('replay')
        setPlaying(false)
        resetSession(start)
      })
    },
    [tfMs, resetSession, ensureFlat],
  )

  // ---- 盲测 ----
  const lastBlindMarketRef = useRef<BlindMarketSel[]>(['crypto'])
  const doStartBlind = useCallback(async (markets?: BlindMarketSel[]) => {
    const m = markets ?? lastBlindMarketRef.current
    lastBlindMarketRef.current = m
    setLoading(true)
    setError(null)
    clearReview()
    try {
      const pick = await pickBlindAny(timeframe, m)
      primeCache(pick.symbol, timeframe, pick.bars)
      // 背景K线数按数据量自适应（约40%做背景，其余用来推进），大周期数据少也能开局
      const ctxIdx = Math.max(20, Math.min(250, Math.floor(pick.bars.length * 0.4)))
      const startBar = pick.bars[ctxIdx]
      const startCursor = startBar.timestamp + TF_MS[timeframe]
      setBlind(true)
      setRevealed(false)
      setAnswer(null)
      setMode('replay')
      setPlaying(false)
      setReplayStart(startCursor)
      setCursor(startCursor)
      resetSession(startCursor)
      if (pick.symbol === symbol) {
        // 撞上当前品种时 effect 不会触发，手动喂数据
        setFullKlines(pick.bars)
        setLoading(false)
      } else {
        setSymbol(pick.symbol)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setLoading(false)
    }
  }, [timeframe, symbol, resetSession, clearReview])

  const startBlind = useCallback(
    (markets?: BlindMarketSel[]) => ensureFlat(() => {
      setPage('market')
      selectDock('simulation')
      void doStartBlind(markets)
    }),
    [ensureFlat, doStartBlind, selectDock],
  )

  // ---- 方向盲猜 ----
  const doStartGuessRound = useCallback(
    async (keepScore: boolean) => {
      setLoading(true)
      setError(null)
      clearReview()
      try {
        const pick = await pickBlindSegment(timeframe)
        primeCache(pick.symbol, timeframe, pick.bars)
        const ctxIdx = Math.max(
          20,
          Math.min(GUESS_CONTEXT, pick.bars.length - GUESS_FORWARD - 5),
        )
        const startBar = pick.bars[ctxIdx]
        const startCursor = startBar.timestamp + TF_MS[timeframe]
        setBlind(true)
        setRevealed(false)
        setAnswer(null)
        setMode('replay')
        setPlaying(false)
        setReplayStart(startCursor)
        setCursor(startCursor)
        resetSession(startCursor)
        setGuess((g) => ({
          active: true,
          phase: 'guessing',
          right: keepScore ? g.right : 0,
          total: keepScore ? g.total : 0,
          lastCorrect: null,
        }))
        if (pick.symbol === symbol) {
          setFullKlines(pick.bars)
          setLoading(false)
        } else {
          setSymbol(pick.symbol)
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        setLoading(false)
      }
    },
    [timeframe, symbol, resetSession, clearReview],
  )

  const startGuessRound = useCallback(
    (keepScore: boolean) => ensureFlat(() => {
      setPage('market')
      selectDock('simulation')
      void doStartGuessRound(keepScore)
    }),
    [ensureFlat, doStartGuessRound, selectDock],
  )

  const answerGuess = useCallback(
    (up: boolean) => {
      const base = visibleKlines[visibleKlines.length - 1]
      if (!base) return
      const baseIdx = fullKlines.findIndex((k) => k.timestamp === base.timestamp)
      if (baseIdx < 0) return
      const target = fullKlines[Math.min(baseIdx + GUESS_FORWARD, fullKlines.length - 1)]
      const actualUp = target.close > base.close
      const correct = actualUp === up
      setCursor(target.timestamp + tfMs)
      setGuess((g) => ({
        ...g,
        phase: 'revealed',
        right: g.right + (correct ? 1 : 0),
        total: g.total + 1,
        lastCorrect: correct,
      }))
    },
    [visibleKlines, fullKlines, tfMs],
  )

  const reveal = useCallback(() => {
    setRevealed(true)
    const range =
      replayStart != null && cursor != null
        ? ` · ${fmtDate(replayStart)} ～ ${fmtDate(cursor)}`
        : ''
    const display = symbol.startsWith('US:')
      ? `美股 ${symbol.slice(3)}`
      : symbol.startsWith('CN:')
        ? `A股 ${symbol.slice(3).split('.')[1] ?? symbol.slice(3)}`
        : symbol
    setAnswer(`${display}${range}`)
  }, [symbol, replayStart, cursor])

  // ---- 交易操作 ----
  const handleConfirmOrder = useCallback(
    (d: Direction, notional: number, stop: number, tp: number | null, note: string, tag: string | null) => {
      if (currentPrice == null || cursor == null) return
      const qty = notional / currentPrice
      const riskUsd = qty * Math.abs(currentPrice - stop)
      setAccount((a) =>
        openPosition(a, {
          direction: d,
          qty,
          entry: currentPrice,
          stop,
          tp,
          riskUsd,
          note,
          tag,
          entryTs: cursor,
          executions: [{ kind: '开仓', price: currentPrice, qty, ts: cursor }],
        }),
      )
      setOrderOpen(false)
    },
    [currentPrice, cursor],
  )

  const handleCloseMarket = useCallback(() => {
    if (currentPrice == null || cursor == null) return
    setAccount((a) => closeAtMarket(a, currentPrice, cursor))
  }, [currentPrice, cursor])

  // 统计页跳转（无守卫内层）：切到该标的、以入场时间为锚点拉数据、把成交链画到K线上
  const viewTradeInner = useCallback(
    (e: JournalEntry) => {
      reviewAnchorRef.current = e.entryTs
      if (TIMEFRAMES.some((t) => t.key === e.timeframe)) setTimeframe(e.timeframe as TimeframeKey)
      setReviewMarksVisible(true)
      setReviewMarks(buildReviewMarks(e))
      setReviewFocusSeq((s) => s + 1) // 请求滚动定位到这笔交易
      setSymbol(chartSymbolOf(e.symbol)) // 实盘品种(BTCUSD_PERP/BTC-USDT-SWAP等)映射到可取K线的品种
      setReloadTick((t) => t + 1) // 同标的时也强制按锚点重拉数据
    },
    [],
  )

  const viewTrade = useCallback(
    (e: JournalEntry, filtered?: JournalEntry[], source?: ReviewPage) => {
      ensureFlat(() => {
        doExitReplay()
        setPage('market')
        setReviewFrom(source ?? null)
        viewTradeInner(e)
        const list = filtered?.some((item) => item.id === e.id) ? filtered.slice() : (() => {
          const sim = loadJournal()
          return (sim.some((x) => x.id === e.id) ? sim : loadJournal('real'))
            .slice()
            .sort((a, b) => a.entryTs - b.entryTs || a.exitTs - b.exitTs)
        })()
        const idx = list.findIndex((x) => x.id === e.id)
        setReviewCtx(idx >= 0 ? { list, idx } : null)
      })
    },
    [ensureFlat, doExitReplay, viewTradeInner],
  )

  /** 复盘导航条：上一笔/下一笔。
   *  同品种同周期且目标交易已在当前加载数据范围内 → 只换标记，不重拉数据不滚动（图不位移）；
   *  否则走完整跳转（换品种/重拉锚点数据/定位） */
  const reviewNav = useCallback(
    (dir: 1 | -1) => {
      if (!reviewCtx) return
      const ni = reviewCtx.idx + dir
      if (ni < 0 || ni >= reviewCtx.list.length) return
      const next = reviewCtx.list[ni]
      const sameChart =
        chartSymbolOf(next.symbol) === symbol &&
        (!TIMEFRAMES.some((t) => t.key === next.timeframe) || next.timeframe === timeframe)
      const covered =
        fullKlines.length > 0 &&
        next.entryTs >= fullKlines[0].timestamp &&
        next.exitTs <= fullKlines[fullKlines.length - 1].timestamp + tfMs
      if (sameChart && covered) {
        reviewAnchorRef.current = next.entryTs
        setReviewMarksVisible(true)
        setReviewMarks(buildReviewMarks(next))
      } else {
        viewTradeInner(next)
      }
      setReviewCtx({ ...reviewCtx, idx: ni })
    },
    [reviewCtx, viewTradeInner, symbol, timeframe, fullKlines, tfMs],
  )

  /** 退出复盘：清标记与锚点，回到最新行情 */
  const exitReview = useCallback(() => {
    clearReview()
    setReloadTick((t) => t + 1)
  }, [clearReview])

  const returnFromReview = useCallback(() => {
    if (!reviewFrom) return
    setReviewInitialId(reviewCtx?.list[reviewCtx.idx]?.id)
    setPage(reviewFrom)
    exitReview()
  }, [reviewFrom, reviewCtx, exitReview])

  const handleAdd = useCallback(
    (notional: number) => {
      if (currentPrice == null || cursor == null) return
      setAccount((a) => addToPosition(a, notional / currentPrice, currentPrice, cursor))
    },
    [currentPrice, cursor],
  )

  const handleReduce = useCallback(
    (pct: number) => {
      if (currentPrice == null || cursor == null) return
      setAccount((a) => (a.position ? reducePosition(a, (a.position.qty * pct) / 100, currentPrice, cursor) : a))
    },
    [currentPrice, cursor],
  )

  // 强制价位线按当前状态重画（拖动被拒/取消时弹回原位）
  const revertLines = useCallback(() => {
    setAccount((a) => (a.position ? { ...a, position: { ...a.position } } : a))
  }, [])

  // 拖动止损/止盈线：方向校验不通过直接弹回；通过则弹确认条，确认后才生效
  const handleDragStop = useCallback(
    (v: number) => {
      const pos = accountRef.current.position
      if (!pos) return
      const price = priceRef.current
      const valid = v > 0 && (pos.direction === 'long' ? price == null || v < price : price == null || v > price)
      if (!valid) {
        revertLines()
        return
      }
      setDragConfirm({ kind: 'stop', from: pos.stop, to: v })
    },
    [revertLines],
  )

  const handleDragTp = useCallback(
    (v: number) => {
      const pos = accountRef.current.position
      if (!pos) return
      const price = priceRef.current
      const valid = v > 0 && (pos.direction === 'long' ? price == null || v > price : price == null || v < price)
      if (!valid) {
        revertLines()
        return
      }
      setDragConfirm({ kind: 'tp', from: pos.tp, to: v })
    },
    [revertLines],
  )

  const confirmDrag = useCallback(() => {
    setDragConfirm((dc) => {
      if (dc) setAccount((a) => (dc.kind === 'stop' ? moveStop(a, dc.to) : moveTp(a, dc.to)))
      return null
    })
  }, [])

  const cancelDrag = useCallback(() => {
    setDragConfirm(null)
    revertLines()
  }, [revertLines])

  // 自动播放
  useEffect(() => {
    if (!playing || mode !== 'replay' || page !== 'market') return
    const id = setInterval(advance, 1000 / speed)
    return () => clearInterval(id)
  }, [playing, speed, mode, advance, page])

  // 快捷键：空格=下一根，Esc=关弹窗/取消选择/暂停（输入框聚焦时不劫持按键）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select, [contenteditable=true]')) return
      if (e.code === 'Space') {
        if (page === 'market' && modeRef.current === 'replay' && !guessRef.current.active && !t?.closest('button, a, [role=button]')) {
          e.preventDefault()
          advance()
        }
      } else if (e.key === 'Escape') {
        if (askRef.current) setAsk(null)
        else if (notePopupRef.current) setNotePopup(null)
        else if (dragConfirmRef.current) cancelDrag()
        else if (orderOpenRef.current) setOrderOpen(false)
        else if (modeRef.current === 'selecting') cancelSelecting()
        else setPlaying(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [advance, cancelDrag, cancelSelecting, page])

  // 换品种 = 退出回放（换周期保留回放，靠游标联动）
  const handleSelectSymbol = useCallback(
    (s: string) => {
      ensureFlat(() => {
        doExitReplay()
        clearReview()
        setSymbol(s)
      })
    },
    [ensureFlat, doExitReplay, clearReview],
  )

  // 笔记缓存：启动时和笔记页关闭时刷新（页内可能有增删改）
  useEffect(() => {
    if (page !== 'notes') loadNotes().then(setAllNotes).catch(() => {})
  }, [page])

  // 图上笔记标记：当前品种的笔记按「所属K线×来源」聚合，来源各用自己的颜色，
  // 同一根K线多来源时纵向堆叠（盲测不显示防剧透；回放只显示游标之前的）
  const chartNoteData = useMemo(() => {
    const empty = { marks: [] as NoteMark[], map: {} as Record<string, TradeNote[]> }
    if (!notesOn || mode !== 'browse' || hidden || visibleKlines.length === 0 || allNotes.length === 0) return empty
    const sym = symbol.trim().toUpperCase()
    const sel = new Set(noteSources)
    const buckets = new Map<string, { ts: number; high: number; source: string; notes: TradeNote[] }>()
    const first = visibleKlines[0].timestamp
    for (const n of allNotes) {
      if(n.trainingLink||n.marketTs>Date.now())continue
      const src = (n.source ?? '').trim()
      if (!sel.has(src)) continue // 只显示勾选的来源（可选项固定=我/研报/观察）
      if (!splitSymbols(n.symbol).includes(sym)) continue // 多品种笔记在每个品种图上都显示
      if (n.marketTs < first) continue
      let lo = 0
      let hi = visibleKlines.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (visibleKlines[mid].timestamp <= n.marketTs) lo = mid
        else hi = mid - 1
      }
      const bar = visibleKlines[lo]
      const k = `${bar.timestamp}|${src}`
      const b = buckets.get(k) ?? { ts: bar.timestamp, high: bar.high, source: src, notes: [] }
      b.notes.push(n)
      buckets.set(k, b)
    }
    const marks: NoteMark[] = []
    const map: Record<string, TradeNote[]> = {}
    // 同一根K线的堆叠层号按固定来源顺序分配，保证稳定
    const perBar = new Map<number, number>()
    const list = [...buckets.values()].sort(
      (a, b) => a.ts - b.ts || NOTE_SOURCE_OPTIONS.indexOf(a.source) - NOTE_SOURCE_OPTIONS.indexOf(b.source),
    )
    for (const b of list) {
      b.notes.sort((a, x) => a.marketTs - x.marketTs)
      const stack = perBar.get(b.ts) ?? 0
      perBar.set(b.ts, stack + 1)
      const key = `${b.ts}|${b.source}`
      marks.push({ ts: b.ts, price: b.high, count: b.notes.length, key, color: NOTE_SOURCE_COLORS[b.source], stack })
      map[key] = b.notes
    }
    return { marks, map }
  }, [allNotes, visibleKlines, symbol, hidden, mode, cursor, notesOn, noteSources])

  // 交易id → 关联笔记id（统计页显示🔗）
  const noteLinks = useMemo(() => {
    const m: Record<string, string> = {}
    for (const n of allNotes) for (const tid of n.tradeIds) if (!m[tid]) m[tid] = n.id
    return m
  }, [allNotes])

  // 统计页「📝写复盘」：带品种/周期/入场时间/关联交易预填新笔记
  const handleWriteNote = useCallback((e: JournalEntry) => {
    const dir = e.direction === 'long' ? '多' : '空'
    setNotesInit({
      draft: {
        ...emptyNote(),
        marketTs: e.entryTs,
        symbol: e.symbol,
        timeframe: TIMEFRAMES.some((t) => t.key === e.timeframe) ? e.timeframe : '',
        tradeIds: [e.id],
        title: `${e.symbol} ${dir}单复盘（${e.pnl >= 0 ? '+' : ''}${e.pnl.toFixed(0)}U）`,
      },
    })
    setPlaying(false)
    setPage('notes')
  }, [])

  const handleOpenNote = useCallback((noteId: string) => {
    setNotesInit({ selectId: noteId })
    setPlaying(false)
    setPage('notes')
  }, [])

  // 笔记→交易：按关联交易id跳K线复盘（模拟/实盘记录都找）
  const noteViewTrade = useCallback(
    (tradeId: string, noteId?: string) => {
      const entry = journal.find((e) => e.id === tradeId) ?? loadJournal('real').find((e) => e.id === tradeId)
      if (!entry) {
        setAsk({ message: '找不到这笔交易记录（可能已被删除）', onOk: () => {} })
        return
      }
      setNotePopup(null)
      if (noteId) setNotesInit({ selectId: noteId })
      viewTrade(entry, undefined, 'notes')
    },
    [journal, viewTrade],
  )

  // 盈亏平衡价：入场价按双边手续费修正
  const breakeven = useMemo(() => {
    const pos = account.position
    if (!pos) return null
    return pos.direction === 'long'
      ? (pos.entry * (1 + FEE_RATE)) / (1 - FEE_RATE)
      : (pos.entry * (1 - FEE_RATE)) / (1 + FEE_RATE)
  }, [account.position])

  // 图上的持仓价位线：入场(白/锁定)、保本(灰虚线/锁定)、止损(红/可拖)、止盈(绿/可拖)
  const priceLines = useMemo<PriceLine[]>(() => {
    const lines: PriceLine[] = []
    if (mode !== 'replay') return lines
    const pos = account.position
    if (pos) {
      lines.push({ id: 'entry', price: pos.entry, color: '#d0d6e0' })
      if (breakeven != null) lines.push({ id: 'be', price: breakeven, color: '#8a94a6', dashed: true })
      lines.push({ id: 'stop', price: pos.stop, color: '#ef5350', draggable: true, onDrag: handleDragStop })
      if (pos.tp != null)
        lines.push({ id: 'tp', price: pos.tp, color: '#26a69a', draggable: true, onDrag: handleDragTp })
    }
    return lines
  }, [mode, account.position, breakeven, handleDragStop, handleDragTp])

  // 笔记点位上图：价格/时间独立开关。价位按当前品种过滤（一条笔记常混BTC/ETH/SOL），
  // 时间标记不过滤；
  // 近邻聚簇去冗（0.3%内的线/重叠60%的带只留一条）后，默认只画重要度1-2且硬上限6条，
  // 「全部」才画全部聚簇结果（含3级次要参考）
  const noteChartMarks = useMemo<NoteChartMarks | null>(() => {
    if (!noteChartShow || (!noteChartLayers.price && !noteChartLayers.time)) return null
    const condensed = condenseNoteLevels(
      noteChartShow.marks.levels.filter((l) => noteSymbolMatches(l.symbol, symbol)),
    )
    const core = condensed
      .filter((l) => (l.importance ?? 2) <= 2)
      .sort((a, b) => (a.importance ?? 2) - (b.importance ?? 2))
      .slice(0, 6)
    return {
      levels: noteChartLayers.price ? (noteChartAll ? condensed : core) : [],
      times: noteChartLayers.time ? noteChartShow.marks.times : [],
    }
  }, [noteChartShow, noteChartLayers, symbol, noteChartAll])
  const noteChartInfo = useMemo(() => {
    if (!noteChartShow || !noteChartMarks) return null
    const dayCount = chartNoteData.map[noteChartShow.key]?.length ?? 0
    const dayTxt = dayCount > 1 ? `当日 ${dayCount} 条笔记合并，` : ''
    const symLevels = noteChartShow.marks.levels.filter((l) => noteSymbolMatches(l.symbol, symbol))
    const condensedCount = condenseNoteLevels(symLevels).length
    const otherSym = noteChartShow.marks.levels.length - symLevels.length
    const folded = condensedCount - noteChartMarks.levels.length
    if (noteChartMarks.levels.length === 0 && noteChartMarks.times.length === 0) {
      if (noteChartLayers.price && !noteChartLayers.time) {
        return otherSym > 0
          ? `${dayTxt}${otherSym} 个价格点位都属于其他品种，当前图表（${symbol}）无可显示内容`
          : `${dayTxt}没有提取到可上图的价格点位`
      }
      if (noteChartLayers.time && !noteChartLayers.price) return `${dayTxt}没有提取到可上图的时间重点`
      return otherSym > 0
        ? `${dayTxt}${otherSym} 个价格点位属于其他品种，且没有可显示的时间重点`
        : `${dayTxt}没有提取到可上图的价格点位或时间重点`
    }
    const shown: string[] = []
    if (noteChartLayers.price) shown.push(`${noteChartMarks.levels.length} 个价格点位`)
    if (noteChartLayers.time) shown.push(`${noteChartMarks.times.length} 个时间重点`)
    return (
      `已上图：${dayTxt}${shown.join(' · ')}` +
      (noteChartLayers.price && folded > 0 ? ` ·「☰ 全部」可展开另外 ${folded} 条` : '') +
      (noteChartLayers.price && otherSym > 0 ? `（另有 ${otherSym} 个价格点位属于其他品种未显示）` : '')
    )
  }, [noteChartShow, noteChartMarks, noteChartLayers, symbol, chartNoteData])

  const unreal =
    account.position && currentPrice != null ? grossUnrealized(account.position, currentPrice) : null

  const selectSection = (next: WorkspaceSection) => {
    if (next === page && next !== 'market') return
    setPlaying(false)
    if (next !== 'training' && mode !== 'browse') {
      ensureFlat(() => { doExitReplay(); setPage(next) })
      return
    }
    if (next === 'training' && mode !== 'browse') {
      setPage('market')
      return
    }
    if (next === 'training'){resume(false);requestDrill(undefined)}
    if (next === 'notes') setNotesInit(null)
    if (next === 'plans') setPlanInit(undefined)
    if (next === 'review'){setReviewInitialId(undefined);openHub(undefined)}
    setPage(next)
  }
  const trainingActive = mode !== 'browse'
  const activeSection: WorkspaceSection =
    page === 'market' ? (trainingActive ? 'training' : 'market') :
    page === 'stats' || page === 'learn' ? 'training' :
    page === 'overview' || page === 'plans' || page === 'notes' || page === 'structures' || page === 'review' || page === 'training' || page === 'settings' ? page : 'tools'
  const showDock = dockVisible && !guess.active && (trainingActive ? mode === 'replay' : dock !== 'simulation')
  const dockTabs: { key: ResearchDock; label: string }[] = [
    ...(!trainingActive ? [
      { key: 'views' as const, label: '观点' }, { key: 'ai' as const, label: 'AI 分析' }, { key: 'plan' as const, label: '交易计划' },
    ] : []),
    ...(mode === 'replay' && !guess.active ? [{ key: 'simulation' as const, label: '模拟仓位' }] : []),
  ]
  const showChart = (asset:string,period:string) => {
    handleSelectSymbol(asset)
    if (TIMEFRAMES.some(t=>t.key===period)) setTimeframe(period as TimeframeKey)
    clearCache(asset)
    setReloadTick(x=>x+1)
    setPage('market')
  }
  const showNotes = (draft?:TradeNote, selectId?:string) => {
    setNotesInit(draft||selectId ? {draft,selectId} : null)
    setPage('notes')
  }
  const toggleDock = () => {
    if (showDock) setDockVisible(false)
    else {
      if (dock === 'simulation' && mode === 'browse') setDock('plan')
      setDockVisible(true)
    }
  }

  return (
    <div className={'app workspace v2-shell'+((compactNav||inRoom)?' is-compact':'')+(inRoom?' practice-active':'')}>
      <WorkspaceNav active={activeSection} onSelect={selectSection} compact={compactNav} toggle={()=>{putLocal('compactNav',!compactNav);setCompactNav(!compactNav)}} />
      <main className="ws-main">
      <header className="ws-header" hidden={inRoom}>
        <div className="v2-head-title"><strong>{page === 'market' && trainingActive ? '训练盘面' : workspaceTitles[page]}</strong>
        {page==='overview'&&<time>{new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}</time>}</div>
        <div className="ws-header-actions">
          {page === 'market' && trainingActive && <span className="ws-replay-label">训练模拟</span>}
          {storeError&&<button role="alert" onClick={()=>showFailure(false)}>配置未能加密保存，请检查存储后重试 ×</button>}
          <span className="preview-tag">社区版 · 仅模拟</span>
          {page==='overview' && <button className="write-note" onClick={()=>showNotes({...emptyNote(),symbol:readLocal('homeSymbol','BTCUSDT'),timeframe:readLocal('homePeriod','4h')})}><WorkspaceIcon name="plus"/>写笔记</button>}
        </div>
      </header>
      <div className="ws-work">
      <div className="ws-market" hidden={page !== 'market'}>
      <TopBar
        symbol={hidden ? '？？？' : symbol}
        timeframe={timeframe}
        barCount={visibleKlines.length}
        loading={loading}
        blindActive={blind}
        hideSearch={hidden}
        indicators={indicators}
        onToggleIndicator={toggleIndicator}
        onIndicatorParams={setIndicatorParams}
        onSelectSymbol={handleSelectSymbol}
        onSelectTimeframe={setTimeframe}
        onRefresh={refreshKlines}
        onStartBlind={startBlind}
        onStartGuess={() => startGuessRound(false)}
        onToggleDock={toggleDock}
        dockOpen={showDock}
        showDockToggle={!guess.active}
        notesOn={notesOn}
        onToggleNotes={toggleNotesOn}
        noteSources={noteSources}
        onToggleNoteSource={toggleNoteSource}
        price={currentPrice}
        lastBarTime={hidden ? null : (lastVisible?.timestamp ?? null)}
        trainingActive={trainingActive}
      />
      {error && <div className="error-banner">数据加载失败：{error}</div>}
      <div className="chart-area">
        {mode === 'selecting' && (
          <div className="hint-overlay">在图表上点击一根K线作为回放起点（Esc 取消）</div>
        )}
        {mode === 'replay' && visibleKlines.length === 0 && !loading && (
          <div className="hint-overlay">该周期缓存的历史深度未覆盖到回放起点，请换回更大周期或退出回放</div>
        )}
        {unreal != null && account.position && (
          <div className="pnl-hud">
            <span className={unreal >= 0 ? 'up' : 'down'}>
              浮动盈亏 {unreal >= 0 ? '+' : ''}
              {unreal.toFixed(2)}U
              {account.position.riskUsd > 0 && `（${(unreal / account.position.riskUsd).toFixed(2)}R）`}
            </span>
            {breakeven != null && (
              <span className="hud-sub">保本价 {breakeven.toFixed(guessPricePrecision(breakeven))}</span>
            )}
          </div>
        )}
        {dragConfirm && (
          <div className="drag-confirm">
            <span>
              {dragConfirm.kind === 'stop' ? '止损' : '止盈'}{' '}
              {dragConfirm.from != null ? dragConfirm.from.toFixed(guessPricePrecision(dragConfirm.from)) : '--'} →{' '}
              <b>{dragConfirm.to.toFixed(guessPricePrecision(dragConfirm.to))}</b>
            </span>
            <button className="dc-ok" onClick={confirmDrag}>
              确认
            </button>
            <button className="dc-cancel" onClick={cancelDrag}>
              取消
            </button>
          </div>
        )}
        {guess.active && (
          <div className="guess-card">
            <div className="gc-score">
              盲猜战绩 {guess.right} / {guess.total}
              {guess.total > 0 && `（${Math.round((guess.right / guess.total) * 100)}%）`}
            </div>
            {guess.phase === 'guessing' ? (
              <>
                <div className="gc-q">接下来 {GUESS_FORWARD} 根K线，涨还是跌？</div>
                <div className="gc-btns">
                  <button className="gc-up" onClick={() => answerGuess(true)}>
                    📈 涨
                  </button>
                  <button className="gc-dn" onClick={() => answerGuess(false)}>
                    📉 跌
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className={guess.lastCorrect ? 'gc-result up' : 'gc-result down'}>
                  {guess.lastCorrect ? '✓ 对了' : '✗ 错了'}
                </div>
                <div className="gc-btns">
                  <button className="gc-next" onClick={() => startGuessRound(true)}>
                    下一题
                  </button>
                  <button className="gc-exit" onClick={exitReplay}>
                    退出盲猜
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {answer && (
          <div className="answer-overlay" onClick={() => setAnswer(null)}>
            <div className="answer-title">揭晓</div>
            <div className="answer-body">{answer}</div>
            <div className="answer-tip">点击关闭</div>
          </div>
        )}
        {orderOpen && mode === 'replay' && currentPrice != null && (
          <OrderPopup
            currentPrice={currentPrice}
            balance={account.balance}
            initial={account.initial}
            onConfirm={handleConfirmOrder}
            onClose={() => setOrderOpen(false)}
          />
        )}
        {reviewMarks.length > 0 && (
          <div className="review-bar">
            <span className="rb-title">
              📈 复盘
              {reviewCtx &&
                (() => {
                  const cur = reviewCtx.list[reviewCtx.idx]
                  return cur
                    ? ` · ${cur.symbol} ${cur.direction === 'long' ? '多' : '空'} ${cur.pnl >= 0 ? '+' : ''}${cur.pnl.toFixed(2)}U`
                    : ''
                })()}
            </span>
            {reviewCtx && (
              <>
                <button disabled={reviewCtx.idx <= 0} onClick={() => reviewNav(-1)} title="上一笔交易">
                  ‹
                </button>
                <span className="rb-count">
                  {reviewCtx.idx + 1}/{reviewCtx.list.length}
                </span>
                <button
                  disabled={reviewCtx.idx >= reviewCtx.list.length - 1}
                  onClick={() => reviewNav(1)}
                  title="下一笔交易"
                >
                  ›
                </button>
              </>
            )}
            <button onClick={() => setReviewMarksVisible((v) => !v)} title="隐藏/显示成交标记，随时看纯K线">
              {reviewMarksVisible ? '👁 纯K线' : '👁 显示标记'}
            </button>
            <button onClick={exitReview} title="清除标记，回到最新行情">
              退出看图
            </button>
            {reviewFrom && <button onClick={returnFromReview}>{reviewFrom === 'notes' ? '返回笔记' : '返回交易明细'}</button>}
          </div>
        )}
        <ChartPanel
          key={trainingActive ? 'historical' : 'current'}
          klines={visibleKlines}
          symbol={trainingActive ? 'REPLAY' : symbol}
          selecting={mode === 'selecting'}
          hideTime={hidden}
          priceLines={priceLines}
          indicators={indicators}
          reviewMarks={reviewMarks}
          reviewMarksVisible={reviewMarksVisible}
          reviewFocusSeq={reviewFocusSeq}
          noteMarks={chartNoteData.marks}
          onNoteMarkClick={(key) => {
            if (chartNoteData.map[key]?.length) setNotePopup({ key, idx: 0 })
          }}
          noteChartMarks={trainingActive ? null : noteChartMarks}
          aiCommand={trainingActive ? null : aiCommand}
          onAnnotationsChange={setUserAnns}
          onCandleClick={handleChartClick}
        />
        {notePopup && chartNoteData.map[notePopup.key] && (
          <NotePopover
            notes={chartNoteData.map[notePopup.key]}
            idx={notePopup.idx}
            onIdxChange={(i) => setNotePopup((p) => (p ? { ...p, idx: i } : p))}
            onOpenInNotes={(id) => {
              setNotePopup(null)
              handleOpenNote(id)
            }}
            onViewTrade={noteViewTrade}
            onClose={() => setNotePopup(null)}
            chartPriceShown={noteChartShow?.key === notePopup.key && noteChartLayers.price}
            chartTimeShown={noteChartShow?.key === notePopup.key && noteChartLayers.time}
            chartLoading={noteChartLoading}
            chartErr={noteChartErr}
            chartInfo={noteChartInfo}
            chartAll={noteChartAll}
            onToggleChart={toggleNoteChart}
            onChartAll={() => setNoteChartAll((v) => !v)}
          />
        )}
        <aside className="ws-dock" hidden={!showDock} aria-label="盘面右栏">
          <div className="ws-dock-tabs" aria-label="盘面工作区">
            {dockTabs.map((tab) => (
              <button type="button" key={tab.key} aria-pressed={dock === tab.key} onClick={() => selectDock(tab.key)}>{tab.label}</button>
            ))}
            <button type="button" className="ws-close" onClick={() => setDockVisible(false)} title="收起右栏" aria-label="收起右栏"><WorkspaceIcon name="close" /></button>
          </div>
          {!trainingActive && (dock==='views'||dock==='plan') && <div className="ws-dock-pane">
            <MarketNotes symbol={symbol} timeframe={timeframe} notes={allNotes} plans={dock==='plan'} onPlan={showPlan} onNotes={showNotes}/>
          </div>}
          {!trainingActive && aiVisited && <div className="ws-dock-pane" hidden={dock !== 'ai'}>
          <AiPanel
            config={aiConfig}
            onConfigChange={setAiConfig}
            bars={visibleKlines}
            market={hidden ? '未知' : isStockSymbol(symbol) ? '美股' : isCnSymbol(symbol) ? 'A股' : '加密货币'}
            symbol={hidden ? '未知' : symbol}
            timeframe={timeframe}
            hidden={hidden}
            userAnnotations={userAnns}
            onApplyAnnotations={applyAiAnnotations}
            onClearAiAnnotations={clearAiAnnotations}
            onOpenSettings={() => setAiSettingsOpen(true)}
            onClose={() => setDockVisible(false)}
          />
          </div>}
          {mode === 'replay' && !guess.active && <div className="ws-dock-pane">
          <TradePanel
            account={account}
            currentPrice={currentPrice}
            onOpenOrder={() => setOrderOpen(true)}
            onCloseMarket={handleCloseMarket}
            onMoveStop={(p) => setAccount((a) => moveStop(a, p))}
            onMoveTp={(p) => setAccount((a) => moveTp(a, p))}
            onAdd={handleAdd}
            onReduce={handleReduce}
            onResetAccount={handleResetAccount}
          />
          </div>}
        </aside>
      </div>
      {!guess.active && (
        <ReplayControls
          mode={mode}
          playing={playing}
          speed={speed}
          current={visibleKlines.length}
          total={fullKlines.length}
          atEnd={atEnd}
          blind={blind}
          revealed={revealed}
          lastBarTime={mode === 'replay' && !hidden ? (lastVisible?.timestamp ?? null) : null}
          onStart={startSelecting}
          onCancelSelect={cancelSelecting}
          onExit={exitReplay}
          onRestart={restart}
          onTogglePlay={() => setPlaying((p) => !p)}
          onNext={advance}
          onCycleSpeed={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 5 : s === 5 ? 10 : 1))}
          onReveal={reveal}
          onNextBlind={() => startBlind()}
        />
      )}
      </div>
      {page !== 'market' && <div className={'ws-route ws-route-' + page}>
      {page === 'overview' && <Overview onReview={()=>selectSection('review')} notes={allNotes} onChart={showChart} onPlan={showPlan} onNotes={showNotes} onTrain={()=>{requestDrill(undefined);resume(true);setPage('training')}} onAi={()=>setAiSettingsOpen(true)} />}
      {page === 'plans' && <Plans symbol={readLocal('homeSymbol',symbol)} initial={planInit} onNote={id=>showNotes(undefined,id)} onReview={id=>{openHub({plan:id});setReviewInitialId(undefined);setPage('review')}} onChart={p=>{
        showChart(p.symbol,p.period)
      }} />}
      {page === 'training' && <TrainingCenter intent={drill} onReview={id=>{openHub(id?{round:id}:undefined);setReviewInitialId(undefined);setPage('review')}} resume={resumeTraining} onRoom={setInRoom} onAi={()=>setAiSettingsOpen(true)} legacy={<TrainingHome
        onReplay={startTrainingReplay} onBlind={startBlind} onGuess={() => startGuessRound(false)}
        onStats={() => { setReviewInitialId(undefined); setPage('stats') }} onLearn={() => setPage('learn')}
        loading={loading} tradeCount={journal.length}
      />} />}
      {page === 'structures' && <Suspense fallback={<div role="status">正在读取本地案例…</div>}><StructureLibrary /></Suspense>}
      {page === 'tools' && <ToolsHome onOpen={setPage} />}
      {page === 'settings' && <WorkspaceSettings onAiSettings={() => setAiSettingsOpen(true)} />}
      {page === 'stats' && (
        <StatsView
          entries={journal}
          onEntriesChange={setJournal}
          initialTradeId={reviewInitialId}
          onViewTrade={(entry, list) => viewTrade(entry, list, 'stats')}
          noteLinks={noteLinks}
          onWriteNote={handleWriteNote}
          onOpenNote={handleOpenNote}
          onClose={() => setPage('training')}
        />
      )}
      {page === 'position' && <PositionView onClose={() => setPage('tools')} />}
      {page === 'options' && <OptionsLab embedded onClose={() => setPage('tools')} />}
      {page === 'riskReward' && (
        <RiskRewardCalculator
          symbol={hidden ? '盲测标的' : symbol}
          timeframe={timeframe}
          klines={visibleKlines}
          initialPrice={currentPrice}
          onClose={() => setPage('tools')}
        />
      )}
      {page === 'learn' && <LearnView onClose={() => setPage('training')} />}
      {page === 'quant' && <QuantView onClose={() => setPage('tools')} />}
      {page === 'review' && (
        <ReviewHub writeNote={(link,create)=>{const {draft,id}=linkedDraft(allNotes,link,create);showNotes(draft,id)}} initial={hub} realId={reviewInitialId} showReal={setReviewInitialId} train={intent=>{requestDrill(intent);resume(false);setPage('training')}} onAi={()=>setAiSettingsOpen(true)} onPlan={showPlan} real={<RealReviewView
          initialTradeId={reviewInitialId}
          noteLinks={noteLinks}
          onWriteNote={handleWriteNote}
          onOpenNote={handleOpenNote}
          onViewTrade={(entry, list) => viewTrade(entry, list, 'review')}
          onClose={() => setPage('market')}
        />}/>
      )}
      {page === 'notes' && (
        <NotesView
          init={notesInit}
          onPlan={n=>showPlan(createPlan(symbol,n))}
          onAi={()=>setAiSettingsOpen(true)}
          onResearchPlan={showPlan}
          onTraining={link=>{openHub(link);setReviewInitialId(undefined);setPage('review')}}
          onViewTrade={noteViewTrade}
          onClose={() => {
            setPage('market')
            setNotesInit(null)
          }}
        />
      )}
      </div>}
      </div>
      {aiSettingsOpen && (
        <AiSettings config={aiConfig} onChange={setAiConfig} onClose={() => setAiSettingsOpen(false)} />
      )}
      {ask && (
        <div className="confirm-overlay" onClick={() => setAsk(null)}>
          <div className="confirm-box" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-msg">{ask.message}</div>
            <div className="confirm-btns">
              <button
                className="cf-ok"
                onClick={() => {
                  const fn = ask.onOk
                  setAsk(null)
                  fn()
                }}
              >
                确认
              </button>
              <button className="cf-cancel" onClick={() => setAsk(null)}>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
      </main>
    </div>
  )
}
