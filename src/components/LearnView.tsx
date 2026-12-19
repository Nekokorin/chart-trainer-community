import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LearnPoint,
  LearnStatus,
  LearnSystem,
  STATUS_META,
  STATUS_ORDER,
  loadLearnTree,
  markPresetsSeeded,
  newLearnId,
  presetsSeeded,
  progressOf,
  saveLearnTree,
  tagStats,
} from '../lib/learn'
import { PRESET_NAMES, buildPresetSystems } from '../lib/learnPresets'
import { JournalEntry, loadJournal, usedTags } from '../lib/journal'
import { chatCompletion } from '../lib/aiClient'
import { activeProfile, loadAiConfig } from '../lib/aiConfig'
import Md from './Md'

interface Props {
  onClose: () => void
}

/** 学习进度条：四色分段（未学灰/在学蓝/已学金/已掌握绿） */
function ProgressBar({ points }: { points: LearnPoint[] }) {
  const p = progressOf(points)
  if (p.total === 0) return null
  return (
    <span className="lv-bar" title={`未学${p.todo} · 在学${p.learning} · 已学${p.learned} · 已掌握${p.mastered}`}>
      {STATUS_ORDER.map((s) =>
        p[s] > 0 ? (
          <span key={s} style={{ width: `${(p[s] / p.total) * 100}%`, background: STATUS_META[s].color }} />
        ) : null,
      )}
    </span>
  )
}

/** 交易学习系统（空框架）：体系→章节→知识点自建目录，四态进度，
 *  知识点可关联Setup标签用训练统计验证掌握程度，AI助教答疑 */
export default function LearnView({ onClose }: Props) {
  const [tree, setTree] = useState<LearnSystem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [selId, setSelId] = useState<string | null>(null)
  // 内联编辑：新增/改名共用（kind+父id 定位，id=null表示新增）
  const [editing, setEditing] = useState<{ kind: 'sys' | 'ch' | 'pt'; parentId?: string; id: string | null; value: string } | null>(null)
  const [ask, setAsk] = useState<{ message: string; onOk: () => void } | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  // 练习统计数据源：软件内交易记录（回放/盲测）
  const [journal] = useState<JournalEntry[]>(() => loadJournal('sim'))
  const knownTags = useMemo(() => usedTags(), [])

  useEffect(() => {
    loadLearnTree().then(async (t) => {
      // 首次打开且目录树为空：自动种入三套预置大纲（威科夫/SMC/PA）；用户清空后不再强塞
      if (t.length === 0 && !(await presetsSeeded())) {
        t = buildPresetSystems()
        saveLearnTree(t)
        markPresetsSeeded()
      }
      setTree(t)
      setCollapsed(new Set(t.map((s) => s.id))) // 打开时体系默认折叠
      setLoaded(true)
    })
  }, [])

  /** 补齐缺失的预置体系（按名字匹配，已有的不动） */
  const addPresets = () => {
    const existing = new Set(tree.map((s) => s.name))
    const missing = PRESET_NAMES.filter((n) => !existing.has(n))
    if (missing.length === 0) {
      setAsk({ message: '威科夫 / SMC / PA 三套预置体系都已存在', onOk: () => {} })
      return
    }
    update([...tree, ...buildPresetSystems(missing)])
    markPresetsSeeded()
  }

  const update = (next: LearnSystem[]) => {
    setTree(next)
    saveLearnTree(next)
  }

  // 选中的知识点（含所属链路）
  const selected = useMemo(() => {
    for (const sys of tree)
      for (const ch of sys.chapters)
        for (const pt of ch.points) if (pt.id === selId) return { sys, ch, pt }
    return null
  }, [tree, selId])

  const patchPoint = (id: string, patch: Partial<LearnPoint>) => {
    update(
      tree.map((sys) => ({
        ...sys,
        chapters: sys.chapters.map((ch) => ({
          ...ch,
          points: ch.points.map((pt) => (pt.id === id ? { ...pt, ...patch } : pt)),
        })),
      })),
    )
  }

  const commitEditing = () => {
    if (!editing) return
    const name = editing.value.trim()
    if (!name) {
      setEditing(null)
      return
    }
    const { kind, parentId, id } = editing
    if (id != null) {
      // 改名
      update(
        tree.map((sys) => {
          if (kind === 'sys' && sys.id === id) return { ...sys, name }
          return {
            ...sys,
            chapters: sys.chapters.map((ch) => {
              if (kind === 'ch' && ch.id === id) return { ...ch, name }
              return { ...ch, points: ch.points.map((pt) => (kind === 'pt' && pt.id === id ? { ...pt, name } : pt)) }
            }),
          }
        }),
      )
    } else if (kind === 'sys') {
      update([...tree, { id: newLearnId(), name, chapters: [] }])
    } else if (kind === 'ch') {
      update(tree.map((sys) => (sys.id === parentId ? { ...sys, chapters: [...sys.chapters, { id: newLearnId(), name, points: [] }] } : sys)))
    } else {
      const pid = newLearnId()
      update(
        tree.map((sys) => ({
          ...sys,
          chapters: sys.chapters.map((ch) =>
            ch.id === parentId
              ? { ...ch, points: [...ch.points, { id: pid, name, status: 'todo' as LearnStatus, note: '' }] }
              : ch,
          ),
        })),
      )
      setSelId(pid)
    }
    setEditing(null)
  }

  const removeNode = (kind: 'sys' | 'ch' | 'pt', id: string, name: string) => {
    setAsk({
      message: `删除「${name}」${kind === 'pt' ? '' : '及其全部内容'}？不可恢复`,
      onOk: () => {
        if (kind === 'sys') update(tree.filter((s) => s.id !== id))
        else if (kind === 'ch') update(tree.map((s) => ({ ...s, chapters: s.chapters.filter((c) => c.id !== id) })))
        else
          update(
            tree.map((s) => ({
              ...s,
              chapters: s.chapters.map((c) => ({ ...c, points: c.points.filter((p) => p.id !== id) })),
            })),
          )
        if (selId === id) setSelId(null)
      },
    })
  }

  const toggleCollapse = (id: string) => {
    setCollapsed((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // ---- AI生成讲义（存进知识点，可编辑/重新生成） ----
  const [lecBusy, setLecBusy] = useState(false)
  const [lecEditing, setLecEditing] = useState(false)
  const lecDraftRef = useRef<string>('')

  const genLecture = async () => {
    if (!selected || lecBusy) return
    const profile = activeProfile(loadAiConfig())
    if (!profile) {
      setAsk({ message: 'AI生成讲义需要先配置模型：功能菜单 → AI分析 → ⚙ 设置里填好API Key', onOk: () => {} })
      return
    }
    setLecBusy(true)
    try {
      const text = await chatCompletion(profile, [
        {
          role: 'system',
          content: `你是资深交易教学讲师。用户是精通威科夫方法的加密货币交易者，正在系统学习交易知识。请为知识点写一篇讲义。

要求：
1. Markdown结构，依次包含：定义与本质 / 识别条件（图表上怎么认）/ 实战入场模型 / 失效条件与止损 / 常见误区
2. 如果当前体系不是威科夫，主动与威科夫概念类比对照（例如讲流动性猎取时对照Spring/UT），帮用户用已有知识框架理解
3. 语言简洁实战，多用量价与图表语言，600-1000字，不要空谈
4. 直接输出讲义正文，不要开场白`,
        },
        {
          role: 'user',
          content: `体系《${selected.sys.name}》→ 章节《${selected.ch.name}》→ 知识点《${selected.pt.name}》${
            selected.pt.note.trim() ? `\n\n用户已有笔记（可参考其关注点）：\n${selected.pt.note.slice(0, 500)}` : ''
          }`,
        },
      ])
      patchPoint(selected.pt.id, { lecture: text })
      setLecEditing(false)
    } catch (e) {
      setAsk({ message: `讲义生成失败：${e instanceof Error ? e.message : e}`, onOk: () => {} })
    } finally {
      setLecBusy(false)
    }
  }

  // ---- AI助教（按知识点保留最近一次问答，不持久化） ----
  const [aiQ, setAiQ] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiAnswers, setAiAnswers] = useState<Record<string, { q: string; a: string }>>({})

  const askAi = async () => {
    if (!selected || !aiQ.trim() || aiBusy) return
    const profile = activeProfile(loadAiConfig())
    if (!profile) {
      setAsk({ message: 'AI助教需要先配置模型：功能菜单 → AI分析 → ⚙ 设置里填好API Key', onOk: () => {} })
      return
    }
    setAiBusy(true)
    try {
      const a = await chatCompletion(profile, [
        {
          role: 'system',
          content: `你是交易教学助教。当前学习上下文：体系《${selected.sys.name}》→ 章节《${selected.ch.name}》→ 知识点《${selected.pt.name}》。用中文讲解，简洁清晰，多用图表语言和实战例子（K线、量价、订单流等），最后给一条"怎么在盘感训练里练这个"的建议。`,
        },
        { role: 'user', content: aiQ.trim() },
      ])
      setAiAnswers((m) => ({ ...m, [selected.pt.id]: { q: aiQ.trim(), a } }))
      setAiQ('')
    } catch (e) {
      setAsk({ message: `AI助教失败：${e instanceof Error ? e.message : e}`, onOk: () => {} })
    } finally {
      setAiBusy(false)
    }
  }

  // 切换知识点时退出讲义编辑态
  useEffect(() => setLecEditing(false), [selId])

  // 笔记自动保存（失焦时写入，避免每字符全树保存）
  const noteDraftRef = useRef<string | null>(null)

  const stats = selected?.pt.tag ? tagStats(journal, selected.pt.tag) : null

  const renderEditor = () => (
    <input
      className="lv-inline-input"
      autoFocus
      value={editing?.value ?? ''}
      onChange={(e) => setEditing((ed) => (ed ? { ...ed, value: e.target.value } : ed))}
      onBlur={commitEditing}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commitEditing()
        if (e.key === 'Escape') setEditing(null)
      }}
    />
  )

  return (
    <div className="stats-view">
      <div className="sv-head">
        <span className="sv-title">📚 交易学习</span>
        <div className="sv-actions">
          <button className="sv-close" onClick={onClose}>
            关闭 ×
          </button>
        </div>
      </div>

      <div className="lv-body">
        {/* 左：目录树 */}
        <div className="lv-tree">
          {loaded && tree.length === 0 && !editing && (
            <div className="lv-empty-tip">
              还没有学习体系。
              <br />
              点「＋ 预置大纲」种入威科夫/SMC/PA三棵知识树，或「＋ 新建体系」从零自建。
            </div>
          )}
          {tree.map((sys) => {
            const sysPoints = sys.chapters.flatMap((c) => c.points)
            return (
              <div className="lv-sys" key={sys.id}>
                <div className="lv-sys-head">
                  <button className="lv-fold" onClick={() => toggleCollapse(sys.id)}>
                    {collapsed.has(sys.id) ? '▸' : '▾'}
                  </button>
                  {editing?.kind === 'sys' && editing.id === sys.id ? (
                    renderEditor()
                  ) : (
                    <span className="lv-sys-name">{sys.name}</span>
                  )}
                  <ProgressBar points={sysPoints} />
                  <span className="lv-row-btns">
                    <button title="改名" onClick={() => setEditing({ kind: 'sys', id: sys.id, value: sys.name })}>
                      ✏️
                    </button>
                    <button title="删除体系" onClick={() => removeNode('sys', sys.id, sys.name)}>
                      🗑
                    </button>
                  </span>
                </div>
                {!collapsed.has(sys.id) && (
                  <div className="lv-chapters">
                    {sys.chapters.map((ch) => (
                      <div className="lv-ch" key={ch.id}>
                        <div className="lv-ch-head">
                          <button className="lv-fold" onClick={() => toggleCollapse(ch.id)}>
                            {collapsed.has(ch.id) ? '▸' : '▾'}
                          </button>
                          {editing?.kind === 'ch' && editing.id === ch.id ? (
                            renderEditor()
                          ) : (
                            <span className="lv-ch-name">{ch.name}</span>
                          )}
                          <ProgressBar points={ch.points} />
                          <span className="lv-row-btns">
                            <button title="改名" onClick={() => setEditing({ kind: 'ch', id: ch.id, value: ch.name })}>
                              ✏️
                            </button>
                            <button title="删除章节" onClick={() => removeNode('ch', ch.id, ch.name)}>
                              🗑
                            </button>
                          </span>
                        </div>
                        {!collapsed.has(ch.id) && (
                          <div className="lv-points">
                            {ch.points.map((pt) => (
                              <div
                                key={pt.id}
                                className={pt.id === selId ? 'lv-pt on' : 'lv-pt'}
                                onClick={() => setSelId(pt.id)}
                              >
                                <span className="lv-status-dot" style={{ background: STATUS_META[pt.status].color }} />
                                {editing?.kind === 'pt' && editing.id === pt.id ? (
                                  renderEditor()
                                ) : (
                                  <span className="lv-pt-name">{pt.name}</span>
                                )}
                                {pt.tag && <span className="lv-pt-tag">#{pt.tag}</span>}
                              </div>
                            ))}
                            {editing?.kind === 'pt' && editing.parentId === ch.id && editing.id == null ? (
                              renderEditor()
                            ) : (
                              <button
                                className="lv-add"
                                onClick={() => setEditing({ kind: 'pt', parentId: ch.id, id: null, value: '' })}
                              >
                                ＋ 知识点
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                    {editing?.kind === 'ch' && editing.parentId === sys.id && editing.id == null ? (
                      renderEditor()
                    ) : (
                      <button className="lv-add" onClick={() => setEditing({ kind: 'ch', parentId: sys.id, id: null, value: '' })}>
                        ＋ 章节
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
          {editing?.kind === 'sys' && editing.id == null ? (
            renderEditor()
          ) : (
            <>
              <button className="nv-new lv-add-sys" onClick={() => setEditing({ kind: 'sys', id: null, value: '' })}>
                ＋ 新建体系
              </button>
              <button className="lv-add lv-add-sys" title="补齐缺失的预置知识树（已有的不动）" onClick={addPresets}>
                ＋ 预置大纲（威科夫/SMC/PA）
              </button>
            </>
          )}
        </div>

        {/* 右：知识点详情 */}
        <div className="lv-detail">
          {!selected ? (
            <div className="nv-empty">
              ← 选择一个知识点
              <div className="nv-empty-tip">
                学习闭环：填笔记 → 关联一个Setup标签 → 去盲测/回放里用该标签下单练习 → 这里自动统计胜率和期望值，用数据判断是否真的掌握
              </div>
            </div>
          ) : (
            <div className="lv-pt-detail">
              <div className="lv-crumb">
                {selected.sys.name} / {selected.ch.name}
              </div>
              <h3>{selected.pt.name}</h3>

              <div className="lv-status-row">
                {STATUS_ORDER.map((s) => (
                  <button
                    key={s}
                    className={selected.pt.status === s ? 'lv-status-btn on' : 'lv-status-btn'}
                    style={selected.pt.status === s ? { borderColor: STATUS_META[s].color, color: STATUS_META[s].color } : {}}
                    onClick={() => patchPoint(selected.pt.id, { status: s })}
                  >
                    {STATUS_META[s].label}
                  </button>
                ))}
              </div>

              <div className="lv-field-title">
                📖 讲义
                <span className="lv-row-btns lv-lec-btns">
                  {selected.pt.lecture && !lecEditing && (
                    <button
                      title="编辑讲义"
                      onClick={() => {
                        lecDraftRef.current = selected.pt.lecture ?? ''
                        setLecEditing(true)
                      }}
                    >
                      ✏️
                    </button>
                  )}
                  {selected.pt.lecture && (
                    <button title="重新生成（覆盖当前讲义）" disabled={lecBusy} onClick={genLecture}>
                      {lecBusy ? '⏳' : '🔄'}
                    </button>
                  )}
                </span>
              </div>
              {lecEditing ? (
                <>
                  <textarea
                    key={selected.pt.id}
                    className="lv-note lv-lecture-edit"
                    defaultValue={selected.pt.lecture ?? ''}
                    onChange={(e) => (lecDraftRef.current = e.target.value)}
                  />
                  <div className="lv-lec-edit-btns">
                    <button
                      className="cf-ok"
                      onClick={() => {
                        patchPoint(selected.pt.id, { lecture: lecDraftRef.current })
                        setLecEditing(false)
                      }}
                    >
                      保存
                    </button>
                    <button onClick={() => setLecEditing(false)}>取消</button>
                  </div>
                </>
              ) : selected.pt.lecture ? (
                <div className="lv-lecture">
                  <Md text={selected.pt.lecture} />
                </div>
              ) : (
                <button className="mode-btn lv-gen-lec" disabled={lecBusy} onClick={genLecture}>
                  {lecBusy ? '生成中…' : '✨ AI生成讲义'}
                </button>
              )}

              <div className="lv-field-title">学习笔记（Markdown）</div>
              <textarea
                key={selected.pt.id}
                className="lv-note"
                placeholder="概念定义、识别条件、入场模型、失效条件、图例要点……"
                defaultValue={selected.pt.note}
                onChange={(e) => (noteDraftRef.current = e.target.value)}
                onBlur={() => {
                  if (noteDraftRef.current != null && noteDraftRef.current !== selected.pt.note) {
                    patchPoint(selected.pt.id, { note: noteDraftRef.current })
                  }
                  noteDraftRef.current = null
                }}
              />

              <div className="lv-field-title">
                练习验证：关联Setup标签
                <span className="lv-hint">（盲测/回放下单时在"标签"里填同名标签，这里自动统计）</span>
              </div>
              <div className="lv-tag-row">
                <input
                  list="lv-tags"
                  value={selected.pt.tag ?? ''}
                  placeholder="如 OB、弹簧、假突破"
                  onChange={(e) => patchPoint(selected.pt.id, { tag: e.target.value.trim() || undefined })}
                />
                <datalist id="lv-tags">
                  {knownTags.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
                {stats && stats.n > 0 && (
                  <span className="lv-stats">
                    {stats.n}笔 · 胜率 {(stats.winRate * 100).toFixed(0)}% · 期望值{' '}
                    <b className={stats.avgR >= 0 ? 'up' : 'down'}>{stats.avgR.toFixed(2)}R</b> · 累计{' '}
                    <b className={stats.sumPnl >= 0 ? 'up' : 'down'}>
                      {stats.sumPnl >= 0 ? '+' : ''}
                      {stats.sumPnl.toFixed(0)}U
                    </b>
                  </span>
                )}
                {selected.pt.tag && (!stats || stats.n === 0) && (
                  <span className="lv-hint">还没有该标签的训练记录</span>
                )}
              </div>
              <div className="lv-field-title">🤖 AI助教</div>
              <div className="lv-ai-row">
                <input
                  value={aiQ}
                  placeholder={`问关于「${selected.pt.name}」的任何问题…`}
                  onChange={(e) => setAiQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') askAi()
                  }}
                />
                <button className="mode-btn" onClick={askAi} disabled={aiBusy || !aiQ.trim()}>
                  {aiBusy ? '思考中…' : '提问'}
                </button>
              </div>
              {aiAnswers[selected.pt.id] && (
                <div className="lv-ai-answer">
                  <div className="lv-ai-q">Q：{aiAnswers[selected.pt.id].q}</div>
                  <Md text={aiAnswers[selected.pt.id].a} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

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
                确定
              </button>
              <button onClick={() => setAsk(null)}>取消</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
