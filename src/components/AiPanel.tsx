import { useEffect, useRef, useState } from 'react'
import { AiConfig, activeProfile, saveAiConfig } from '../lib/aiConfig'
import { AI_LENSES, lensByKey } from '../lib/aiLenses'
import {
  AiOverlaySpec,
  buildAnalysisMessages,
  ChatMessage,
  chatCompletion,
  itemsToSpecs,
  parseAnalysisReply,
  UserAnnLite,
} from '../lib/aiClient'
import { Kline } from '../lib/binance'
import { fetchRange } from '../lib/dataCache'
import { TimeframeKey } from '../lib/timeframes'
import Md from './Md'

interface Props {
  config: AiConfig
  onConfigChange: (cfg: AiConfig) => void
  bars: Kline[] // 当前可见K线（回放/盲测下已经是遮蔽后的）
  market: string
  symbol: string // 盲测遮蔽时传"未知"
  timeframe: string
  hidden: boolean // 盲测遮蔽中（K线数据不带日期）
  userAnnotations: UserAnnLite[]
  onApplyAnnotations: (specs: AiOverlaySpec[], mode: 'replace' | 'append') => void
  onClearAiAnnotations: () => void
  onOpenSettings: () => void
  onClose: () => void
}

interface ThreadMsg {
  role: 'user' | 'assistant'
  text: string
}

function toDateStr(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export default function AiPanel(props: Props) {
  const { config } = props
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [thread, setThread] = useState<ThreadMsg[]>([])
  const [input, setInput] = useState('')
  const [lastMarkCount, setLastMarkCount] = useState(0)
  // 分析范围选择器
  const [rangeOpen, setRangeOpen] = useState(false)
  const [nStr, setNStr] = useState(String(config.barsCount))
  const [dFrom, setDFrom] = useState('')
  const [dTo, setDTo] = useState('')
  // 实际分析的范围（透明展示，防止和预期不符）
  const [analyzedRange, setAnalyzedRange] = useState<string | null>(null)
  // 全程完整结构标注（选日期时默认开）
  const [fullRange, setFullRange] = useState(false)
  // 完整API对话历史（含system和K线数据），追问时全量携带
  const apiMsgsRef = useRef<ChatMessage[]>([])
  // 本轮分析用的K线切片（追问返回的标注按它映射序号→时间）
  const barsUsedRef = useRef<Kline[]>([])
  const threadBoxRef = useRef<HTMLDivElement>(null)

  const profile = activeProfile(config)

  useEffect(() => {
    const el = threadBoxRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [thread, busy])

  const setLens = (lens: string) => {
    const next = { ...config, lens }
    saveAiConfig(next)
    props.onConfigChange(next)
  }

  const setActive = (id: string) => {
    const next = { ...config, activeId: id }
    saveAiConfig(next)
    props.onConfigChange(next)
  }

  const applyReply = (reply: string, mode: 'replace' | 'append') => {
    const { text, items } = parseAnalysisReply(reply, barsUsedRef.current)
    const specs = items.length > 0 ? itemsToSpecs(items, barsUsedRef.current) : []
    if (specs.length > 0) {
      setLastMarkCount(specs.length)
      props.onApplyAnnotations(specs, mode)
    } else if (mode === 'replace') {
      setLastMarkCount(0)
    }
    return text
  }

  /** 点分析按钮 → 先选范围 */
  const analyze = () => {
    if (!profile) {
      setError('还没有配置模型档案，点右上角 ⚙ 去添加')
      return
    }
    if (props.bars.length < 30) {
      setError('可见K线太少，无法分析')
      return
    }
    setError(null)
    setRangeOpen(true)
  }

  /** 按选择的范围取K线：日期模式会向交易所补拉历史，超上限明确报错不静默截断 */
  const computeRangeBars = async (): Promise<Kline[]> => {
    const CAP = 800
    if (!props.hidden && (dFrom.trim() || dTo.trim())) {
      const f = dFrom.trim() ? Date.parse(dFrom.trim()) : props.bars[0]?.timestamp ?? 0
      const t = dTo.trim()
        ? Date.parse(dTo.trim()) + 86_400_000
        : (props.bars[props.bars.length - 1]?.timestamp ?? Date.now()) + 1
      // 已加载数据覆盖不到起点时，向交易所补拉
      let list: Kline[]
      if (props.bars.length > 0 && f >= props.bars[0].timestamp) {
        list = props.bars.filter((b) => b.timestamp >= f && b.timestamp <= t)
      } else {
        list = await fetchRange(props.symbol, props.timeframe as TimeframeKey, f, t)
      }
      if (list.length > CAP) {
        throw new Error(
          `该日期范围在 ${props.timeframe} 周期有 ${list.length} 根K线，超过单次分析上限${CAP}根。请切换到更大的周期再分析（会更准），或缩小日期范围`,
        )
      }
      return list
    }
    const n = Math.max(30, Math.min(CAP, parseInt(nStr) || config.barsCount))
    return props.bars.slice(-n)
  }

  const doAnalyze = async () => {
    if (!profile) return
    setBusy(true)
    setError(null)
    let bars: Kline[]
    try {
      bars = await computeRangeBars()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
      return
    }
    if (bars.length < 30) {
      setError('该范围内K线不足30根，请调整范围')
      setBusy(false)
      return
    }
    setRangeOpen(false)
    setAnalyzedRange(
      `${toDateStr(bars[0].timestamp)} ~ ${toDateStr(bars[bars.length - 1].timestamp)} · ${bars.length}根 ${props.timeframe}`,
    )
    setThread([])
    try {
      const lens = lensByKey(config.lens)
      const lensPrompt =
        lens.key === 'custom' ? config.customLensPrompt.trim() || '你是专业交易分析师。' : lens.prompt
      barsUsedRef.current = bars
      const messages = buildAnalysisMessages(lensPrompt, bars, {
        market: props.market,
        symbol: props.symbol,
        timeframe: props.timeframe,
        hidden: props.hidden,
        fullRange,
        userAnnotations: props.userAnnotations,
      })
      const reply = await chatCompletion(profile, messages)
      apiMsgsRef.current = [...messages, { role: 'assistant', content: reply }]
      const text = applyReply(reply, 'replace')
      setThread([{ role: 'assistant', text }])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const send = async () => {
    const q = input.trim()
    if (!q || busy || !profile || apiMsgsRef.current.length === 0) return
    setInput('')
    setError(null)
    setThread((t) => [...t, { role: 'user', text: q }])
    setBusy(true)
    try {
      // 历史过长时裁剪：保留 system+K线数据 两条 + 最近12条
      let history = apiMsgsRef.current
      if (history.length > 16) history = [...history.slice(0, 2), ...history.slice(-12)]
      const msgs: ChatMessage[] = [
        ...history,
        {
          role: 'user',
          content: `${q}\n（如果需要在图上新增标注，只输出【新增部分】的\`\`\`json标注数组，之前画过的不要重复输出；不需要新标注就不输出json）`,
        },
      ]
      const reply = await chatCompletion(profile, msgs)
      apiMsgsRef.current = [...msgs, { role: 'assistant', content: reply }]
      const text = applyReply(reply, 'append')
      setThread((t) => [...t, { role: 'assistant', text }])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ai-panel">
      <div className="aip-head">
        <span className="aip-title">
          <span className="not-sakura">🤖</span>
          <span className="only-sakura icon-avatar">
            <span aria-hidden="true">✦</span>
          </span>
          AI 分析
        </span>
        <div>
          <button className="aip-gear" title="AI设置" onClick={props.onOpenSettings}>
            ⚙
          </button>
          <button className="op-x" onClick={props.onClose}>
            ×
          </button>
        </div>
      </div>

      <div className="aip-row">
        <label>
          视角
          <select value={config.lens} onChange={(e) => setLens(e.target.value)}>
            {AI_LENSES.map((l) => (
              <option key={l.key} value={l.key}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          模型
          <select value={profile?.id ?? ''} onChange={(e) => setActive(e.target.value)}>
            {config.profiles.length === 0 && <option value="">未配置</option>}
            {config.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}·{p.model}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="aip-actions">
        <button className="aip-go" onClick={analyze} disabled={busy}>
          {busy && thread.length === 0 ? '分析中…' : thread.length > 0 ? '重新分析' : '分析当前图表'}
        </button>
        <button onClick={props.onClearAiAnnotations} title="清除图上全部AI标注">
          清AI标注
        </button>
      </div>

      {rangeOpen && (
        <div className="aip-range">
          <div className="aip-range-title">选择分析范围</div>
          <div className="aip-range-chips">
            {[100, 200, 300, 500].map((n) => (
              <button
                key={n}
                className={nStr === String(n) && !dFrom && !dTo ? 'chip active' : 'chip'}
                onClick={() => {
                  setNStr(String(n))
                  setDFrom('')
                  setDTo('')
                }}
              >
                最近{n}根
              </button>
            ))}
            <button
              className={nStr === String(Math.min(800, props.bars.length)) && !dFrom && !dTo ? 'chip active' : 'chip'}
              onClick={() => {
                setNStr(String(Math.min(800, props.bars.length)))
                setDFrom('')
                setDTo('')
              }}
            >
              全部可见
            </button>
          </div>
          <div className="aip-range-row">
            <span>根数</span>
            <input value={nStr} onChange={(e) => setNStr(e.target.value)} placeholder="300" />
          </div>
          {!props.hidden && props.bars.length > 0 && (
            <div className="aip-range-row">
              <span>或日期</span>
              <input
                type="date"
                value={dFrom}
                min={toDateStr(props.bars[0].timestamp)}
                max={toDateStr(props.bars[props.bars.length - 1].timestamp)}
                onChange={(e) => {
                  setDFrom(e.target.value)
                  if (e.target.value) setFullRange(true)
                }}
              />
              <span>～</span>
              <input
                type="date"
                value={dTo}
                min={dFrom || toDateStr(props.bars[0].timestamp)}
                max={toDateStr(props.bars[props.bars.length - 1].timestamp)}
                onChange={(e) => setDTo(e.target.value)}
              />
            </div>
          )}
          <label className="aip-fullrange">
            <input type="checkbox" checked={fullRange} onChange={(e) => setFullRange(e.target.checked)} />
            全程完整结构标注（覆盖整个范围，不只标最近一段；标注上限16个）
          </label>
          <div className="aip-range-actions">
            <button className="aip-go" onClick={doAnalyze}>
              开始分析
            </button>
            <button onClick={() => setRangeOpen(false)}>取消</button>
          </div>
        </div>
      )}

      {thread.length === 0 && (
        <div className="aip-note">
          回放/盲测中只把已揭示的K线发给AI（无未来数据）；盲测时不告诉它品种名。分析后可以继续追问讨论。
        </div>
      )}

      {error && <div className="aip-error">{error}</div>}

      {config.lens === 'custom' && thread.length === 0 && (
        <textarea
          className="aip-customlens"
          rows={4}
          value={config.customLensPrompt}
          placeholder="自定义视角提示词：描述你要AI用什么方法论分析（如：用量价鉴别弹簧真假、区间破位定强弱……）"
          onChange={(e) => {
            const next = { ...config, customLensPrompt: e.target.value }
            saveAiConfig(next)
            props.onConfigChange(next)
          }}
        />
      )}

      {thread.length > 0 && (
        <div className="aip-thread" ref={threadBoxRef}>
          {analyzedRange && <div className="aip-range-info">分析范围：{analyzedRange}</div>}
          {lastMarkCount > 0 && (
            <div className="aip-marks">图上有 {lastMarkCount} 个AI标注（青色，讨论后有新判断会自动更新）</div>
          )}
          {thread.map((m, i) => (
            <div key={i} className={m.role === 'user' ? 'aip-msg user' : 'aip-msg'}>
              {m.role === 'user' ? m.text : <Md text={m.text} />}
            </div>
          ))}
          {busy && <div className="aip-msg pending">思考中…</div>}
        </div>
      )}

      {thread.length > 0 && (
        <div className="aip-input">
          <textarea
            rows={2}
            value={input}
            placeholder="和AI讨论：质疑它的判断、提出你的看法…（Enter发送，Shift+Enter换行）"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
          />
          <button onClick={send} disabled={busy || !input.trim()}>
            发送
          </button>
        </div>
      )}
    </div>
  )
}
