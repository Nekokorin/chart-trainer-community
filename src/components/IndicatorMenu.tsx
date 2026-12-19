import { useState } from 'react'
import { ActiveIndicator, INDICATORS, parseParams } from '../lib/indicators'

interface Props {
  active: ActiveIndicator[]
  onToggle: (name: string) => void
  onParams: (name: string, params: number[]) => void
}

/** 指标勾选列表（纯内容，无下拉外壳）：嵌在顶栏功能菜单的"指标"折叠区里 */
export default function IndicatorList({ active, onToggle, onParams }: Props) {
  // 每个指标的参数输入草稿（提交时才应用）
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const activeOf = (name: string) => active.find((a) => a.name === name)

  const commitParams = (name: string) => {
    const draft = drafts[name]
    if (draft == null) return
    onParams(name, parseParams(draft))
    setDrafts((d) => {
      const next = { ...d }
      delete next[name]
      return next
    })
  }

  const renderSection = (pane: 'main' | 'sub', title: string) => (
    <>
      <div className="im-section">{title}</div>
      {INDICATORS.filter((d) => d.pane === pane).map((d) => {
        const act = activeOf(d.name)
        const draft = drafts[d.name]
        return (
          <div className="im-row" key={d.name}>
            <label className="im-check">
              <input type="checkbox" checked={!!act} onChange={() => onToggle(d.name)} />
              {d.label}
            </label>
            {act && (
              <input
                className="im-params"
                title={d.paramHint}
                placeholder={d.paramHint}
                value={draft ?? act.params.join(',')}
                onChange={(e) => setDrafts((m) => ({ ...m, [d.name]: e.target.value }))}
                onBlur={() => commitParams(d.name)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitParams(d.name)
                }}
              />
            )}
          </div>
        )
      })}
    </>
  )

  return (
    <>
      {renderSection('main', '主图叠加')}
      {renderSection('sub', '副图指标')}
      <div className="im-tip">参数改完按回车或点别处生效</div>
    </>
  )
}
