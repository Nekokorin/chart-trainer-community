import { ClipboardEvent, CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  PRESET_CHANNELS,
  PRESET_SOURCES,
  TradeNote,
  deleteNote,
  emptyNote,
  fmtFull,
  fmtTime,
  groupByDay,
  inputValueToTs,
  loadNotes,
  notesAvailable,
  readImage,
  saveImage,
  saveNote,
  sourceHue,
  splitSymbols,
  tsToInputValue,
} from '../lib/notes'
import ResearchCompare from '../integrated/ResearchCompare'
import type { Plan } from '../lib/workspace'
import NoteArchive from '../integrated/NoteArchive'
import { discardDraft, keepWorkspace, readDrafts, recallWorkspace, saveDraft } from '../lib/noteDrafts'
import { TIMEFRAMES } from '../lib/timeframes'
import { chatCompletion } from '../lib/aiClient'
import { activeProfile, loadAiConfig } from '../lib/aiConfig'
import ImageLightbox from './ImageLightbox'
import Md from './Md'
import './WorkspaceRecords.css'

/** 复盘笔记骨架：一键插入往里填，省得手排版式 */
const NOTE_TEMPLATE = `## 行情概况
（现在什么阶段、价格在哪、量能如何）

## 关键价位
| 价位 | 性质 | 说明 |
|---|---|---|
|  | 支撑/阻力 |  |

## 我的判断
（方向、依据、概率）

## 计划与执行
- 触发条件：
- 入场/止损/目标：
- 作废条件：

## 教训与要点
- `

const TIDY_SYSTEM = `你是交易笔记排版助手。输出分两部分，中间用一行「---」分隔。

第一部分 重点速览：以「## 📌 重点速览」开头，从原文提取以下维度（原文有哪个维度提哪个，没有的直接跳过，不要编造）：
- 第一行：**方向**（多/空/观望及定性）和**时间节点**（验证时点），用「｜」隔开写成一行
- **关键价位**：用表格呈现（列=价位/角色/说明，角色如支撑/压力/目标/止损/介入区/已破位），行按价位从高到低排序（多品种时先按品种分组再各自从高到低；区间按上沿排）
- **触发条件**（原文中「若X则Y」类表述）和**操作计划**（仓位动作）：各一到两条列表
速览必须精炼：长笔记（如直播整理）只挑对交易决策最重要的，价位表最多8行、条件和操作合计最多4条，整体不超过12行——是速览不是缩写版全文。
速览只重组原文已有信息：数字照抄原文，不帮算、不推导、不纠错、不补充原文没有的判断。

第二部分 原文整理：只做排版——合理分段、给小节加##标题、关键结论和价位加粗、并列信息用列表、多价位对比用表格。绝不新增观点、不删减事实、不改写句意、不改动任何数字和价位（原文笔误也照抄）。

直接输出Markdown正文，不要任何解释，也不要用代码块包裹。`

const TITLE_SYSTEM = `你是交易笔记提炼助手。根据笔记正文提炼标题、标签和品种。
标题格式「日期 重点内容」——日期用提供的行情日期（YYYY-MM-DD），重点内容是不超过20字的核心结论概括。
标签2~5个，优先从提供的已有标签库里复用，没有贴切的才新造，标签要短（2~6字）。
品种是正文实际讨论的交易标的，可多个：加密币用币安永续风格（BTCUSDT、ETHUSDT、SOLUSDT），美股加US:前缀（US:NVDA），A股加CN:前缀，黄金XAUUSD；只列正文真正分析过的，顺带一提的不算；已提供「当前品种」时全部保留并补充新的；正文没讨论具体品种就留空。
严格按以下三行格式输出，不要任何解释：
【标题】日期 重点内容
【标签】标签1,标签2
【品种】品种1,品种2`

interface Props {
  onClose: () => void
  /** 打开参数：draft=预填新笔记（统计页📝写复盘），selectId=定位到某条（🔗/图上标记跳转） */
  init?: { draft?: TradeNote; selectId?: string } | null
  /** 按关联交易id跳K线复盘 */
  onPlan?: (n:TradeNote)=>void
  onTraining?:(link:NonNullable<TradeNote['trainingLink']>)=>void
  onResearchPlan?:(p:Plan)=>void
  onAi?:()=>void
  onViewTrade?: (tradeId: string, noteId?: string) => void
}

function noteBadgeColor(source: string): CSSProperties | undefined {
  return source === '我' ? undefined : { '--note-source-hue': sourceHue(source) } as CSSProperties
}

/** 交易笔记页：左侧时间线目录（时间点+重点为标题），右侧阅读/编辑，图片Ctrl+V直接粘贴 */
export default function NotesView({ onClose, init, onViewTrade, onPlan, onTraining, onResearchPlan, onAi }: Props) {
  const [compare,showCompare]=useState(false)
  const [notes, setNotes] = useState<TradeNote[]>([])
  const [prior] = useState(recallWorkspace)
  const [storedDrafts, setStoredDrafts] = useState(readDrafts)
  const [archive, showArchive] = useState<string|null|undefined>()
  const [noteError,noteWarn]=useState('')
  const [draftSafe, setDraftSafe] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(prior.selected)
  const [draft, setDraft] = useState<TradeNote | null>(() => storedDrafts.find(n => n.id === prior.editing) ?? null)
  const [query, setQuery] = useState(prior.query)
  const [sourceFilter, setSourceFilter] = useState(prior.source)
  const [channelFilter, setChannelFilter] = useState(prior.channel)
  const [asset, setAsset] = useState(prior.asset)
  const [tag, setTag] = useState(prior.tag)
  const [since, setSince] = useState(prior.since)
  const [until, setUntil] = useState(prior.until)
  const removeDraft = (id: string) => { discardDraft(id); setStoredDrafts(readDrafts()) }
  useEffect(() => {
    if (draft) {
      setDraftSafe(saveDraft(draft))
      setStoredDrafts(readDrafts())
    }
  }, [draft])
  useEffect(() => {
    keepWorkspace({ query, source: sourceFilter, channel: channelFilter, selected: selectedId,
      editing: draft?.id ?? null, asset, tag, since, until })
  }, [query, sourceFilter, channelFilter, selectedId, draft, asset, tag, since, until])
  const [imgCache, setImgCache] = useState<Record<string, string>>({})
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [ask, setAsk] = useState<{ message: string; onOk: () => void } | null>(null)
  const [saving, setSaving] = useState(false)
  const [customSource, setCustomSource] = useState(false) // 来源选了「＋ 新来源…」→ 切成手动输入
  const [customChannel, setCustomChannel] = useState(false) // 分类选了「＋ 新分类…」→ 切成手动输入
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const newTagPickerRef = useRef<HTMLDivElement>(null)
  // AI整理与预览
  const [tidying, setTidying] = useState(false)
  const [titling, setTitling] = useState(false) // AI生成标题/标签中
  // 整理前快照（标题/标签/品种/正文，可一键恢复）
  const [preTidy, setPreTidy] = useState<{ title: string; body: string; tags: string[]; symbol: string } | null>(null)
  const [preview, setPreview] = useState(false)

  useEffect(() => {
    loadNotes().then((list) => {
      setNotes(list)
      if (prior.source === '我' && !list.some((n) => n.source === '我')) setSourceFilter('全部') // 还没有"我"的笔记时不空屏
    }).catch(e=>noteWarn(String(e)))
  }, [])

  // 外部打开参数：预填草稿 / 定位某条笔记
  useEffect(() => {
    if (!init) return
    if (init.draft) {
      setDraft(init.draft)
      setSelectedId(null)
      setPreTidy(null)
      setPreview(false)
      setCustomSource(false)
      setCustomChannel(false)
    } else if (init.selectId) {
      setDraft(null)
      setSelectedId(init.selectId)
      setSourceFilter('全部')
      setChannelFilter('全部')
      setQuery('')
      setAsset(''); setTag(''); setSince(''); setUntil('')
    }
  }, [init])

  const selected = notes.find((n) => n.id === selectedId) ?? null

  // 来源筛选chips：全部 + 出现过的来源
  const sources = useMemo(() => {
    const set = new Set<string>()
    for (const n of notes) if (n.source) set.add(n.source)
    return ['全部', ...set]
  }, [notes])

  const sourceOptions = useMemo(() => {
    const set = new Set(PRESET_SOURCES)
    for (const n of notes) if (n.source) set.add(n.source)
    return [...set]
  }, [notes])

  // 当前来源下出现过的渠道；有才显示二级筛选行
  const channels = useMemo(() => {
    const set = new Set<string>()
    for (const n of notes) {
      if (sourceFilter !== '全部' && n.source !== sourceFilter) continue
      if (n.channel) set.add(n.channel)
    }
    return set.size > 0 ? ['全部', ...set] : []
  }, [notes, sourceFilter])

  // 切换来源时渠道筛选复位
  const previousSource = useRef(sourceFilter)
  useEffect(() => {
    if (sourceFilter !== previousSource.current) setChannelFilter('全部')
    previousSource.current = sourceFilter
  }, [sourceFilter])

  const channelOptions = useMemo(() => {
    const set = new Set(PRESET_CHANNELS)
    for (const n of notes) if (n.channel) set.add(n.channel)
    return [...set]
  }, [notes])

  const { allTags, commonTags } = useMemo(() => {
    const counts = new Map<string, number>()
    for (const note of notes) {
      for (const tag of new Set(note.tags)) {
        if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }
    return {
      allTags: [...counts.keys()],
      commonTags: [...counts].sort(([, a], [, b]) => b - a).map(([tag]) => tag),
    }
  }, [notes])

  const isNewDraft = draft !== null && selectedId === null
  const tagSuggestions = isNewDraft ? commonTags : allTags
  useLayoutEffect(() => {
    const picker = newTagPickerRef.current
    if (!picker) return

    const updateVisibility = () => {
      const height = picker.clientHeight
      const chips = Array.from(picker.querySelectorAll('button'))
      const fits = chips.map((chip) => chip.offsetTop + chip.offsetHeight <= height)
      // 隐藏超出的按钮，保留布局以便窗口变宽时重新显示。
      chips.forEach((chip, index) => {
        chip.style.visibility = fits[index] ? '' : 'hidden'
      })
    }
    updateVisibility()
    const observer = new ResizeObserver(updateVisibility)
    observer.observe(picker)
    return () => observer.disconnect()
  }, [isNewDraft, commonTags])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return notes.filter((n) => {
      if (sourceFilter !== '全部' && n.source !== sourceFilter) return false
      if (channelFilter !== '全部' && n.channel !== channelFilter) return false
      if (asset && !splitSymbols(n.symbol).includes(asset)) return false
      if (tag && !n.tags.includes(tag)) return false
      const day = tsToInputValue(n.marketTs).slice(0, 10)
      if ((since && day < since) || (until && day > until)) return false
      if (!q) return true
      const hay = `${n.title} ${n.body} ${n.symbol ?? ''} ${n.tags.join(' ')} ${n.source} ${n.channel ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [notes, query, sourceFilter, channelFilter, asset, tag, since, until])

  const groups = useMemo(() => groupByDay(filtered), [filtered])

  // 选中/编辑的笔记的图片按需加载进缓存
  const neededImages = (draft ?? selected)?.images ?? []
  useEffect(() => {
    for (const name of neededImages) {
      if (imgCache[name]) continue
      readImage(name)
        .then((url) => setImgCache((m) => ({ ...m, [name]: url })))
        .catch(() => setImgCache((m) => ({ ...m, [name]: '' })))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [neededImages.join(',')])

  const startNew = () => {
    setDraft(emptyNote())
    setSelectedId(null)
    setPreTidy(null)
    setPreview(false)
    setCustomSource(false)
    setCustomChannel(false)
  }

  const startEdit = (n: TradeNote) => {
    setDraft(storedDrafts.find(d => d.id === n.id) ?? { ...n, tags: [...n.tags], images: [...n.images], tradeIds: [...n.tradeIds] })
    setSelectedId(n.id)
    setPreTidy(null)
    setPreview(false)
    setCustomSource(false)
    setCustomChannel(false)
  }

  const toggleTag = (t: string) => {
    setDraft((d) =>
      d ? { ...d, tags: d.tags.includes(t) ? d.tags.filter((x) => x !== t) : [...d.tags, t] } : d,
    )
  }

  const insertTemplate = () => {
    setDraft((d) =>
      d ? { ...d, body: d.body.trim() ? `${d.body.replace(/\s+$/, '')}\n\n${NOTE_TEMPLATE}` : NOTE_TEMPLATE } : d,
    )
  }

  const aiTidy = async () => {
    if (!draft || !draft.body.trim()) return
    const profile = activeProfile(loadAiConfig())
    if (!profile) {
      setAsk({ message: 'AI整理需要先配置模型：功能菜单 → AI分析 → ⚙ 设置里填好API Key', onOk: () => {} })
      return
    }
    setTidying(true)
    try {
      const out = (
        await chatCompletion(profile, [
          { role: 'system', content: TIDY_SYSTEM },
          { role: 'user', content: draft.body },
        ])
      ).trim()
      // 模型偶尔仍会包代码块，剥掉
      const newBody = out.replace(/^```(?:markdown|md)?\s*\n?/, '').replace(/\n?```\s*$/, '').trim()
      setPreTidy({ title: draft.title, body: draft.body, tags: [...draft.tags], symbol: draft.symbol ?? '' })
      setDraft((d) => (d ? { ...d, body: newBody } : d))
      setPreview(true) // 整理完直接看效果
    } catch (e) {
      setAsk({ message: `AI整理失败：${e instanceof Error ? e.message : e}`, onOk: () => {} })
    } finally {
      setTidying(false)
    }
  }

  /** 标题旁按钮：AI根据正文生成「日期+重点」标题并补标签、品种（覆盖标题、合并标签/品种） */
  const aiMakeTitle = async () => {
    if (!draft || !draft.body.trim()) return
    const profile = activeProfile(loadAiConfig())
    if (!profile) {
      setAsk({ message: 'AI生成标题需要先配置模型：功能菜单 → AI分析 → ⚙ 设置里填好API Key', onOk: () => {} })
      return
    }
    setTitling(true)
    try {
      const ctx = [
        `行情日期：${tsToInputValue(draft.marketTs).slice(0, 10)}`,
        draft.symbol && `当前品种：${draft.symbol}`,
        allTags.length > 0 && `已有标签库：${allTags.join('、')}`,
      ]
        .filter(Boolean)
        .join('\n')
      const out = (
        await chatCompletion(profile, [
          { role: 'system', content: TITLE_SYSTEM },
          { role: 'user', content: `${ctx}\n\n正文：\n${draft.body}` },
        ])
      ).trim()
      const mTitle = out.match(/【标题】\s*(.*)/)
      const mTags = out.match(/【标签】\s*(.*)/)
      if (!mTitle || !mTags) throw new Error('AI输出格式不对，请重试')
      const title = mTitle[1].trim()
      const tags = mTags[1].split(/[,，、]/).map((t) => t.trim().replace(/^#/, '')).filter(Boolean)
      const aiSyms = splitSymbols(out.match(/【品种】\s*(.*)/)?.[1])
      setPreTidy({ title: draft.title, body: draft.body, tags: [...draft.tags], symbol: draft.symbol ?? '' })
      setDraft((d) =>
        d
          ? {
              ...d,
              title,
              tags: [...new Set([...d.tags, ...tags])],
              symbol: [...new Set([...splitSymbols(d.symbol), ...aiSyms])].join(','),
            }
          : d,
      )
    } catch (e) {
      setAsk({ message: `AI生成标题失败：${e instanceof Error ? e.message : e}`, onOk: () => {} })
    } finally {
      setTitling(false)
    }
  }

  const restorePreTidy = () => {
    if (preTidy == null) return
    setDraft((d) =>
      d ? { ...d, title: preTidy.title, body: preTidy.body, tags: [...preTidy.tags], symbol: preTidy.symbol } : d,
    )
    setPreTidy(null)
    setPreview(false)
  }

  const commitDraft = async () => {
    if (!draft) return
    if (!draft.title.trim()) {
      setAsk({ message: '「重点」不能为空——它是笔记在目录里的标题', onOk: () => {} })
      return
    }
    setSaving(true)
    try {
      await saveNote({ ...draft, symbol: splitSymbols(draft.symbol).join(',') })
      setNotes(await loadNotes())
      setSelectedId(draft.id)
      removeDraft(draft.id)
      setDraft(null)
    } catch (e) {
      setAsk({ message: '保存失败，草稿已保留。' + String(e), onOk: () => {} })
    } finally {
      setSaving(false)
    }
  }

  const removeNote = (n: TradeNote) => {
    setAsk({
      message: `删除笔记「${n.title}」移入回收站？正文和图片可从回收站恢复。`,
      onOk: async () => {
        await deleteNote(n.id)
        setNotes(await loadNotes())
        if (selectedId === n.id) setSelectedId(null)
        removeDraft(n.id)
        if (draft?.id === n.id) setDraft(null)
      },
    })
  }

  /** 编辑区粘贴：截图直接入图（文字粘贴不受影响） */
  const onPaste = async (e: ClipboardEvent) => {
    if (!draft) return
    const items = e.clipboardData?.items
    if (!items) return
    const imgs: File[] = []
    for (const it of items) {
      if (it.type.startsWith('image/')) {
        const f = it.getAsFile()
        if (f) imgs.push(f)
      }
    }
    if (imgs.length === 0) return
    e.preventDefault()
    for (const f of imgs) {
      try {
        const name = await saveImage(f)
        setDraft((d) => (d ? { ...d, images: [...d.images, name] } : d))
      } catch (err) {
        setAsk({ message: `图片保存失败：${err instanceof Error ? err.message : err}`, onOk: () => {} })
      }
    }
  }

  const removeImage = (name: string) => {
    setDraft((d) => (d ? { ...d, images: d.images.filter((i) => i !== name) } : d))
  }

  if (!notesAvailable()) {
    return (
      <div className="stats-view ws-notes">
        <div className="sv-head ws-records-heading">
          <h2 className="sv-title">研究笔记</h2>
          <button className="mode-btn" onClick={onClose}>
            返回看盘
          </button>
        </div>
        <div className="nv-empty">笔记功能需要在桌面应用中使用（npm run dev 或打包版）</div>
      </div>
    )
  }

  return (
    <div className="stats-view ws-notes">
      <div className="sv-head ws-records-heading">
        <h2 className="sv-title">研究笔记</h2>
        <div className="sv-actions">
          <button className="mode-btn" onClick={onClose}>返回看盘</button>
          {storedDrafts.length > 0 && <select aria-label="恢复笔记草稿" className="nv-resume" value={draft?.id ?? ''} onChange={e => {
            const item = storedDrafts.find(d => d.id === e.target.value)
            if (!item) return
            setDraft(item); setSelectedId(notes.some(n => n.id === item.id) ? item.id : null)
            setPreview(false); setPreTidy(null); setCustomSource(false); setCustomChannel(false)
          }}>
            <option value="" disabled>草稿箱 · {storedDrafts.length}</option>
            {storedDrafts.map(d => <option key={d.id} value={d.id}>草稿 · {d.title.slice(0,22) || '未命名'}</option>)}
          </select>}
          <button className="mode-btn" onClick={()=>showArchive(null)}>回收站</button>
          <button className="nv-new" onClick={startNew}>＋ 新建笔记</button>
        </div>
      </div>

      {compare&&onResearchPlan&&<ResearchCompare notes={notes} symbol={splitSymbols(selected?.symbol)[0]||'BTCUSDT'} initial={selected??undefined} close={()=>showCompare(false)} plan={onResearchPlan} onAi={()=>{showCompare(false);onAi?.()}}
        open={(next,id)=>{
          showCompare(false);setPreTidy(null);setPreview(false);setCustomSource(false);setCustomChannel(false)
          setDraft(next??null);setSelectedId(id??null);setSourceFilter('全部');setChannelFilter('全部')
          setQuery('');setAsset('');setTag('');setSince('');setUntil('')
        }}/>}
      {noteError&&<p role="alert">{noteError}</p>}
      {archive!==undefined&&<NoteArchive id={archive} onClose={()=>showArchive(undefined)} onRestore={async id=>{
        const changed=await loadNotes()
        setNotes(changed);setDraft(null);setSelectedId(id);setSourceFilter('全部');setChannelFilter('全部')
        setQuery('');setAsset('');setTag('');setSince('');setUntil('');showArchive(undefined)
      }}/>}
      <div className="nv-body">
        {/* 左：目录 */}
        <div className="nv-list">
          <div className="nv-list-tools">
            <div className="nv-browse-tabs" role="group" aria-label="笔记范围">
              {[['全部', '全部'], ['我', '我的']].map(([source, name]) => (
                <button key={source} className={source === sourceFilter ? 'active' : undefined} aria-pressed={source === sourceFilter} onClick={() => setSourceFilter(source)}>
                  {name}
                </button>
              ))}
            </div>
            <input
              className="nv-search"
              aria-label="搜索笔记"
              placeholder="搜索标题、正文、品种或标签"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <details className="nv-more" open={!!(asset || tag || since || until) || undefined}>
              <summary>品种、标签和日期{(asset || tag || since || until) ? ' · 已筛选' : ''}</summary>
              <div>
                <select aria-label="筛选品种" value={asset} onChange={e => setAsset(e.target.value)}><option value="">全部品种</option>{[...new Set(notes.flatMap(n => splitSymbols(n.symbol)))].sort().map(s => <option key={s}>{s}</option>)}</select>
                <select aria-label="筛选标签" value={tag} onChange={e => setTag(e.target.value)}><option value="">全部标签</option>{allTags.map(t => <option key={t} value={t}>#{t}</option>)}</select>
                <input type="date" aria-label="笔记开始日期" value={since} onChange={e => setSince(e.target.value)} />
                <input type="date" aria-label="笔记结束日期" value={until} min={since} onChange={e => setUntil(e.target.value)} />
                <button onClick={() => { setAsset(''); setTag(''); setSince(''); setUntil('') }}>清除筛选</button>
              </div>
            </details>
            <div className="nv-browse-filters">
              <select aria-label="笔记来源" value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
                <option value="全部">全部来源</option>
                <option value="我">我的笔记</option>
                {sources.filter((name) => name !== '全部' && name !== '我').map((name) => <option key={name}>{name}</option>)}
              </select>
              {channels.length > 0 && (
                <select aria-label="笔记分类" value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)}>
                  {channels.map((name) => <option key={name} value={name}>{name === '全部' ? '全部分类' : name}</option>)}
                </select>
              )}
            </div>
          </div>
          <div className="nv-timeline">
            <div className="nv-list-count">{sourceFilter === '我' ? '我的笔记' : sourceFilter === '全部' ? '全部笔记' : sourceFilter}<span>{filtered.length}</span></div>
            {groups.length === 0 && <div className="nv-empty">{notes.length === 0 ? '还没有笔记' : '当前筛选下没有笔记'}</div>}
            {groups.map((g) => (
              <div key={g.day}>
                <div className="nv-day">{g.day}</div>
                {g.items.map((n) => (
                  <button type="button"
                    key={n.id}
                    className={n.id === selectedId && !draft ? 'nv-item on' : 'nv-item'}
                    aria-pressed={n.id === selectedId && !draft}
                    onClick={() => {
                      setDraft(null)
                      setSelectedId(n.id)
                    }}
                  >
                    <span className="nv-item-title">
                      <span className="nv-item-time">{fmtTime(n.marketTs)}</span> · {n.title || '（无标题）'}
                    </span>
                    <span className="nv-item-meta">
                      <span className={n.source === '我' ? 'nv-badge me' : 'nv-badge nv-source-badge'} style={noteBadgeColor(n.source)}>
                        {n.source}
                      </span>
                      {n.channel && <span className="nv-badge nv-ch">{n.channel}</span>}
                      {n.symbol && (
                        <span className="nv-sym">
                          {splitSymbols(n.symbol).join(' / ')}
                          {n.timeframe ? ` · ${TIMEFRAMES.find((t) => t.key === n.timeframe)?.label ?? n.timeframe}` : ''}
                        </span>
                      )}
                      {n.images.length > 0 && <span className="nv-imgcount">🖼{n.images.length}</span>}
                      {n.tradeIds.length > 0 && <span className="nv-linked">🔗</span>}
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* 右：阅读 / 编辑 */}
        <div className="nv-detail" onPaste={onPaste}>
          {draft ? (
            <div className="nv-editor">
              <div className="nv-title-row">
                <input
                  className="nv-title-input"
                  placeholder="重点（一句话标题，必填）"
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  autoFocus
                />
                <button
                  className="mode-btn nv-title-ai"
                  onClick={aiMakeTitle}
                  disabled={titling || !draft.body.trim()}
                  title="AI根据正文生成「日期+重点」标题、标签和品种（覆盖当前标题、合并标签/品种，可用↩恢复）"
                >
                  {titling ? '✨ 生成中…' : '✨ 标题'}
                </button>
              </div>
              <div className="nv-editor-tools">
                <button className="mode-btn" onClick={insertTemplate} title="插入复盘骨架（行情/关键价位/判断/计划/教训），往里填即可">
                  📋 插入模板
                </button>
                <button
                  className="mode-btn"
                  onClick={aiTidy}
                  disabled={tidying || !draft.body.trim()}
                  title="随手写完点这里：AI只做排版整理（分段/加粗/列表/表格），不改事实和数字；标题和标签用标题旁的✨按钮生成"
                >
                  {tidying ? '✨ 整理中…' : '✨ AI整理'}
                </button>
                {preTidy != null && (
                  <button className="mode-btn" onClick={restorePreTidy} title="恢复AI整理前的标题/标签/品种/原文">
                    ↩ 恢复原文
                  </button>
                )}
                <button
                  className={preview ? 'mode-btn im-open' : 'mode-btn'}
                  onClick={() => setPreview((v) => !v)}
                  title="预览Markdown渲染效果"
                >
                  👁 预览
                </button>
              </div>
              {preview ? (
                <div className="nv-preview" onClick={() => setPreview(false)} title="点击返回编辑">
                  <Md text={draft.body || '（空）'} />
                </div>
              ) : (
                <textarea
                  ref={bodyRef}
                  className="nv-body-input"
                  placeholder="正文随手写就行——写完点「✨ AI整理」自动排版，或用「📋 插入模板」按骨架填。截图 Ctrl+V 直接粘贴"
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
              )}
              {draft.images.length > 0 && (
                <div className="nv-images">
                  {draft.images.map((name) => (
                    <div className="nv-thumb" key={name}>
                      {imgCache[name] ? (
                        <img src={imgCache[name]} onClick={() => setLightbox(imgCache[name])} />
                      ) : (
                        <div className="nv-thumb-loading">…</div>
                      )}
                      <button className="nv-thumb-x" title="移除图片" onClick={() => removeImage(name)}>
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <details className="nv-properties">
                <summary>行情时间、来源、品种与标签</summary>
                <div className="nv-fields">
                  <label>
                    行情时间
                    <input
                      type="datetime-local"
                      value={tsToInputValue(draft.marketTs)}
                      onChange={(e) => setDraft({ ...draft, marketTs: inputValueToTs(e.target.value) })}
                    />
                  </label>
                  <label>
                    来源
                    {customSource ? (
                      <input
                        autoFocus
                        value={draft.source}
                        onChange={(e) => setDraft({ ...draft, source: e.target.value })}
                        placeholder="输入新来源名"
                      />
                    ) : (
                      <select
                        value={draft.source}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomSource(true)
                            setDraft({ ...draft, source: '' })
                          } else {
                            setDraft({ ...draft, source: e.target.value })
                          }
                        }}
                      >
                        {(draft.source && !sourceOptions.includes(draft.source)
                          ? [draft.source, ...sourceOptions]
                          : sourceOptions
                        ).map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                        <option value="__custom__">＋ 新来源…</option>
                      </select>
                    )}
                  </label>
                  <label>
                    分类
                    {customChannel ? (
                      <input
                        autoFocus
                        value={draft.channel ?? ''}
                        onChange={(e) => setDraft({ ...draft, channel: e.target.value })}
                        placeholder="输入新分类名"
                      />
                    ) : (
                      <select
                        value={draft.channel ?? ''}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomChannel(true)
                            setDraft({ ...draft, channel: '' })
                          } else {
                            setDraft({ ...draft, channel: e.target.value })
                          }
                        }}
                        title="可按文章、直播或课程等渠道筛选"
                      >
                        <option value="">--</option>
                        {(draft.channel && !channelOptions.includes(draft.channel)
                          ? [draft.channel, ...channelOptions]
                          : channelOptions
                        ).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                        <option value="__custom__">＋ 新分类…</option>
                      </select>
                    )}
                  </label>
                  <label>
                    品种
                    <input
                      value={draft.symbol ?? ''}
                      onChange={(e) => setDraft({ ...draft, symbol: e.target.value.toUpperCase().replace(/[，、]/g, ',') })}
                      placeholder="BTCUSDT,ETHUSDT（选填，可多个）"
                    />
                  </label>
                  <label>
                    周期
                    <select
                      value={draft.timeframe ?? ''}
                      onChange={(e) => setDraft({ ...draft, timeframe: e.target.value })}
                    >
                      <option value="">--</option>
                      {TIMEFRAMES.map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    标签
                    <input
                      value={draft.tags.join(',')}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tags: e.target.value.split(/[,，]/).map((t) => t.trim()).filter(Boolean),
                        })
                      }
                      placeholder="弹簧,吸筹C（逗号分隔）"
                    />
                  </label>
                  {tagSuggestions.length > 0 && (
                    <div
                      key={isNewDraft ? 'new-tags' : 'edit-tags'}
                      className={isNewDraft ? 'nv-tag-picker nv-tag-picker-limited' : 'nv-tag-picker'}
                      ref={isNewDraft ? newTagPickerRef : undefined}
                    >
                      {tagSuggestions.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className={draft.tags.includes(t) ? 'nv-chip on' : 'nv-chip'}
                          onClick={() => toggleTag(t)}
                          title={draft.tags.includes(t) ? `点击移除标签 #${t}` : `点击加上标签 #${t}`}
                        >
                          #{t}
                        </button>
                      ))}
                    </div>
                  )}
                  {draft.tradeIds.length > 0 && (
                    <span className="nv-linked-chip" title="保存后可从统计页🔗跳回，K线复盘时同屏显示">
                      🔗 关联交易 ×{draft.tradeIds.length}
                      <button onClick={() => setDraft({ ...draft, tradeIds: [] })} title="解除关联">
                        ✕
                      </button>
                    </span>
                  )}
                </div>
              </details>
              <div className="nv-editor-btns">
                <button className="nv-save" onClick={commitDraft} disabled={saving}>
                  {saving ? '保存中…' : '保存笔记'}
                </button>
                <button className="mode-btn" onClick={() => setDraft(null)}>暂存</button>
                <button className="mode-btn" disabled={saving} onClick={() => setAsk({message: '丢弃这份未保存的草稿？已保存的笔记不受影响。', onOk: () => { removeDraft(draft.id); setDraft(null) }})}>丢弃草稿</button>
                <small role="status">{draftSafe ? '草稿已自动保存' : '磁盘存储失败，仅在本次运行中保留'}</small>
              </div>
            </div>
          ) : selected ? (
            <div className="nv-reader">
              <div className="nv-reader-head">
                <h3>{selected.title}</h3>
                <div className="nv-reader-btns">
                  <button className="mode-btn" onClick={()=>showArchive(selected.id)}>版本记录</button>
                  {onTraining&&selected.trainingLink&&<button className="mode-btn" onClick={()=>onTraining(selected.trainingLink!)}>{selected.trainingLink.round?'回看训练原局':'打开训练报告'}</button>}
                  {onResearchPlan&&!selected.trainingLink&&<button className="mode-btn" onClick={()=>showCompare(true)}>观点对照</button>}
                  {onPlan&&!selected.trainingLink&&<button className="mode-btn" onClick={()=>onPlan(selected)}>生成交易计划</button>}
                  {onViewTrade && selected.tradeIds.length > 0 && (
                    <button
                      className="mode-btn"
                      onClick={() => onViewTrade(selected.tradeIds[0], selected.id)}
                      title="跳到关联交易的K线复盘（标注开/加/减/平点位）"
                    >
                      查看关联交易
                    </button>
                  )}
                  <button className="mode-btn" onClick={() => startEdit(selected)}>
                    编辑
                  </button>
                  <button className="mode-btn nv-del" onClick={() => removeNote(selected)}>
                    删除
                  </button>
                </div>
              </div>
              <div className="nv-reader-meta">
                <span>行情时间 {fmtFull(selected.marketTs)}</span>
                <span className={selected.source === '我' ? 'nv-badge me' : 'nv-badge nv-source-badge'} style={noteBadgeColor(selected.source)}>
                  {selected.source}
                </span>
                {selected.channel && <span className="nv-badge nv-ch">{selected.channel}</span>}
                {selected.symbol && (
                  <span className="nv-sym">
                    {splitSymbols(selected.symbol).join(' / ')}
                    {selected.timeframe
                      ? ` · ${TIMEFRAMES.find((t) => t.key === selected.timeframe)?.label ?? selected.timeframe}`
                      : ''}
                  </span>
                )}
                {selected.tags.map((t) => (
                  <span className="nv-tag" key={t}>
                    #{t}
                  </span>
                ))}
              </div>
              <div className="nv-reader-body">
                <Md text={selected.body || '（无正文）'} />
              </div>
              {selected.images.length > 0 && (
                <div className="nv-images">
                  {selected.images.map((name) => (
                    <div className="nv-thumb" key={name}>
                      {imgCache[name] ? (
                        <img src={imgCache[name]} onClick={() => setLightbox(imgCache[name])} />
                      ) : (
                        <div className="nv-thumb-loading">…</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div className="nv-reader-foot">
                创建 {fmtFull(selected.createdTs)}
                {selected.updatedTs !== selected.createdTs && ` · 更新 ${fmtFull(selected.updatedTs)}`}
              </div>
            </div>
          ) : (
            <div className="nv-empty">
              ← 从左侧选择一条笔记，或点「＋ 新建笔记」
              <div className="nv-empty-tip">标题 = 时间点 + 重点；截图可在编辑时 Ctrl+V 直接粘贴</div>
            </div>
          )}
        </div>
      </div>


      {lightbox && (
        <ImageLightbox
          urls={neededImages.map((n) => imgCache[n]).filter(Boolean)}
          initial={lightbox}
          onClose={() => setLightbox(null)}
        />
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
