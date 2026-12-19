/** 交易笔记：时间点+重点为标题，文字+粘贴图片，可记自己或其他交易员的复盘。
 *  存储在主进程 userData/notes/（index.json + images/*.png），开发版与发行版分别保存。
 *  tradeIds 字段预留给「交易↔笔记」关联（复盘时图上同屏显示）。 */

export interface TradeNote {
  id: string
  /** 行情时间：笔记针对的市场时间点（不是创建时间，可回填过去） */
  marketTs: number
  createdTs: number
  updatedTs: number
  /** 重点：一句话标题 */
  title: string
  /** 正文 Markdown */
  body: string
  /** 粘贴的图片文件名（userData/notes/images/） */
  images: string[]
  /** 记录者或观点来源 */
  source: string
  /** 同一来源的不同渠道 */
  channel?: string
  /** 关联品种（币安风格或 US:/CN: 前缀），逗号分隔可多个，选填 */
  symbol?: string
  /** 关联周期，选填 */
  timeframe?: string
  tags: string[]
  /** 关联的交易记录id（JournalEntry.id），复盘联动用 */
  tradeIds: string[]
  /** 可选的导入去重标识 */
  importKey?: string
  trainingLink?: {round?:string;report?:string}
}

/** 常用来源候选（datalist 联想，随历史笔记扩充） */
export const PRESET_SOURCES = ['我', '研报', '观察']

/** 常用渠道候选（编辑时下拉，随历史笔记扩充） */
export const PRESET_CHANNELS = ['文章', '直播', '课程']

/** 来源配色：'我'保持高亮样式；预置来源固定色相，其余按名字哈希取色，同名恒同色 */
const SOURCE_HUES: Record<string, number> = { 研报: 205, 观察: 28 }

export function sourceHue(source: string): number {
  if (source in SOURCE_HUES) return SOURCE_HUES[source]
  let h = 0
  for (let i = 0; i < source.length; i++) h = (h * 31 + source.charCodeAt(i)) >>> 0
  return Math.round((h * 137.508) % 360)
}

/** nv-badge 的内联配色（'我'返回undefined，沿用 .me 高亮样式） */
export const sourceBadgeStyle = (source: string) =>
  source === '我'
    ? undefined
    : { background: `hsla(${sourceHue(source)}, 60%, 58%, 0.16)`, color: `hsl(${sourceHue(source)}, 65%, 70%)` }

/** 来源筛选chip前的小圆点颜色 */
export const sourceDotColor = (source: string) =>
  source === '我' ? 'var(--accent)' : `hsl(${sourceHue(source)}, 65%, 60%)`

/** 品种字段解析：逗号/中文逗号/顿号/空格分隔的多品种 → 大写去重数组 */
export function splitSymbols(s?: string | null): string[] {
  if (!s) return []
  return [...new Set(s.split(/[,，、\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean))]
}

export const newNoteId = () =>
  `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export function emptyNote(): TradeNote {
  const now = Date.now()
  return {
    id: newNoteId(),
    marketTs: now,
    createdTs: now,
    updatedTs: now,
    title: '',
    body: '',
    images: [],
    source: '我',
    channel: '',
    symbol: '',
    timeframe: '',
    tags: [],
    tradeIds: [],
  }
}

const native = () => window.trainerNative

export const notesAvailable = () => !!native()?.notesList

export async function loadNotes(): Promise<TradeNote[]> {
  const list = ((await native()?.notesList?.()) ?? []) as TradeNote[]
  return list
    .filter((n) => n && typeof n.id === 'string')
    .map((n) => ({ ...emptyNote(), ...n })) // 补齐老数据缺的字段
    .sort((a, b) => b.marketTs - a.marketTs)
}

export async function saveNote(note: TradeNote): Promise<void> {
  await native()?.notesSave?.({ ...note, updatedTs: Date.now() })
}

export async function deleteNote(id: string): Promise<void> {
  await native()?.notesDelete?.(id)
}

/** 粘贴的图片 File → 存盘，返回文件名 */
export async function saveImage(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer()
  let bin = ''
  const bytes = new Uint8Array(buf)
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  const name = await native()?.notesImageSave?.(btoa(bin))
  if (!name) throw new Error('图片保存失败')
  return name
}

export async function readImage(name: string): Promise<string> {
  const url = await native()?.notesImageRead?.(name)
  if (!url) throw new Error('图片读取失败')
  return url
}

/** 按自然日分组（行情时间），组内保持传入顺序 */
export function groupByDay(notes: TradeNote[]): { day: string; items: TradeNote[] }[] {
  const groups: { day: string; items: TradeNote[] }[] = []
  for (const n of notes) {
    const d = new Date(n.marketTs)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.items.push(n)
    else groups.push({ day, items: [n] })
  }
  return groups
}

export const fmtTime = (ts: number) => {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export const fmtFull = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${fmtTime(ts)}`
}

/** datetime-local 输入框值 ↔ 时间戳 */
export const tsToInputValue = (ts: number) => {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export const inputValueToTs = (v: string) => {
  const t = new Date(v).getTime()
  return isFinite(t) ? t : Date.now()
}
