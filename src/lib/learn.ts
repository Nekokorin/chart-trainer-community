/** 交易学习系统（空框架）：体系→章节→知识点三层结构，内容由用户自填。
 *  知识点四态进度 + 关联Setup标签（用训练统计验证学没学会）。
 *  存 userData/store.json（按运行环境隔离），localStorage兜底。 */

import { JournalEntry } from './journal'

export type LearnStatus = 'todo' | 'learning' | 'learned' | 'mastered'

export interface LearnPoint {
  id: string
  name: string
  status: LearnStatus
  /** 学习笔记（Markdown，用户自填） */
  note: string
  /** 讲义（Markdown）：AI按需生成，可编辑/重新生成，与学习笔记分开 */
  lecture?: string
  /** 关联的Setup标签：盲测/回放下单时填该标签，练习统计自动回填 */
  tag?: string
}

export interface LearnChapter {
  id: string
  name: string
  points: LearnPoint[]
}

export interface LearnSystem {
  id: string
  name: string
  chapters: LearnChapter[]
}

export const STATUS_META: Record<LearnStatus, { label: string; color: string }> = {
  todo: { label: '未学', color: 'var(--text-3)' },
  learning: { label: '在学', color: '#4a9eff' },
  learned: { label: '已学', color: '#e8b339' },
  mastered: { label: '已掌握', color: '#26a69a' },
}

export const STATUS_ORDER: LearnStatus[] = ['todo', 'learning', 'learned', 'mastered']

const STORE_KEY = 'learn-tree-v1'
const LS_KEY = 'chart-trainer-learn-v1'

export const newLearnId = () => `l-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export async function loadLearnTree(): Promise<LearnSystem[]> {
  const native = window.trainerNative?.storeGet
  if (native) {
    const v = (await native(STORE_KEY)) as LearnSystem[] | null
    if (Array.isArray(v)) return v
  }
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

export function saveLearnTree(tree: LearnSystem[]): void {
  localStorage.setItem(LS_KEY, JSON.stringify(tree))
  window.trainerNative?.storeSet?.(STORE_KEY, tree)?.catch(() => {})
}

// 预置大纲种入标记：只在"目录树为空且从未种过"时自动种一次，用户清空后不再强塞
const SEED_KEY = 'learn-presets-seeded-v1'
const SEED_LS_KEY = 'chart-trainer-learn-seeded-v1'

export async function presetsSeeded(): Promise<boolean> {
  const native = window.trainerNative?.storeGet
  if (native) {
    const v = await native(SEED_KEY)
    if (v === true) return true
  }
  return localStorage.getItem(SEED_LS_KEY) === '1'
}

export function markPresetsSeeded(): void {
  localStorage.setItem(SEED_LS_KEY, '1')
  window.trainerNative?.storeSet?.(SEED_KEY, true)?.catch(() => {})
}

/** 章节/体系进度：各状态计数 */
export function progressOf(points: LearnPoint[]): Record<LearnStatus, number> & { total: number } {
  const c = { todo: 0, learning: 0, learned: 0, mastered: 0, total: points.length }
  for (const p of points) c[p.status]++
  return c
}

export const allPoints = (sys: LearnSystem): LearnPoint[] => sys.chapters.flatMap((c) => c.points)

/** 关联标签的练习统计（软件内交易记录按Setup标签过滤） */
export interface TagStats {
  n: number
  wins: number
  winRate: number
  avgR: number
  sumPnl: number
}

export function tagStats(entries: JournalEntry[], tag: string): TagStats {
  const list = entries.filter((e) => (e.tag ?? '').trim() === tag.trim())
  const wins = list.filter((e) => e.pnl > 0).length
  const sumR = list.reduce((s, e) => s + (e.r || 0), 0)
  return {
    n: list.length,
    wins,
    winRate: list.length > 0 ? wins / list.length : 0,
    avgR: list.length > 0 ? sumR / list.length : 0,
    sumPnl: list.reduce((s, e) => s + e.pnl, 0),
  }
}
