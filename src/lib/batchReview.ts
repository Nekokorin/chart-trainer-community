import { JournalEntry, isSettledReviewEntry } from './journal'
import { activeProfile, loadAiConfig } from './aiConfig'
import { chatCompletion } from './aiClient'
import { loadNotes } from './notes'
import { isExcludedReviewSymbol } from './realReviewPolicy'
import { PositionSnapshot } from './reviewPositions'

/** 批次AI复盘：生成 + 按批次号持久化（localStorage） */

export interface BatchReview {
  text: string
  createdAt: number
  model: string
}

const KEYS = {
  sim: 'chart-trainer-batch-reviews-v1',
  real: 'chart-trainer-real-batch-reviews-v1',
} as const

type ReviewStore = keyof typeof KEYS

export function loadBatchReviews(store: ReviewStore = 'sim'): Record<number, BatchReview> {
  try {
    const raw = localStorage.getItem(KEYS[store])
    if (!raw) return {}
    const map = JSON.parse(raw)
    return map && typeof map === 'object' ? map : {}
  } catch {
    return {}
  }
}

export function saveBatchReview(
  batch: number,
  review: BatchReview,
  store: ReviewStore = 'sim',
): Record<number, BatchReview> {
  const map = loadBatchReviews(store)
  map[batch] = review
  localStorage.setItem(KEYS[store], JSON.stringify(map))
  return { ...map }
}

export function removeBatchReview(batch: number, store: ReviewStore = 'sim'): Record<number, BatchReview> {
  const map = loadBatchReviews(store)
  delete map[batch]
  localStorage.setItem(KEYS[store], JSON.stringify(map))
  return { ...map }
}

// ---- 实盘AI复盘存储（v2）：不再按批次，按「账户大组|时间范围|内容范围」键持久化 ----

const REAL_REVIEWS_KEY = 'chart-trainer-real-reviews-v2'

export function loadRealReviews(): Record<string, BatchReview> {
  try {
    const raw = localStorage.getItem(REAL_REVIEWS_KEY)
    if (!raw) return {}
    const map = JSON.parse(raw)
    return map && typeof map === 'object' ? map : {}
  } catch {
    return {}
  }
}

export function saveRealReview(key: string, review: BatchReview): Record<string, BatchReview> {
  const map = loadRealReviews()
  map[key] = review
  localStorage.setItem(REAL_REVIEWS_KEY, JSON.stringify(map))
  return { ...map }
}

const SYSTEM = `你是一位严格的交易教练，精通威科夫方法、风险管理与交易心理。用户在K线回放训练器（含盲测模式）里完成了一轮模拟交易训练，下面是这一轮的全部平仓记录与统计。请做一次深度复盘。

要求：
1. 用数据说话：每个判断都引用具体记录（用序号#n）或统计数字佐证，不空谈
2. 直言不讳指出问题，不奉承；同时指出真实存在的优势，让用户知道该保留什么
3. 记录按训练先后排序，注意行为序列（比如连亏之后的下一笔是否变形：仓位突增、止损变宽、报复性交易）
4. R = 盈亏/开仓初始风险，是核心度量；盈亏U受仓位大小影响仅供参考
5. 交易计划为空或敷衍本身就是纪律问题

输出结构（markdown标题）：
## 总体评价
两三句给这轮训练定性。
## 赚钱的模式
哪些标签/方向/周期/市场在稳定贡献，证据。
## 亏钱的模式
亏损集中在哪，是否同一个错误在重复。
## 纪律检查
止损执行、盈亏比结构、连亏后的行为变化、交易计划质量与执行一致性。
## 改进清单
3-5条具体可执行的行动项，下一轮训练直接照做。

纯中文文字输出，不要输出JSON或代码块。`

function fmtDate(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function pct(part: number, total: number): string {
  return total > 0 ? `${((part / total) * 100).toFixed(0)}%` : '-'
}

function groupLine(list: JournalEntry[], keyFn: (e: JournalEntry) => string): string {
  const map = new Map<string, JournalEntry[]>()
  for (const e of list) {
    const k = keyFn(e)
    const arr = map.get(k)
    if (arr) arr.push(e)
    else map.set(k, [e])
  }
  return [...map.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([k, v]) => {
      const wins = v.filter((e) => e.pnl > 0).length
      const sumR = v.reduce((s, e) => s + e.r, 0)
      return `${k}: ${v.length}笔 胜率${pct(wins, v.length)} 累计${sumR >= 0 ? '+' : ''}${sumR.toFixed(2)}R`
    })
    .join('；')
}

const marketOf = (e: JournalEntry) =>
  e.symbol.startsWith('US:') ? '美股' : e.symbol.startsWith('CN:') ? 'A股' : '加密'

/** 单笔明细行数量上限（防止超长批次撑爆上下文） */
const MAX_DETAIL = 120

export function buildReviewMessages(
  label: string,
  list: JournalEntry[],
): { role: 'system' | 'user'; content: string }[] {
  // 按真实保存时间排序 = 训练先后顺序（盲测各轮的行情时间互不相关，不能用行情时间排）
  const ordered = [...list].sort((a, b) => a.savedAt - b.savedAt)
  const n = ordered.length
  const wins = ordered.filter((e) => e.pnl > 0)
  const sumR = ordered.reduce((s, e) => s + e.r, 0)
  const sumPnl = ordered.reduce((s, e) => s + e.pnl, 0)
  const avgWinR = wins.length > 0 ? wins.reduce((s, e) => s + e.r, 0) / wins.length : 0
  const losers = ordered.filter((e) => e.pnl <= 0)
  const avgLossR = losers.length > 0 ? losers.reduce((s, e) => s + e.r, 0) / losers.length : 0

  const detail = ordered.slice(-MAX_DETAIL)
  const skipped = n - detail.length
  const lines = detail.map((e, i) => {
    const idx = skipped + i + 1
    const note = (e.note ?? '').replace(/\s+/g, ' ').slice(0, 120)
    return `#${idx} ${fmtDate(e.exitTs)} ${e.symbol} ${e.timeframe} ${e.direction === 'long' ? '多' : '空'}${
      e.blind ? ' 盲测' : ''
    }${e.tag ? ` 标签:${e.tag}` : ''} 入${e.entry}→出${e.exit} ${e.r >= 0 ? '+' : ''}${e.r.toFixed(2)}R ${
      e.pnl >= 0 ? '+' : ''
    }${e.pnl.toFixed(1)}U ${e.exitReason}${note ? ` 计划:${note}` : ' 计划:（未填写）'}`
  })

  const user = `训练批次：${label}（共${n}笔平仓记录）

总体统计：
- 胜率 ${pct(wins.length, n)}（${wins.length}/${n}）
- 累计 ${sumR >= 0 ? '+' : ''}${sumR.toFixed(2)}R / ${sumPnl >= 0 ? '+' : ''}${sumPnl.toFixed(1)}U
- 期望值（平均R）${(sumR / Math.max(1, n)).toFixed(2)}R；平均盈 ${avgWinR >= 0 ? '+' : ''}${avgWinR.toFixed(
    2,
  )}R / 平均亏 ${avgLossR.toFixed(2)}R

分组统计：
- 按标签：${groupLine(ordered, (e) => e.tag || '（无标签）')}
- 按方向：${groupLine(ordered, (e) => (e.direction === 'long' ? '做多' : '做空'))}
- 按周期：${groupLine(ordered, (e) => e.timeframe)}
- 按模式：${groupLine(ordered, (e) => (e.blind ? '盲测' : '自由回放'))}
- 按市场：${groupLine(ordered, (e) => marketOf(e))}

逐笔记录（按训练先后排序${skipped > 0 ? `，前${skipped}笔已省略只保留统计` : ''}）：
${lines.join('\n')}

请按要求输出复盘。`
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: user },
  ]
}

// ---- 实盘复盘：记录从交易所导入，无交易计划/无R值，从点位与持仓行为判断，并对照同期交易笔记 ----

const SYSTEM_REAL = `你是一位严格的交易教练，精通威科夫方法、风险管理与交易心理。下面是用户从文件导入的已实现交易记录，可能包含未完全平仓的减仓记录、官方平仓订单或仓位汇总。严格遵守各条记录的状态；开仓时间或价格未知时不得推断。**没有预设止损和交易计划，也没有R值**，不要引用这些不存在的数据，改从以下线索判断：
1. 入场/出场点位质量：结合品种、方向、入出场价位与行情时间推断买卖点好坏
2. 持仓行为：持仓时长与盈亏的关系（盈利单是否拿得住、亏损单是否扛太久）、加减仓次数与节奏（成交链里开/加/减/平的结构）
3. 若附有同期交易笔记（用户当时的想法/判断/计划），把笔记与实际操作对照：想的和做的是否一致，哪些操作偏离了自己当时的判断
4. 盈亏U为核心度量，注意名义大小差异带来的偏差；记录按平仓时间排序，注意行为序列（连亏后下一笔是否变形：频率骤增、持仓变短、金额突增）

要求：用数据说话，每个判断引用具体记录（#n）或统计数字；直言不讳，不奉承；同时指出真实优势。

评判基准（先定性、再挑刺，防止误判）：
- 总体评价必须先用盈亏比（总盈/总亏）、期望值、最大单笔亏损占比等硬指标客观定性整体绩效，好就是好、差就是差，再谈问题；问题的篇幅与其实际损失金额成比例，不要把小额亏损放大成主旋律
- 「盈利单持仓久、亏损单砍得快」是趋势交易的正确形态，严禁当成缺陷；一笔大赢家覆盖一串小止损也是趋势策略的正常盈利结构，不要用「扣掉最大盈利单」的算法否定整体
- 若某笔大额盈利与同期笔记中的判断/计划一致，应认定为计划内执行，没有证据不得定性为「运气」
- 只根据提供的数据下判断：没给成交量就不要断言「没有缩量信号」，没给的信息一律不推断、不虚构

输出结构（markdown标题）：
## 总体评价
两三句给这批实盘交易定性：先报盈亏比/期望值等硬指标，再给结论。
## 赚钱的模式
哪些品种/方向/行为在稳定贡献，证据。
## 亏钱的模式
亏损集中在哪，是否同一个错误在重复。
## 持仓行为检查
盈利单持仓时长 vs 亏损单持仓时长、加减仓习惯、连亏后的行为变化。
## 笔记对照（知行合一）
当时的想法与实际操作是否一致；没有笔记则指出哪些时段缺少记录、建议补上。
## 改进清单
3-5条具体可执行的行动项。

纯中文文字输出，不要输出JSON或代码块。`

function fmtDateTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fmtHold(ms: number): string {
  const m = Math.round(ms / 60_000)
  if (m < 60) return `${m}分`
  const h = ms / 3_600_000
  if (h < 48) return `${h.toFixed(1)}时`
  return `${(h / 24).toFixed(1)}天`
}

/** 分组统计行（实盘版：无R值，按盈亏U汇总） */
function groupLineU(list: JournalEntry[], keyFn: (e: JournalEntry) => string): string {
  const map = new Map<string, JournalEntry[]>()
  for (const e of list) {
    const k = keyFn(e)
    const arr = map.get(k)
    if (arr) arr.push(e)
    else map.set(k, [e])
  }
  return [...map.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([k, v]) => {
      const wins = v.filter((e) => e.pnl > 0).length
      const sum = v.reduce((s, e) => s + e.pnl, 0)
      return `${k}: ${v.length}笔 胜率${pct(wins, v.length)} 累计${sum >= 0 ? '+' : ''}${sum.toFixed(1)}U`
    })
    .join('；')
}

/** 成交链摘要：开1加2减1平1 */
function execSummary(e: JournalEntry): string {
  if (!e.executions || e.executions.length === 0) return ''
  const cnt = new Map<string, number>()
  for (const x of e.executions) cnt.set(x.kind, (cnt.get(x.kind) ?? 0) + 1)
  return ['开仓', '加仓', '减仓', '平仓']
    .filter((k) => cnt.has(k))
    .map((k) => `${k[0]}${cnt.get(k)}`)
    .join('')
}

/** 批次时间段前后3天内的交易笔记（AI对照知行合一用） */
const NOTE_MARGIN = 3 * 86_400_000
const MAX_NOTES = 30

export async function buildRealReviewMessages(
  label: string,
  list: JournalEntry[],
  positions: PositionSnapshot[] = [],
): Promise<{ role: 'system' | 'user'; content: string }[]> {
  // 实盘按真实平仓时间排序（同一市场时间轴，与训练批次不同）
  const ordered = list.filter(e => !isExcludedReviewSymbol(e.symbol)).sort((a, b) => a.exitTs - b.exitTs)
  const n = ordered.length
  const settled = ordered.filter(isSettledReviewEntry)
  const wins = settled.filter((e) => e.pnl > 0)
  const losers = settled.filter((e) => e.pnl <= 0)
  const sumPnl = ordered.reduce((s, e) => s + e.pnl, 0)
  const winSum = wins.reduce((s, e) => s + e.pnl, 0)
  const lossSum = losers.reduce((s, e) => s + e.pnl, 0)
  const avgWin = wins.length > 0 ? winSum / wins.length : 0
  const avgLoss = losers.length > 0 ? lossSum / losers.length : 0
  const holdOf = (e: JournalEntry) => Math.max(0, e.exitTs - e.entryTs)
  const avgHold = (arr: JournalEntry[]) => {
    const known=arr.filter(e=>!e.entryTimeUnknown)
    return known.length > 0 ? fmtHold(known.reduce((s, e) => s + holdOf(e), 0) / known.length) : '未知'
  }

  const detail = ordered.slice(-MAX_DETAIL)
  const skipped = n - detail.length
  const lines = detail.map((e, i) => {
    const idx = skipped + i + 1
    const chain = execSummary(e)
    return `#${idx} ${fmtDateTime(e.exitTs)} ${e.symbol} ${e.direction === 'long' ? '多' : '空'} 入${e.entry}→出${
      e.exit
    } ${e.pnl >= 0 ? '+' : ''}${e.pnl.toFixed(1)}U 持仓${e.entryTimeUnknown?'时长未知':fmtHold(holdOf(e))} [${e.reviewState==='partial'?'部分平仓，仅统计已实现部分':e.reviewState==='unknown'?'开仓信息不全':e.reviewState==='settlement'?'平仓订单，不能推断整仓结束':'已平仓'}]${chain ? ` 链:${chain}` : ''}`
  })

  // 同期交易笔记：批次时间段前后3天
  let noteBlock = '（该时间段没有交易笔记）'
  try {
    const t0 = Math.min(...ordered.map((e) => e.entryTs)) - NOTE_MARGIN
    const t1 = Math.max(...ordered.map((e) => e.exitTs)) + NOTE_MARGIN
    const notes = (await loadNotes())
      .filter((nt) => !nt.trainingLink && nt.marketTs >= t0 && nt.marketTs <= t1 && !isExcludedReviewSymbol(nt.symbol))
      .sort((a, b) => a.marketTs - b.marketTs)
      .slice(-MAX_NOTES)
    if (notes.length > 0) {
      noteBlock = notes
        .map((nt) => {
          const body = nt.body.replace(/\s+/g, ' ').slice(0, 200)
          return `- ${fmtDateTime(nt.marketTs)}${nt.symbol ? ` ${nt.symbol}` : ''}【${nt.source}】${nt.title}${
            body ? `：${body}` : ''
          }`
        })
        .join('\n')
    }
  } catch {
    noteBlock = '（笔记读取失败，跳过）'
  }

  const openPositions = positions.map(snapshot => {
    const rows = snapshot.positions.filter(p => !isExcludedReviewSymbol(p.symbol))
    return `账户 ${snapshot.accountName}，${snapshot.source} 持仓快照 ${fmtDateTime(snapshot.capturedAt)}（非实时推送）：\n${rows.length ? rows.slice(0, 100).map(p => `${p.symbol} ${p.side === 'long' ? '多' : '空'} ${p.quantity} ${p.quantityUnit}，入场 ${p.entryPrice}，标记价 ${p.markPrice ?? '未知'}，未实现盈亏 ${p.unrealizedPnl ?? '未知'} ${p.pnlCurrency}，杠杆 ${p.leverage ?? '未知'}，强平价 ${p.liquidationPrice ?? '未知'}，止损 ${p.stopLoss ?? '未知'}，止盈 ${p.takeProfit ?? '未知'}`).join('\n') : '快照无纳入复盘的持仓'}${rows.length > 100 ? '\n持仓过多，仅列前100项。' : ''}`
  }).join('\n\n') || '未导入当前账户的持仓快照；不能推断空仓。'

  const user = `实盘复盘范围：${label}（共${n}笔已实现记录，由用户手动导入）

总体统计：
- 胜率 ${pct(wins.length, settled.length)}（${wins.length}/${settled.length}），仅已结束记录；部分平仓/开仓信息不全不计入胜率，Bybit 以平仓订单为单位。
- 累计盈亏 ${sumPnl >= 0 ? '+' : ''}${sumPnl.toFixed(1)}U；总盈 +${winSum.toFixed(1)}U / 总亏 ${lossSum.toFixed(1)}U（盈亏比 ${
    lossSum !== 0 ? (winSum / -lossSum).toFixed(2) : '-'
  }）
- 平均盈 +${avgWin.toFixed(1)}U / 平均亏 ${avgLoss.toFixed(1)}U
- 平均持仓：盈利单 ${avgHold(wins)} / 亏损单 ${avgHold(losers)}

已结束记录分组统计（累计盈亏另含部分平仓已实现收益，不含未实现浮盈）：
- 按品种：${groupLineU(settled, (e) => e.symbol)}
- 按方向：${groupLineU(settled, (e) => (e.direction === 'long' ? '做多' : '做空'))}

逐笔记录（按平仓时间排序${skipped > 0 ? `，前${skipped}笔已省略只保留统计` : ''}；链=成交链，如 开1加2减1平1）：
${lines.join('\n')}

同期交易笔记（行情时间为准，含批次前后3天）：
${noteBlock}

当前持仓快照（与已平仓统计分开；未实现盈亏不可计入历史胜率/收益，不同币种不可相加；注意快照时间）：
${openPositions}

请按要求输出复盘。`
  return [
    { role: 'system', content: SYSTEM_REAL },
    { role: 'user', content: user },
  ]
}

export async function generateBatchReview(
  label: string,
  list: JournalEntry[],
  mode: 'sim' | 'real' = 'sim',
  positions: PositionSnapshot[] = [],
): Promise<BatchReview> {
  if (mode === 'real') list = list.filter(e => !isExcludedReviewSymbol(e.symbol))
  if (list.length === 0) throw new Error('该范围内没有交易记录')
  const profile = activeProfile(loadAiConfig())
  if (!profile) throw new Error('未配置AI模型：到 🤖AI → ⚙设置 里添加档案并填写API Key')
  const messages = mode === 'real' ? await buildRealReviewMessages(label, list, positions) : buildReviewMessages(label, list)
  const text = await chatCompletion(profile, messages)
  return { text, createdAt: Date.now(), model: profile.model }
}
