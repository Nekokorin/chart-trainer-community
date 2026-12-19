import { TradeNote } from './notes'
import { activeProfile, loadAiConfig } from './aiConfig'
import { chatCompletion } from './aiClient'

/** 笔记点位上图：AI从笔记正文提取价格点位+时间重点，画到K线图。
 *  结果按 笔记id+updatedTs 缓存（localStorage），正文没改不重复调用。 */

export interface NoteLevelMark {
  symbol?: string
  label: string
  kind?: 'entry' | 'stop' | 'target' | 'support' | 'resistance' | 'other'
  /** 重要度：1=当下操作价位 2=关键结构位 3=次要参考（图上默认只显示1和2；旧缓存无此字段按2处理） */
  importance?: 1 | 2 | 3
  /** 单一价位 */
  price?: number
  /** 区间价位（与price二选一） */
  low?: number
  high?: number
}

export interface NoteTimeMark {
  label: string
  ts: number
  /** 时间窗结束（单日则无） */
  endTs?: number
}

export interface NoteChartMarks {
  levels: NoteLevelMark[]
  times: NoteTimeMark[]
}

/** kind → 线色（与图内多空/计划配色一致：入场青、止损红、目标金、支撑绿、阻力橙） */
export function levelColor(kind?: string): string {
  switch (kind) {
    case 'entry': return '#4dd0e1'
    case 'stop': return '#ef5350'
    case 'target': return '#e8b339'
    case 'support': return '#26a69a'
    case 'resistance': return '#ff9800'
    default: return '#9e9e9e'
  }
}

export const TIME_MARK_COLOR = '#ab47bc'

/** 近邻聚簇去冗：当日多条笔记合并后常出现挤在一起的近似点位，
 *  价位线相隔≤0.3%只留重要度最高的一条；区间带重叠超60%只留一条。 */
export function condenseNoteLevels(levels: NoteLevelMark[]): NoteLevelMark[] {
  const imp = (l: NoteLevelMark) => l.importance ?? 2
  const lines = levels.filter((l) => l.price != null).sort((a, b) => a.price! - b.price!)
  const kept: NoteLevelMark[] = []
  let cluster: NoteLevelMark[] = []
  const flush = () => {
    if (cluster.length > 0) {
      kept.push(cluster.reduce((best, x) => (imp(x) < imp(best) ? x : best)))
      cluster = []
    }
  }
  for (const l of lines) {
    if (cluster.length > 0 && (l.price! - cluster[0].price!) / cluster[0].price! > 0.003) flush()
    cluster.push(l)
  }
  flush()
  const bands: NoteLevelMark[] = []
  for (const b of levels.filter((l) => l.price == null)) {
    const overlapIdx = bands.findIndex((k) => {
      const inter = Math.min(k.high!, b.high!) - Math.max(k.low!, b.low!)
      return inter > 0 && inter / Math.min(k.high! - k.low!, b.high! - b.low!) > 0.6
    })
    if (overlapIdx < 0) bands.push(b)
    else if (imp(b) < imp(bands[overlapIdx])) bands[overlapIdx] = b
  }
  return [...bands, ...kept]
}

/** 点位品种与当前图表品种是否匹配（BTC 命中 BTCUSDT/BTCUSD_PERP；无symbol=不确定，默认显示） */
export function noteSymbolMatches(levelSym: string | undefined, chartSym: string): boolean {
  if (!levelSym) return true
  const base = (s: string) =>
    s.toUpperCase().replace(/(USDT|USD_PERP|USDC|USD|BUSD)$/, '')
  const a = base(levelSym)
  const b = base(chartSym)
  return a === b || a.startsWith(b) || b.startsWith(a)
}

// ---- 缓存 ----

// v2：2026-08-01 加importance重要度分级，升版本号作废全部旧缓存（旧结果无分级、全部/仅核心切换无效）
const CACHE_KEY = 'chart-trainer-note-chart-marks-v2'

interface CacheEntry {
  updatedTs: number
  marks: NoteChartMarks
}

function loadCache(): Record<string, CacheEntry> {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const map = JSON.parse(raw)
    return map && typeof map === 'object' ? map : {}
  } catch {
    return {}
  }
}

function saveCache(map: Record<string, CacheEntry>) {
  // 只留最近100条，防止无限膨胀
  const keys = Object.keys(map)
  if (keys.length > 100) {
    for (const k of keys.slice(0, keys.length - 100)) delete map[k]
  }
  localStorage.setItem(CACHE_KEY, JSON.stringify(map))
}

// ---- AI 提取 ----

const fmtDay = (ts: number) => {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function buildMessages(note: TradeNote): { role: 'system' | 'user'; content: string }[] {
  const day = fmtDay(note.marketTs)
  const sys = `你是交易笔记解析器：从一条交易笔记里提取①价格点位②时间重点，用于画在K线图上辅助交易者对照行情。只输出一个JSON对象，不要任何解释文字、不要markdown代码块。

提取规则：
1. 只提取对当下交易决策有效的内容：挂单价、止损价、止盈/目标价、加减仓触发价、支撑/阻力/关键验证位、计划中的买卖区间。以下不要提取：历史行情引用（如"2月低点$60k"）、一年以上的远期目标、纯背景举例的价位、盈亏金额（U/％）
2. 每个点位标注品种symbol，币安风格大写（BTCUSDT/ETHUSDT/SOLUSDT/BNBUSDT/XAUUSDT…；纳指=US:NDX、标普=US:SPX）。一条笔记可能混多个品种，务必按上下文归属，不确定就不填
3. 单一价位用price；区间用low+high；"$65,2xx"这类掩码数字=区间（65200~65299）；"6.5万"=65000、"61.5k"=61500、"7w"=70000
4. label用≤10个汉字说明该点位含义（如"计划入场""止损""支撑区"）
5. kind取值：entry(入场/挂单/加仓)、stop(止损/保护/减仓线)、target(止盈/目标)、support(支撑/需求)、resistance(阻力/供应)、other
6. importance重要度（必填）：1=当下就要执行或防守的操作价位（挂单/止损/止盈/加减仓触发价），最多6个；2=关键结构位（主要支撑/压力/介入区/验证位）；3=次要参考（顺带提到、不直接影响本次操作的点位）。**1和2合计最多8个**——点位多的长笔记必须把其余降为3，图上默认只画1和2，拿不准就往低标（标3），宁缺勿滥
7. 时间重点：计划里的具体日期或时间窗（数据日、时间止损、预期启动/做多窗口等），换算成具体日期；"8月中旬"这类模糊表述给区间date+endDate；单日只填date。这条笔记的行情时间是${day}，相对时间以此为基准；过去的日期不要提取
8. 数量上限：levels最多12个、times最多6个，超出时保留对交易最重要的；levels按importance从1到3排序输出

输出格式（严格JSON）：
{"levels":[{"symbol":"BTCUSDT","label":"示例支撑区","kind":"support","importance":2,"low":100,"high":105}],"times":[]}
没有可提取内容时输出 {"levels":[],"times":[]}`
  const user = `笔记（来源:${note.source}${note.channel ? '/' + note.channel : ''}，行情时间:${day}，主品种:${note.symbol || '未标'}，标题:${note.title}）：

${note.body || '（无正文）'}`
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user },
  ]
}

/** 从模型回复中扒出JSON并校验成 NoteChartMarks */
function parseMarks(reply: string): NoteChartMarks {
  const fence = reply.match(/```(?:json)?\s*([\s\S]*?)```/)
  let text = fence ? fence[1] : reply
  const i0 = text.indexOf('{')
  const i1 = text.lastIndexOf('}')
  if (i0 < 0 || i1 <= i0) throw new Error('AI没有返回JSON，请重试')
  text = text.slice(i0, i1 + 1)
  let obj: { levels?: unknown; times?: unknown }
  try {
    obj = JSON.parse(text)
  } catch {
    throw new Error('AI返回的JSON无法解析，请重试')
  }
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && isFinite(v) && v > 0 ? v : undefined
  const levels: NoteLevelMark[] = []
  if (Array.isArray(obj.levels)) {
    for (const raw of obj.levels.slice(0, 16)) {
      if (!raw || typeof raw !== 'object') continue
      const x = raw as Record<string, unknown>
      const price = num(x.price)
      let low = num(x.low)
      let high = num(x.high)
      if (low != null && high != null && low > high) [low, high] = [high, low]
      if (price == null && (low == null || high == null)) continue
      const imp = x.importance
      levels.push({
        symbol: typeof x.symbol === 'string' ? x.symbol.toUpperCase() : undefined,
        label: typeof x.label === 'string' && x.label ? x.label.slice(0, 16) : '点位',
        kind: (['entry', 'stop', 'target', 'support', 'resistance', 'other'] as const).find((k) => k === x.kind),
        importance: imp === 1 || imp === 2 || imp === 3 ? imp : undefined,
        price,
        low: price == null ? low : undefined,
        high: price == null ? high : undefined,
      })
    }
  }
  const parseDay = (v: unknown): number | undefined => {
    if (typeof v !== 'string') return undefined
    const t = new Date(`${v}T00:00:00`).getTime()
    return isFinite(t) ? t : undefined
  }
  const times: NoteTimeMark[] = []
  if (Array.isArray(obj.times)) {
    for (const raw of obj.times.slice(0, 8)) {
      if (!raw || typeof raw !== 'object') continue
      const x = raw as Record<string, unknown>
      const ts = parseDay(x.date)
      if (ts == null) continue
      const endTs = parseDay(x.endDate)
      times.push({
        label: typeof x.label === 'string' && x.label ? x.label.slice(0, 16) : '时间点',
        ts,
        endTs: endTs != null && endTs > ts ? endTs : undefined,
      })
    }
  }
  return { levels, times }
}

/** 提取笔记点位（带缓存）。force=true 跳过缓存重新提取 */
export async function extractNoteChartMarks(note: TradeNote, force = false): Promise<NoteChartMarks> {
  const cache = loadCache()
  const hit = cache[note.id]
  if (!force && hit && hit.updatedTs === note.updatedTs) return hit.marks
  const profile = activeProfile(loadAiConfig())
  if (!profile) throw new Error('未配置AI模型：到 🤖AI → ⚙设置 里添加档案并填写API Key')
  const reply = await chatCompletion(profile, buildMessages(note))
  const marks = parseMarks(reply)
  delete cache[note.id]
  cache[note.id] = { updatedTs: note.updatedTs, marks }
  saveCache(cache)
  return marks
}
