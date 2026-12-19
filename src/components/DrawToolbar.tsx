import { useEffect, useRef, useState } from 'react'
import { TOOL_GROUPS, WYCKOFF_MARKS } from '../lib/overlays'

interface Props {
  activeTool: string | null
  magnetOn: boolean
  annotationsVisible: boolean
  managerOpen: boolean
  onStartDraw: (tool: string, extendData?: string) => void
  onToggleMagnet: () => void
  onToggleVisible: () => void
  onToggleManager: () => void
  onUndo: () => void
  onClear: () => void
}

export default function DrawToolbar(props: Props) {
  const { activeTool } = props
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [textOpen, setTextOpen] = useState(false)
  const [textValue, setTextValue] = useState('')
  // 每组记住最近用过的工具，组按钮显示它的图标
  const [groupCurrent, setGroupCurrent] = useState<Record<string, string>>({})
  const barRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenGroup(null)
        setTextOpen(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  const closeAll = () => {
    setOpenGroup(null)
    setTextOpen(false)
  }

  const pickTool = (groupId: string, toolKey: string, extendData?: string) => {
    setGroupCurrent((m) => ({ ...m, [groupId]: toolKey }))
    props.onStartDraw(toolKey, extendData)
    closeAll()
  }

  const submitText = () => {
    const t = textValue.trim()
    if (t) {
      props.onStartDraw('textMark', t)
      setTextValue('')
    }
    setTextOpen(false)
  }

  return (
    <div className="draw-toolbar" ref={barRef}>
      {TOOL_GROUPS.map((g) => {
        const currentKey = groupCurrent[g.id] ?? g.tools[0].key
        const current = g.tools.find((t) => t.key === currentKey) ?? g.tools[0]
        const groupActive = g.tools.some((t) => t.key === activeTool)
        return (
          <div className="dt-flyout-anchor" key={g.id}>
            <button
              className={groupActive || openGroup === g.id ? 'dt-btn active' : 'dt-btn'}
              title={`${g.title}（${current.name}）`}
              onClick={() => {
                if (g.tools.length === 1) {
                  pickTool(g.id, g.tools[0].key)
                } else {
                  setTextOpen(false)
                  setOpenGroup((v) => (v === g.id ? null : g.id))
                }
              }}
            >
              {current.icon}
              {g.tools.length > 1 && <span className="dt-caret">▸</span>}
            </button>
            {openGroup === g.id && (
              <div className="dt-flyout dt-tool-list">
                <div className="dt-flyout-title">{g.title}</div>
                {g.tools.map((t) => (
                  <button
                    key={t.key}
                    className={activeTool === t.key ? 'dt-tool active' : 'dt-tool'}
                    onClick={() => pickTool(g.id, t.key)}
                  >
                    <span className="dt-tool-icon">{t.icon}</span>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}

      <div className="dt-flyout-anchor">
        <button
          className={textOpen ? 'dt-btn active' : 'dt-btn'}
          title="文字标注"
          onClick={() => {
            setOpenGroup(null)
            setTextOpen((v) => !v)
          }}
        >
          T
        </button>
        {textOpen && (
          <div className="dt-flyout">
            <input
              autoFocus
              value={textValue}
              placeholder="标注文字，回车后点图放置"
              onChange={(e) => setTextValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitText()
                if (e.key === 'Escape') setTextOpen(false)
              }}
            />
          </div>
        )}
      </div>

      <div className="dt-flyout-anchor">
        <button
          className={openGroup === 'wyckoff' ? 'dt-btn active' : 'dt-btn'}
          title="威科夫阶段标记"
          onClick={() => {
            setTextOpen(false)
            setOpenGroup((v) => (v === 'wyckoff' ? null : 'wyckoff'))
          }}
        >
          W
        </button>
        {openGroup === 'wyckoff' && (
          <div className="dt-flyout dt-wyckoff">
            {WYCKOFF_MARKS.map((m) => (
              <button key={m} onClick={() => pickTool('wyckoff', 'textMark', m)}>
                {m}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="dt-sep" />

      <button
        className={props.magnetOn ? 'dt-btn active' : 'dt-btn'}
        title="磁吸：画线时吸附K线的开高低收"
        onClick={props.onToggleMagnet}
      >
        🧲
      </button>
      <button
        className="dt-btn"
        title={props.annotationsVisible ? '隐藏全部标注' : '显示全部标注'}
        onClick={props.onToggleVisible}
      >
        {props.annotationsVisible ? '👁' : '‿'}
      </button>
      <button
        className={props.managerOpen ? 'dt-btn active' : 'dt-btn'}
        title="标注管理：单独控制每个标注的显示/颜色/透明度"
        onClick={props.onToggleManager}
      >
        📋
      </button>

      <div className="dt-sep" />

      <button className="dt-btn" title="撤销上一步标注操作（Ctrl+Z）：移动/新建/删除/改样式都能撤" onClick={props.onUndo}>
        ↩
      </button>
      <button
        className="dt-btn"
        title="清空全部标注（右键点标注=单删，选中后按Delete也可）"
        onClick={props.onClear}
      >
        🗑
      </button>

    </div>
  )
}
