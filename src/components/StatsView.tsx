import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import {
  JournalEntry,
  JournalStore,
  deleteJournalEntry,
  deleteJournalBatch,
  deleteJournalAccount,
  clearJournal,
  archiveJournal,
  loadBatchNames,
  loadJournal,
  renameBatch,
  renameJournalAccount,
  setEntryBatch,
  isSettledReviewEntry,
} from '../lib/journal'
import { guessPricePrecision } from '../lib/binance'
import {
  BatchReview,
  generateBatchReview,
  loadBatchReviews,
  loadRealReviews,
  removeBatchReview,
  saveBatchReview,
  saveRealReview,
} from '../lib/batchReview'
import Md from './Md'
import { loadPositionSnapshots } from '../lib/reviewPositions'
import './WorkspaceRecords.css'

interface Props {
  entries: JournalEntry[]
  onEntriesChange: (list: JournalEntry[]) => void
  onViewTrade: (entry: JournalEntry, filtered?: JournalEntry[]) => void
  /** 返回图表复盘时定位的记录 */
  initialTradeId?: string
  /** 交易id → 关联笔记id（有则显示🔗跳笔记，无则显示📝写复盘） */
  noteLinks: Record<string, string>
  onWriteNote: (entry: JournalEntry) => void
  onOpenNote: (noteId: string) => void
  onClose: () => void
  /** 数据源（固定）：sim=软件内交易（统计复盘），real=交易所交易（实盘复盘页内嵌） */
  source?: JournalStore
  /** 嵌入模式：去掉全屏定位和关闭按钮（实盘复盘页内嵌用） */
  embedded?: boolean
  revision?: number
}

interface Agg {
  label: string
  n: number
  winRate: number
  avgR: number
  sumR: number
  sumPnl: number
  avgPnl: number
}

function aggregate(label: string, list: JournalEntry[]): Agg {
  const settled=list.filter(isSettledReviewEntry)
  const n = settled.length
  const wins = settled.filter((e) => e.pnl > 0).length
  const sumR = list.reduce((s, e) => s + e.r, 0)
  const sumPnl = list.reduce((s, e) => s + e.pnl, 0)
  return {
    label,
    n,
    winRate: n > 0 ? (wins / n) * 100 : 0,
    avgR: n > 0 ? sumR / n : 0,
    sumR,
    sumPnl,
    avgPnl: n ? settled.reduce((s,e)=>s+e.pnl,0)/n : 0,
  }
}

function groupBy(list: JournalEntry[], keyFn: (e: JournalEntry) => string): Agg[] {
  const map = new Map<string, JournalEntry[]>()
  for (const e of list) {
    const k = keyFn(e)
    const arr = map.get(k)
    if (arr) arr.push(e)
    else map.set(k, [e])
  }
  return [...map.entries()]
    .map(([k, v]) => aggregate(k, v))
    .sort((a, b) => b.n - a.n)
}

function maxConsecutiveLosses(list: JournalEntry[]): number {
  let max = 0
  let cur = 0
  for (const e of list.filter(isSettledReviewEntry).sort((a, b) => a.exitTs - b.exitTs)) {
    if (e.pnl <= 0) {
      cur += 1
      if (cur > max) max = cur
    } else {
      cur = 0
    }
  }
  return max
}

function fmtDate(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function fmtR(r: number): string {
  return `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`
}

function fmtPnl(v: number): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}U`
}

const marketOf = (e: JournalEntry): '美股' | 'A股' | '加密' => {
  if (e.symbol.startsWith('US:')) return '美股'
  if (e.symbol.startsWith('CN:')) return 'A股'
  return '加密'
}

const displaySymbol = (e: JournalEntry) => {
  if (e.symbol.startsWith('US:')) return e.symbol.slice(3)
  if (e.symbol.startsWith('CN:')) return e.symbol.slice(3).split('.')[1] ?? e.symbol.slice(3)
  return e.symbol.replace(/USDT$/, '')
}

function AggTable({ title, rows, noR = false }: { title: string; rows: Agg[]; noR?: boolean }) {
  if (rows.length === 0) return null
  return (
    <div className="sv-group">
      <div className="sv-group-title">{title}</div>
      <table>
        <thead>
          <tr>
            <th></th>
            <th>笔数</th>
            <th>胜率</th>
            {!noR && <th>平均R</th>}
            {!noR && <th>累计R</th>}
            {noR && <th>平均每笔</th>}
            <th>累计盈亏</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              <td>{r.n}</td>
              <td>{r.winRate.toFixed(0)}%</td>
              {!noR && <td className={r.avgR >= 0 ? 'up' : 'down'}>{fmtR(r.avgR)}</td>}
              {!noR && <td className={r.sumR >= 0 ? 'up' : 'down'}>{fmtR(r.sumR)}</td>}
              {noR && (
                <td className={r.sumPnl >= 0 ? 'up' : 'down'}>{fmtPnl(r.avgPnl)}</td>
              )}
              <td className={r.sumPnl >= 0 ? 'up' : 'down'}>{fmtPnl(r.sumPnl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type BatchFilter = 'all' | 'none' | number
type SortKey = 'time' | 'symbol' | 'batch' | 'pnl'
type RecordDays = 0 | 7 | 30 | 90

interface ReviewListContext {
  ids: Set<string>
  batchFilter: BatchFilter
  accountFilter: string
  lossOnly: boolean
  symbolFilter: string
  recDays: RecordDays
  recFilterOpen: boolean
  sortKey: SortKey | null
  sortAsc: boolean
}

const recentReviewLists: Partial<Record<JournalStore, ReviewListContext>> = {}

export default function StatsView({
  entries: simEntries,
  onEntriesChange,
  onViewTrade,
  noteLinks,
  onWriteNote,
  onOpenNote,
  onClose,
  source = 'sim',
  embedded = false,
  revision = 0,
  initialTradeId,
}: Props) {
  const savedList = recentReviewLists[source]
  const returnContext = initialTradeId && savedList?.ids.has(initialTradeId) ? savedList : undefined
  // 数据源固定：sim=软件内交易（App传入），real=交易所交易（本组件自管localStorage）
  const [realEntries, setRealEntries] = useState<JournalEntry[]>(() => loadJournal('real'))
  useEffect(()=>{if(source==='real')setRealEntries(loadJournal('real'))},[revision,source])
  const entries = source === 'sim' ? simEntries : realEntries
  const changeEntries = (list: JournalEntry[]) => {
    if (source === 'sim') onEntriesChange(list)
    else setRealEntries(list)
  }

  const [confirmClear, setConfirmClear] = useState(false)
  const [batchFilter, setBatchFilter] = useState<BatchFilter>(returnContext?.batchFilter ?? 'all')
  // 实盘：账户大组（一个API账户=一个大组，组内再分批次）
  const [accountFilter, setAccountFilter] = useState(returnContext?.accountFilter ?? 'all')
  const [lossOnly, setLossOnly] = useState(returnContext?.lossOnly ?? false)
  // 实盘记录表筛选：品种（''=全部，模糊匹配，BTC 可命中 BTCUSDT/BTCUSD_PERP）+ 日期（0=全部，7/30/90=最近N天）
  const [symbolFilter, setSymbolFilter] = useState(returnContext?.symbolFilter ?? '')
  const [recDays, setRecDays] = useState<RecordDays>(returnContext?.recDays ?? 0)
  const [recFilterOpen, setRecFilterOpen] = useState(returnContext?.recFilterOpen ?? false)
  const [archiveMsg, setArchiveMsg] = useState<string | null>(null)
  const [batchNames, setBatchNames] = useState<Record<number, string>>(() => loadBatchNames(source))
  const [editingBatch, setEditingBatch] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [confirmDeleteBatch, setConfirmDeleteBatch] = useState(false)
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false)

  const batchLabel = (b: number) => batchNames[b] || `批次 #${b}`

  // ---- AI复盘：sim按批次；real按「账户大组|时间范围|内容范围」 ----
  const [reviews, setReviews] = useState<Record<number, BatchReview>>(() => loadBatchReviews(source))
  const [reviewLoading, setReviewLoading] = useState(false)
  const [reviewErr, setReviewErr] = useState<string | null>(null)
  const [reviewDays, setReviewDays] = useState<7 | 30 | 90>(30)
  const [reviewScope, setReviewScope] = useState<'all' | 'btc'>('all')
  const [realReviews, setRealReviews] = useState<Record<string, BatchReview>>(() => loadRealReviews())

  // 账户大组（仅实盘）：老记录没存账户名的归入「未标账户」
  const accountOf = (e: JournalEntry) => e.account || '未标账户'
  const accountList = useMemo(() => {
    if (source !== 'real') return []
    const set = new Set<string>()
    for (const e of entries) set.add(accountOf(e))
    return [...set].sort()
  }, [entries, source])
  const scoped = useMemo(
    () =>
      source === 'real' && accountFilter !== 'all' ? entries.filter((e) => accountOf(e) === accountFilter) : entries,
    [entries, accountFilter, source],
  )

  // 账户大组改名：选中组的✎图标→内联输入，旧组名下记录批量改account
  const [editingAccount, setEditingAccount] = useState<string | null>(null)
  const [accountEditName, setAccountEditName] = useState('')
  const saveAccountName = () => {
    if (editingAccount == null) return
    const name = accountEditName.trim()
    if (name && name !== editingAccount) {
      changeEntries(renameJournalAccount(editingAccount, name, source))
      setAccountFilter(name)
    }
    setEditingAccount(null)
  }

  const doAiReview = async (batch: number) => {
    setReviewLoading(true)
    setReviewErr(null)
    try {
      // 复盘覆盖整个批次（当前账户大组内），不受错题本筛选影响
      const list = scoped.filter((e) => e.batch === batch)
      const review = await generateBatchReview(batchLabel(batch), list, source)
      setReviews(saveBatchReview(batch, review, source))
    } catch (e) {
      setReviewErr(e instanceof Error ? e.message : String(e))
    } finally {
      setReviewLoading(false)
    }
  }

  // 实盘AI复盘：范围=当前账户大组 × 最近N天 × (仅BTC/全部品种)
  const isBtc = (e: JournalEntry) => e.symbol.toUpperCase().startsWith('BTC')
  const realReviewKey = `${accountFilter}|${reviewDays}|${reviewScope}`
  const realReviewList = useMemo(() => {
    if (source !== 'real') return []
    const t0 = Date.now() - reviewDays * 86_400_000
    return scoped.filter((e) => e.exitTs >= t0 && (reviewScope === 'all' || isBtc(e)))
  }, [scoped, reviewDays, reviewScope, source])

  const doRealAiReview = async () => {
    setReviewLoading(true)
    setReviewErr(null)
    try {
      const label = `${accountFilter === 'all' ? '全部账户' : accountFilter} · 最近${reviewDays}天 · ${
        reviewScope === 'btc' ? '仅BTC' : '全部品种'
      }`
      const positions = loadPositionSnapshots().filter(s => accountFilter === 'all' || s.accountName === accountFilter || scoped.some(e => e.accountId === s.accountId)).map(s => ({ ...s, positions: s.positions.filter(p => reviewScope !== 'btc' || p.symbol.toUpperCase().startsWith('BTC')) }))
      const review = await generateBatchReview(label, realReviewList, 'real', positions)
      setRealReviews(saveRealReview(realReviewKey, review))
    } catch (e) {
      setReviewErr(e instanceof Error ? e.message : String(e))
    } finally {
      setReviewLoading(false)
    }
  }

  const saveBatchName = (b: number) => {
    setBatchNames(renameBatch(b, editName, source))
    setEditingBatch(null)
  }

  const batches = useMemo(() => {
    const set = new Set<number>()
    for (const e of scoped) if (e.batch != null) set.add(e.batch)
    return [...set].sort((a, b) => a - b)
  }, [scoped])
  const unarchivedCount = useMemo(() => scoped.filter((e) => e.batch == null).length, [scoped])

  const filtered = useMemo(() => {
    let list = scoped
    if (batchFilter === 'none') list = list.filter((e) => e.batch == null)
    else if (batchFilter !== 'all') list = list.filter((e) => e.batch === batchFilter)
    if (lossOnly) list = list.filter((e) => e.pnl <= 0) // 错题本：只看亏损单
    return list
  }, [scoped, batchFilter, lossOnly])

  const doArchive = () => {
    // 实盘选中某账户大组时，只归档该账户的未归档记录
    const filter =
      source === 'real' && accountFilter !== 'all' ? (e: JournalEntry) => accountOf(e) === accountFilter : undefined
    const { list, batch, count } = archiveJournal(source, filter)
    changeEntries(list)
    setArchiveMsg(count > 0 ? `已把 ${count} 笔归档为批次 #${batch}` : '没有未归档的记录')
    setTimeout(() => setArchiveMsg(null), 4000)
  }

  const doDeleteBatch = () => {
    if (batchFilter === 'all') return
    const target = batchFilter === 'none' ? null : batchFilter
    changeEntries(deleteJournalBatch(target, source))
    if (target != null) {
      setBatchNames(loadBatchNames(source))
      setReviews(removeBatchReview(target, source)) // 批次没了，AI复盘一起清
    }
    setBatchFilter('all')
    setConfirmDeleteBatch(false)
  }

  const deleteBatchLabel =
    batchFilter === 'none' ? '未归档记录' : batchFilter !== 'all' ? `「${batchLabel(batchFilter)}」` : ''

  const total = useMemo(() => aggregate('全部', filtered), [filtered])
  const winners = filtered.filter((e) => isSettledReviewEntry(e) && e.pnl > 0)
  const losers = filtered.filter((e) => isSettledReviewEntry(e) && e.pnl <= 0)
  const avgWinR = winners.length > 0 ? winners.reduce((s, e) => s + e.r, 0) / winners.length : 0
  const avgLossR = losers.length > 0 ? losers.reduce((s, e) => s + e.r, 0) / losers.length : 0
  // 实盘无R值（交易所导入没有预设止损），平均盈亏用U计
  const avgWinU = winners.length > 0 ? winners.reduce((s, e) => s + e.pnl, 0) / winners.length : 0
  const avgLossU = losers.length > 0 ? losers.reduce((s, e) => s + e.pnl, 0) / losers.length : 0
  const maxLossStreak = useMemo(() => maxConsecutiveLosses(filtered), [filtered])

  const byTag = useMemo(() => groupBy(filtered, (e) => e.tag || '（无标签）'), [filtered])
  const byDir = useMemo(() => groupBy(filtered, (e) => (e.direction === 'long' ? '做多' : '做空')), [filtered])
  const byTf = useMemo(() => groupBy(filtered, (e) => e.timeframe), [filtered])
  const byBlind = useMemo(() => groupBy(filtered, (e) => (e.blind ? '盲测' : '自由回放')), [filtered])
  const byMarket = useMemo(() => groupBy(filtered, (e) => marketOf(e)), [filtered])
  const bySymbol = useMemo(() => (source === 'real' ? groupBy(filtered, (e) => e.symbol) : []), [filtered, source])
  const byAccount = useMemo(
    () => (source === 'real' ? groupBy(entries, (e) => e.account || '未标账户') : []),
    [entries, source],
  )
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const byBatch = useMemo(
    () => groupBy(scoped, (e) => (e.batch != null ? batchLabel(e.batch) : '未归档')),
    [scoped, batchNames],
  )

  // 记录列表排序：点表头切换（时间/品种/批次/盈亏）；默认 sim=训练先后、real=平仓时间，新的在前
  const [sortKey, setSortKey] = useState<SortKey | null>(returnContext?.sortKey ?? null)
  const [sortAsc, setSortAsc] = useState(returnContext?.sortAsc ?? false)
  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortAsc((v) => !v)
    else {
      setSortKey(k)
      setSortAsc(false)
    }
  }
  const sorted = useMemo(() => {
    let list = [...filtered]
    // 实盘记录表内筛选：只影响记录列表与CSV导出，不影响上方统计卡/分组表
    if (source === 'real') {
      const sym = symbolFilter.trim().toUpperCase()
      if (sym) list = list.filter((e) => e.symbol.toUpperCase().includes(sym))
      if (recDays !== 0) {
        const t0 = Date.now() - recDays * 86_400_000
        list = list.filter((e) => e.exitTs >= t0)
      }
    }
    const fallback = (a: JournalEntry, b: JournalEntry) =>
      source === 'real' ? b.exitTs - a.exitTs : b.savedAt - a.savedAt
    if (!sortKey) return list.sort(fallback)
    const cmp: Record<SortKey, (a: JournalEntry, b: JournalEntry) => number> = {
      time: (a, b) => a.exitTs - b.exitTs,
      symbol: (a, b) => a.symbol.localeCompare(b.symbol),
      batch: (a, b) => (a.batch ?? -1) - (b.batch ?? -1),
      pnl: (a, b) => a.pnl - b.pnl,
    }
    const dir = sortAsc ? 1 : -1
    return list.sort((a, b) => cmp[sortKey](a, b) * dir || fallback(a, b))
  }, [filtered, sortKey, sortAsc, source, symbolFilter, recDays])

  const sortMark = (k: SortKey) => (sortKey === k ? (sortAsc ? ' ▲' : ' ▼') : '')

  const selectedRow = useRef<HTMLTableRowElement>(null)
  const hasSelectedRow = sorted.some((entry) => entry.id === initialTradeId)
  useEffect(() => {
    if (initialTradeId && hasSelectedRow) selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [initialTradeId, hasSelectedRow])

  const openTradeOnChart = (entry: JournalEntry) => {
    recentReviewLists[source] = {
      ids: new Set(sorted.map((row) => row.id)),
      batchFilter, accountFilter, lossOnly, symbolFilter, recDays, recFilterOpen, sortKey, sortAsc,
    }
    onViewTrade(entry, sorted)
  }

  // 展开显示交易计划的记录id
  const [planOpenId, setPlanOpenId] = useState<string | null>(null)

  // 导出当前筛选范围为CSV（带BOM，Excel直接打开不乱码）
  const exportCsv = () => {
    const header = [
      '平仓日期',
      ...(source === 'real' ? ['账户'] : []),
      '市场', '品种', '周期', '方向',
      ...(source === 'real' ? [] : ['标签', '批次']),
      '入场', '出场', '数量', '盈亏U',
      ...(source === 'real' ? [] : ['R']),
      '出场原因', '模式', '交易计划',
      ...(source === 'real' ? ['记录ID','入场毫秒','出场毫秒','复盘状态','入场时间未知','原始盈亏U'] : []),
    ]
    const rows = sorted.map((e) => [
      fmtDate(e.exitTs),
      ...(source === 'real' ? [e.account ?? ''] : []),
      marketOf(e),
      e.symbol,
      e.timeframe,
      e.direction === 'long' ? '多' : '空',
      ...(source === 'real' ? [] : [e.tag ?? '', e.batch != null ? batchLabel(e.batch) : '']),
      e.entry,
      e.exit,
      e.qty,
      e.pnl.toFixed(2),
      ...(source === 'real' ? [] : [e.r.toFixed(2)]),
      e.exitReason,
      e.blind ? '盲测' : '自由回放',
      e.note ?? '',
      ...(source === 'real' ? [e.id,e.entryTimeUnknown?'':e.entryTs,e.exitTs,e.reviewState??'closed',e.entryTimeUnknown?'是':'否',e.pnl] : []),
    ])
    const csv =
      '﻿' +
      [header, ...rows]
        .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
        .join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    a.href = url
    a.download = `交易记录_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }

  return (
    <div className={embedded ? 'stats-view ws-stats sv-embedded' : 'stats-view ws-stats'}>
      <div className="sv-head">
        <h2 className="sv-title">{source === 'real' ? '逐笔交易' : '训练统计'}</h2>
        <div className="sv-actions">
          {archiveMsg && <span className="sv-archive-msg">{archiveMsg}</span>}
          <button
            onClick={exportCsv}
            disabled={sorted.length === 0}
            title="导出当前筛选范围的记录为CSV（Excel可直接打开）"
          >
            导出CSV
          </button>
          {source !== 'real' && (
            <button
              onClick={doArchive}
              disabled={unarchivedCount === 0}
              title="把当前所有未归档记录打包成一个新批次，已归档的不受影响"
            >
              {unarchivedCount > 0 ? `归档（${unarchivedCount} 笔未归档）` : '归档'}
            </button>
          )}
          {source !== 'real' &&
            batchFilter !== 'all' &&
            sorted.length > 0 &&
            (confirmDeleteBatch ? (
              <>
                <span className="sv-confirm-text">删除{deleteBatchLabel}共 {sorted.length} 笔？</span>
                <button className="sv-danger" onClick={doDeleteBatch}>
                  确定删除
                </button>
                <button onClick={() => setConfirmDeleteBatch(false)}>取消</button>
              </>
            ) : (
              <button className="sv-danger" onClick={() => setConfirmDeleteBatch(true)}>
                删除{batchFilter === 'none' ? '未归档' : '该批次'}
              </button>
            ))}
          {source === 'real' &&
            accountFilter !== 'all' &&
            (confirmDeleteAccount ? (
              <>
                <span className="sv-confirm-text">
                  删除「{accountFilter}」全部 {scoped.length} 笔记录？
                </span>
                <button
                  className="sv-danger"
                  onClick={() => {
                    changeEntries(deleteJournalAccount(accountFilter, source))
                    setAccountFilter('all')
                    setConfirmDeleteAccount(false)
                  }}
                >
                  确定删除
                </button>
                <button onClick={() => setConfirmDeleteAccount(false)}>取消</button>
              </>
            ) : (
              <button className="sv-danger" onClick={() => setConfirmDeleteAccount(true)}>
                删除该账户记录
              </button>
            ))}
          {confirmClear ? (
            <>
              <span className="sv-confirm-text">确定清空全部记录？</span>
              <button
                className="sv-danger"
                onClick={() => {
                  changeEntries(clearJournal(source))
                  setConfirmClear(false)
                }}
              >
                确定清空
              </button>
              <button onClick={() => setConfirmClear(false)}>取消</button>
            </>
          ) : (
            <button disabled={entries.length === 0} onClick={() => setConfirmClear(true)}>
              清空记录
            </button>
          )}
          {!embedded && (
            <button className="sv-close" onClick={onClose}>
              返回训练
            </button>
          )}
        </div>
      </div>

      {source === 'real' && accountList.length > 0 && entries.length > 0 && (
        <div className="sv-filter">
          <span className="sv-acc-label" title="一个API账户导入的记录是一个大组，统计与AI复盘都按大组划定范围">
            账户大组
          </span>
          <button
            className={accountFilter === 'all' ? 'chip active' : 'chip'}
            onClick={() => {
              setAccountFilter('all')
              setBatchFilter('all')
            }}
          >
            全部账户
          </button>
          {accountList.map((a) =>
            editingAccount === a ? (
              <input
                key={a}
                className="chip-input"
                autoFocus
                value={accountEditName}
                placeholder={a}
                onChange={(e) => setAccountEditName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveAccountName()
                  if (e.key === 'Escape') setEditingAccount(null)
                }}
                onBlur={saveAccountName}
              />
            ) : (
              <button
                key={a}
                className={accountFilter === a ? 'chip active' : 'chip'}
                onClick={() => {
                  setAccountFilter(a)
                  setBatchFilter('all')
                }}
              >
                {a}
                {accountFilter === a && (
                  <span
                    className="chip-edit-icon"
                    title="改大组名称（该组全部记录的账户名一起改）"
                    onClick={(e) => {
                      e.stopPropagation()
                      setAccountEditName(a === '未标账户' ? '' : a)
                      setEditingAccount(a)
                    }}
                  >
                    ✎
                  </span>
                )}
              </button>
            ),
          )}
        </div>
      )}

      {entries.length > 0 && (
        <div className="sv-filter">
          <button
            className={lossOnly ? 'chip loss active-loss' : 'chip loss'}
            title="只统计未盈利的平仓记录"
            onClick={() => setLossOnly((v) => !v)}
          >
            只看未盈利记录
          </button>
          {source !== 'real' && (
            <>
              <span className="sv-filter-sep" />
              <button className={batchFilter === 'all' ? 'chip active' : 'chip'} onClick={() => setBatchFilter('all')}>
                全部
              </button>
              {unarchivedCount > 0 && (
                <button
                  className={batchFilter === 'none' ? 'chip active' : 'chip'}
                  onClick={() => setBatchFilter('none')}
                >
                  未归档（{unarchivedCount}）
                </button>
              )}
              {batches.map((b) =>
                editingBatch === b ? (
                  <input
                    key={b}
                    className="chip-input"
                    autoFocus
                    value={editName}
                    placeholder={`批次 #${b}`}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveBatchName(b)
                      if (e.key === 'Escape') setEditingBatch(null)
                    }}
                    onBlur={() => saveBatchName(b)}
                  />
                ) : (
                  <button
                    key={b}
                    className={batchFilter === b ? 'chip active' : 'chip'}
                    onClick={() => setBatchFilter(b)}
                  >
                    {batchLabel(b)}
                    {batchFilter === b && (
                      <span
                        className="chip-edit-icon"
                        title="改批次名（清空=恢复默认）"
                        onClick={(e) => {
                          e.stopPropagation()
                          setEditName(batchNames[b] || '')
                          setEditingBatch(b)
                        }}
                      >
                        ✎
                      </span>
                    )}
                  </button>
                ),
              )}
            </>
          )}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="sv-empty">
          {source === 'sim'
            ? '还没有平仓记录。去回放或盲测里做几笔交易，平仓后自动入库。'
            : '还没有实盘记录。请在「计划核对」中导入交易文件。'}
        </div>
      ) : (
        <div className="sv-body">
          {source==='real'&&<p className="rr-metric-note">累计盈亏包含减仓已实现收益；胜率、平均每笔和连亏只统计已结束记录（Bybit 按官方平仓订单）。未完全平仓或开仓信息不全的记录不计入胜率。同步不会自动重新生成已有 AI 报告。</p>}
          <div className="sv-cards">
            <div className="sv-card">
              <div className="sv-card-k">{source==='real'?'已结束记录数':'总笔数'}</div>
              <div className="sv-card-v">{total.n}</div>
            </div>
            <div className="sv-card">
              <div className="sv-card-k">胜率</div>
              <div className="sv-card-v">{total.winRate.toFixed(1)}%</div>
            </div>
            {source === 'real' ? (
              <div className="sv-card">
                <div className="sv-card-k">平均每笔</div>
                <div className={total.sumPnl >= 0 ? 'sv-card-v up' : 'sv-card-v down'}>
                  {fmtPnl(total.avgPnl)}
                </div>
              </div>
            ) : (
              <div className="sv-card">
                <div className="sv-card-k">期望值（平均R）</div>
                <div className={total.avgR >= 0 ? 'sv-card-v up' : 'sv-card-v down'}>{fmtR(total.avgR)}</div>
              </div>
            )}
            <div className="sv-card">
              <div className="sv-card-k">平均盈 / 平均亏</div>
              <div className="sv-card-v">
                {source === 'real' ? (
                  <>
                    <span className="up">{fmtPnl(avgWinU)}</span> / <span className="down">{fmtPnl(avgLossU)}</span>
                  </>
                ) : (
                  <>
                    <span className="up">{fmtR(avgWinR)}</span> / <span className="down">{fmtR(avgLossR)}</span>
                  </>
                )}
              </div>
            </div>
            <div className="sv-card">
              <div className="sv-card-k">累计盈亏</div>
              <div className={total.sumPnl >= 0 ? 'sv-card-v up' : 'sv-card-v down'}>{fmtPnl(total.sumPnl)}</div>
            </div>
            <div className="sv-card">
              <div className="sv-card-k">最大连亏</div>
              <div className="sv-card-v">{maxLossStreak} 笔</div>
            </div>
          </div>

          {source === 'real' ? (
            <div className="sv-group sv-review">
              <div className="sv-group-title sv-review-head">
                🤖 AI复盘
                <span className="sv-review-opts">
                  {([7, 30, 90] as const).map((d) => (
                    <button
                      key={d}
                      className={reviewDays === d ? 'chip active' : 'chip'}
                      onClick={() => setReviewDays(d)}
                    >
                      前{d}天
                    </button>
                  ))}
                  <span className="sv-filter-sep" />
                  <button
                    className={reviewScope === 'btc' ? 'chip active' : 'chip'}
                    onClick={() => setReviewScope('btc')}
                  >
                    只复盘BTC
                  </button>
                  <button
                    className={reviewScope === 'all' ? 'chip active' : 'chip'}
                    onClick={() => setReviewScope('all')}
                  >
                    全面复盘
                  </button>
                </span>
                <button
                  className="sv-review-btn"
                  disabled={reviewLoading || realReviewList.length === 0}
                  onClick={doRealAiReview}
                  title="把该范围的交易记录、统计、同期笔记及所选账户最新持仓快照发给已配置的AI，生成复盘点评；持仓浮盈不计入平仓统计"
                >
                  {reviewLoading
                    ? '分析中…'
                    : `${realReviews[realReviewKey] ? '重新生成' : '生成AI复盘'}（${realReviewList.length}笔）`}
                </button>
                {realReviews[realReviewKey] && (
                  <span className="sv-review-meta">
                    {realReviews[realReviewKey].model} · {fmtDate(realReviews[realReviewKey].createdAt)}
                  </span>
                )}
              </div>
              {reviewErr && <div className="sv-review-err">{reviewErr}</div>}
              {realReviews[realReviewKey] ? (
                <div className="sv-review-text">
                  <Md text={realReviews[realReviewKey].text} />
                </div>
              ) : (
                !reviewLoading &&
                !reviewErr && (
                  <div className="sv-review-empty">
                    {realReviewList.length === 0
                      ? '该范围内没有交易记录：换个时间/品种范围，或在「计划核对」中导入文件。'
                      : '选好范围后点「生成AI复盘」，AI会结合平仓记录、同期笔记和已导入的当前持仓快照逐项点评；持仓浮盈与平仓收益分开。'}
                  </div>
                )
              )}
            </div>
          ) : (
            typeof batchFilter === 'number' && (
              <div className="sv-group sv-review">
                <div className="sv-group-title sv-review-head">
                  🤖 AI复盘 · {batchLabel(batchFilter)}
                  <button
                    className="sv-review-btn"
                    disabled={reviewLoading}
                    onClick={() => doAiReview(batchFilter)}
                    title="把该批次全部交易记录+统计发给AI，生成教练式复盘点评"
                  >
                    {reviewLoading ? '分析中…' : reviews[batchFilter] ? '重新生成' : '生成AI复盘'}
                  </button>
                  {reviews[batchFilter] && (
                    <span className="sv-review-meta">
                      {reviews[batchFilter].model} · {fmtDate(reviews[batchFilter].createdAt)}
                    </span>
                  )}
                </div>
                {reviewErr && <div className="sv-review-err">{reviewErr}</div>}
                {reviews[batchFilter] ? (
                  <div className="sv-review-text">
                    <Md text={reviews[batchFilter].text} />
                  </div>
                ) : (
                  !reviewLoading &&
                  !reviewErr && (
                    <div className="sv-review-empty">
                      还没有这轮的AI复盘。点"生成AI复盘"，AI会按赚钱模式/亏钱模式/纪律检查/改进清单逐项点评。
                    </div>
                  )
                )}
              </div>
            )
          )}

          <div className="sv-groups">
            {source === 'real' ? (
              <>
                <AggTable title="按账户（大组，不受筛选影响）" rows={byAccount} noR />
                <AggTable title="按品种" rows={bySymbol} noR />
                <AggTable title="按方向" rows={byDir} noR />
                <AggTable title="按市场" rows={byMarket} noR />
              </>
            ) : (
              <>
                <AggTable title="按标签" rows={byTag} />
                <AggTable title="按方向" rows={byDir} />
                <AggTable title="按周期" rows={byTf} />
                <AggTable title="按模式" rows={byBlind} />
                <AggTable title="按市场" rows={byMarket} />
              </>
            )}
            {source !== 'real' && batches.length > 0 && (
              <AggTable title="按批次（不受上方筛选影响）" rows={byBatch} />
            )}
          </div>

          <div className="sv-group sv-records">
            <div className="sv-group-title">
              交易记录（{sorted.length}
              {(batchFilter !== 'all' || (source === 'real' && (recDays !== 0 || symbolFilter.trim() !== ''))) &&
                ` / 共${entries.length}`}
              ）
              {source === 'real' && (
                <button
                  className={
                    'sv-rec-filter-toggle' + (recDays !== 0 || symbolFilter.trim() !== '' ? ' filtering' : '')
                  }
                  title="按日期范围/品种筛选记录列表"
                  onClick={() => setRecFilterOpen((v) => !v)}
                >
                  筛选 {recFilterOpen ? '▾' : '▸'}
                </button>
              )}
            </div>
            {source === 'real' && recFilterOpen && (
              <div className="sv-rec-filter">
                <button className={recDays === 0 ? 'chip active' : 'chip'} onClick={() => setRecDays(0)}>
                  全部时间
                </button>
                {([7, 30, 90] as const).map((d) => (
                  <button key={d} className={recDays === d ? 'chip active' : 'chip'} onClick={() => setRecDays(d)}>
                    前{d}天
                  </button>
                ))}
                <span className="sv-filter-sep" />
                <button
                  className={symbolFilter.trim() === '' ? 'chip active' : 'chip'}
                  onClick={() => setSymbolFilter('')}
                >
                  全部品种
                </button>
                {(['BTC', 'ETH', 'SOL'] as const).map((s) => (
                  <button
                    key={s}
                    className={symbolFilter.trim().toUpperCase() === s ? 'chip active' : 'chip'}
                    title={`只看${s}（含 ${s}USDT / ${s}USD_PERP 等）`}
                    onClick={() => setSymbolFilter(s)}
                  >
                    {s}
                  </button>
                ))}
                <input
                  className="chip-input"
                  placeholder="输入品种筛选…"
                  title="模糊匹配品种名，如输入 XAU 只看黄金"
                  value={symbolFilter}
                  onChange={(e) => setSymbolFilter(e.target.value)}
                />
              </div>
            )}
            <div className="sv-list-scroll">
            <table className="sv-list">
              <thead>
                <tr>
                  <th className="sv-sortable" title="点击按时间排序" onClick={() => toggleSort('time')}>
                    日期{sortMark('time')}
                  </th>
                  {source === 'real' ? (
                    <th title="品种筛选在上方：BTC/ETH/SOL或输入匹配">品种</th>
                  ) : (
                    <th className="sv-sortable" title="点击按品种排序" onClick={() => toggleSort('symbol')}>
                      品种{sortMark('symbol')}
                    </th>
                  )}
                  <th>周期</th>
                  <th>方向</th>
                  {source !== 'real' && <th>标签</th>}
                  {source !== 'real' && (
                    <th className="sv-sortable" title="点击按批次排序" onClick={() => toggleSort('batch')}>
                      批次{sortMark('batch')}
                    </th>
                  )}
                  <th>入场→出场</th>
                  {source !== 'real' && <th>R</th>}
                  <th className="sv-sortable" title="点击按盈亏排序" onClick={() => toggleSort('pnl')}>
                    盈亏{sortMark('pnl')}
                  </th>
                  <th>原因</th>
                  <th>计划</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((e) => (
                  <Fragment key={e.id}>
                    <tr ref={e.id === initialTradeId ? selectedRow : undefined} className={e.id === initialTradeId ? 'sv-trade-selected' : undefined}>
                      <td>{fmtDate(e.exitTs)}</td>
                      <td>
                        {displaySymbol(e)}
                        <span
                          className={
                            marketOf(e) === '美股' ? 'sv-mkt stock' : marketOf(e) === 'A股' ? 'sv-mkt cn' : 'sv-mkt'
                          }
                        >
                          {marketOf(e) === '加密' ? '币' : marketOf(e)}
                        </span>
                        {e.blind && <span className="sv-blind-mark">盲</span>}
                      </td>
                      <td>{e.timeframe}</td>
                      <td className={e.direction === 'long' ? 'up' : 'down'}>
                        {e.direction === 'long' ? '多' : '空'}
                      </td>
                      {source !== 'real' && <td>{e.tag || '-'}</td>}
                      {source !== 'real' && (
                        <td>
                          <select
                            className="sv-batch-sel"
                            title="修改这笔交易所属的批次"
                            value={e.batch ?? ''}
                            onChange={(ev) => {
                              const v = ev.target.value
                              changeEntries(setEntryBatch(e.id, v === '' ? null : Number(v), source))
                            }}
                          >
                            <option value="">未归档</option>
                            {batches.map((b) => (
                              <option key={b} value={b}>
                                {batchLabel(b)}
                              </option>
                            ))}
                            {e.batch != null && !batches.includes(e.batch) && (
                              <option value={e.batch}>{batchLabel(e.batch)}</option>
                            )}
                          </select>
                        </td>
                      )}
                      <td>
                        {e.entryTimeUnknown&&e.entry===0?'未知':e.entry.toFixed(guessPricePrecision(e.entry))} → {e.exit.toFixed(guessPricePrecision(e.exit))}
                      </td>
                      {source !== 'real' && <td className={e.r >= 0 ? 'up' : 'down'}>{fmtR(e.r)}</td>}
                      <td className={e.pnl >= 0 ? 'up' : 'down'}>{fmtPnl(e.pnl)}</td>
                      <td>{e.reviewState==='partial'?'部分平仓':e.reviewState==='unknown'?'开仓信息不全':e.reviewState==='settlement'?'平仓订单':e.exitReason}</td>
                      <td>
                        {e.note ? (
                          <button
                            className={planOpenId === e.id ? 'sv-plan-btn open' : 'sv-plan-btn'}
                            onClick={() => setPlanOpenId((cur) => (cur === e.id ? null : e.id))}
                          >
                            📝
                          </button>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td>
                        <div className="sv-trade-actions">
                          <button className="sv-jump" title="查看开仓、加减仓和平仓标记" onClick={() => openTradeOnChart(e)}>看图</button>
                          {noteLinks[e.id] ? (
                            <button className="sv-jump" onClick={() => onOpenNote(noteLinks[e.id])}>看笔记</button>
                          ) : (
                            <button className="sv-jump" onClick={() => onWriteNote(e)}>写复盘</button>
                          )}
                          <button className="sv-del" onClick={() => changeEntries(deleteJournalEntry(e.id, source))}>删除</button>
                        </div>
                      </td>
                    </tr>
                    {planOpenId === e.id && e.note && (
                      <tr key={`${e.id}-plan`} className="sv-plan-row">
                        <td colSpan={source === 'real' ? 9 : 12}>交易计划：{e.note}</td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
