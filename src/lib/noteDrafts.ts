import type { TradeNote } from './notes'

export interface NoteWorkspace {
  query: string
  source: string
  channel: string
  selected: string | null
  editing: string | null
  asset: string
  tag: string
  since: string
  until: string
}
export const defaultWorkspace: NoteWorkspace = {
  query: '', source: '我', channel: '全部', selected: null, editing: null,
  asset: '', tag: '', since: '', until: '',
}
const prefix = 'ct.v2.draft:'
const filters = 'ct.v2.note-browser'
const memory = new Map<string, TradeNote>()
let fallback: NoteWorkspace | undefined
export function recallWorkspace(): NoteWorkspace {
  if (fallback) return fallback
  try {
    const raw = sessionStorage.getItem(filters) ?? localStorage.getItem(filters)
    if (raw) return { ...defaultWorkspace, ...JSON.parse(raw) }
  } catch { /* Ignore damaged navigation settings only. */ }
  return { ...defaultWorkspace }
}
export function keepWorkspace(value: NoteWorkspace) {
  fallback = value
  try {
    localStorage.setItem(filters, JSON.stringify(value))
    sessionStorage.setItem(filters, JSON.stringify(value))
  } catch { /* Still retained when changing pages. */ }
}
export function readDrafts(): TradeNote[] {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(prefix) || memory.has(key.slice(prefix.length))) continue
      try {
        const item = JSON.parse(localStorage.getItem(key) ?? 'null')
        if (item && item.id && prefix + item.id === key && typeof item.title === 'string') memory.set(item.id, item)
      } catch { /* Preserve unreadable originals. */ }
    }
  } catch { /* Use in-memory drafts when storage is full or blocked. */ }
  return [...memory.values()]
}
export function saveDraft(value: TradeNote): boolean {
  memory.set(value.id, value)
  try { localStorage.setItem(prefix + value.id, JSON.stringify(value)); return true }
  catch { return false }
}
export function discardDraft(id: string) {
  localStorage.removeItem(prefix + id)
  memory.delete(id)
}
