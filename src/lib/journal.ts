import { ClosedTrade } from './trading'
import { isExcludedReviewSymbol } from './realReviewPolicy'

/** 持久化的交易记录：每笔平仓自动入库（localStorage，Electron下随应用数据长期保存）。
 *  双存储：sim=模拟训练（回放/盲测），real=实盘交易（从文件导入），统计页可切换 */
export interface JournalEntry extends ClosedTrade {
  id: string
  symbol: string
  timeframe: string
  blind: boolean
  savedAt: number
  /** 归档批次号；null/undefined = 未归档。归档过的记录不会进入下一次归档 */
  batch?: number | null
  /** 实盘：导入来源账户名（按导入文件分组） */
  account?: string
  accountId?: string
  /** 统一同步的稳定标识；手动笔记、标签、批次与原 id 保留。 */
  syncKey?: string
  reviewState?: 'closed' | 'partial' | 'unknown' | 'settlement'
  realizedEvents?: { ts: number; pnl: number }[]
  entryTimeUnknown?: boolean
}

export type JournalStore = 'sim' | 'real'
export const isSettledReviewEntry = (e: JournalEntry) => e.reviewState !== 'partial' && e.reviewState !== 'unknown'

const KEYS: Record<JournalStore, string> = {
  sim: 'chart-trainer-journal-v1',
  real: 'chart-trainer-real-journal-v1',
}

const NAME_KEYS: Record<JournalStore, string> = {
  sim: 'chart-trainer-batch-names-v1',
  real: 'chart-trainer-real-batch-names-v1',
}

export function loadJournal(store: JournalStore = 'sim'): JournalEntry[] {
  try {
    const raw = localStorage.getItem(KEYS[store])
    if (!raw) return []
    const list = JSON.parse(raw)
    return Array.isArray(list) ? (store === 'real' ? list.filter(e => !isExcludedReviewSymbol(e.symbol)) : list) : []
  } catch {
    return []
  }
}

function save(list: JournalEntry[], store: JournalStore) {
  localStorage.setItem(KEYS[store], JSON.stringify(store === 'real' ? list.filter(e => !isExcludedReviewSymbol(e.symbol)) : list))
}

/** 同步在所有校验成功后提交完整列表；不改变模拟盘。 */
export function saveRealJournal(list: JournalEntry[]) { save(list, 'real') }

export function appendJournal(entries: JournalEntry[], store: JournalStore = 'sim'): JournalEntry[] {
  const list = [...loadJournal(store), ...entries.filter(e => store !== 'real' || !isExcludedReviewSymbol(e.symbol))]
  save(list, store)
  return list
}

/** 按id去重合并（实盘历史反复导入不会重复入库），返回新增条数与新列表 */
export function mergeJournal(
  entries: JournalEntry[],
  store: JournalStore,
): { list: JournalEntry[]; added: number } {
  const list = loadJournal(store)
  const seen = new Set(list.map((e) => e.id))
  const fresh = entries.filter((e) => {
    if (seen.has(e.id) || (store === 'real' && isExcludedReviewSymbol(e.symbol))) return false
    seen.add(e.id)
    return true
  })
  if (fresh.length > 0) save([...list, ...fresh], store)
  return { list: fresh.length > 0 ? [...list, ...fresh] : list, added: fresh.length }
}

export function deleteJournalEntry(id: string, store: JournalStore = 'sim'): JournalEntry[] {
  const list = loadJournal(store).filter((e) => e.id !== id)
  save(list, store)
  return list
}

export function clearJournal(store: JournalStore = 'sim'): JournalEntry[] {
  save([], store)
  return []
}

/** 删除整个批次的记录；batch=null 表示删除所有未归档记录 */
export function deleteJournalBatch(batch: number | null, store: JournalStore = 'sim'): JournalEntry[] {
  const list = loadJournal(store).filter((e) => (batch == null ? e.batch != null : e.batch !== batch))
  save(list, store)
  if (batch != null) renameBatch(batch, '', store) // 顺带清掉批次自定义名
  return list
}

/** 把当前所有未归档记录打成一个新批次，返回新列表和批次信息；
 *  filter 可限定范围（实盘按账户大组归档时只归当前账户的记录） */
export function archiveJournal(
  store: JournalStore = 'sim',
  filter?: (e: JournalEntry) => boolean,
): {
  list: JournalEntry[]
  batch: number
  count: number
} {
  const list = loadJournal(store)
  const maxBatch = list.reduce((m, e) => (e.batch != null && e.batch > m ? e.batch : m), 0)
  const batch = maxBatch + 1
  let count = 0
  const next = list.map((e) => {
    if (e.batch == null && (!filter || filter(e))) {
      count += 1
      return { ...e, batch }
    }
    return e
  })
  if (count > 0) save(next, store)
  return { list: count > 0 ? next : list, batch, count }
}

/** 修改单笔记录所属批次；batch=null 改回未归档 */
export function setEntryBatch(id: string, batch: number | null, store: JournalStore = 'sim'): JournalEntry[] {
  const list = loadJournal(store).map((e) => (e.id === id ? { ...e, batch } : e))
  save(list, store)
  return list
}

/** 实盘：删除一个账户大组的全部记录（name='未标账户' 匹配没存账户名的老记录） */
export function deleteJournalAccount(name: string, store: JournalStore = 'real'): JournalEntry[] {
  const list = loadJournal(store).filter((e) => (e.account || '未标账户') !== name)
  save(list, store)
  return list
}

/** 实盘：账户大组改名——旧组名下的记录批量改 account（oldName='未标账户' 匹配没存账户名的老记录） */
export function renameJournalAccount(
  oldName: string,
  newName: string,
  store: JournalStore = 'real',
): JournalEntry[] {
  const trimmed = newName.trim()
  const list = loadJournal(store).map((e) => {
    const cur = e.account || '未标账户'
    return cur === oldName ? { ...e, account: trimmed || undefined } : e
  })
  save(list, store)
  return list
}

/** 历史用过的标签（下单时做输入联想，仅模拟盘） */
export function usedTags(): string[] {
  const set = new Set<string>()
  for (const e of loadJournal('sim')) {
    if (e.tag) set.add(e.tag)
  }
  return [...set]
}

// ---- 批次命名（独立于记录存储，批次号→自定义名） ----

export function loadBatchNames(store: JournalStore = 'sim'): Record<number, string> {
  try {
    const raw = localStorage.getItem(NAME_KEYS[store])
    if (!raw) return {}
    const map = JSON.parse(raw)
    return map && typeof map === 'object' ? map : {}
  } catch {
    return {}
  }
}

/** 改批次名；传空字符串 = 恢复默认名"批次 #n" */
export function renameBatch(batch: number, name: string, store: JournalStore = 'sim'): Record<number, string> {
  const map = loadBatchNames(store)
  const trimmed = name.trim()
  if (trimmed) map[batch] = trimmed
  else delete map[batch]
  localStorage.setItem(NAME_KEYS[store], JSON.stringify(map))
  return { ...map }
}

let counter = 0

export function newEntryId(): string {
  counter += 1
  return `${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 8)}`
}
