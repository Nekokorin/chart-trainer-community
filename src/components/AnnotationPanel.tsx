import { VpvrSettings } from '../lib/overlays'

/** 单个标注的管理元数据（颜色/透明度通过 overrideOverlay 应用到图上） */
export interface AnnMeta {
  id: string
  tool: string
  label: string
  visible: boolean
  borderColor: string
  fillColor: string
  lineOpacity: number // 0~1 线条/边框
  fillOpacity: number // 0~1 填充
  lineStyle: 'solid' | 'dashed'
  lineSize: number // 1~4 px
  /** VPVR 专属设置（仅 tool==='vpvr'） */
  vpvr?: VpvrSettings
  /** 计划线专属（仅 tool==='planLine'）：文字与颜色，撤销/恢复重建时要带上 */
  plan?: { text?: string; color?: string }
  /**
   * 归一化坐标点：落在K线上的点为真实时间戳，落在最后一根K线右侧空白区的点
   * 为按当时周期外推的虚拟时间戳。切周期重建时据此重新定位（库对未来点只存索引会移位）
   */
  pts?: { ts: number; value?: number }[]
}

interface PanelProps {
  annotations: AnnMeta[]
  selectedId: string | null
  savedCount: number
  showStore: boolean
  storeMsg: string | null
  onSave: () => void
  onRestore: () => void
  onSelect: (id: string) => void
  onToggleVisible: (id: string) => void
  onDelete: (id: string) => void
}

/** 右侧常驻的标注管理停靠栏：列表 + 显隐 + 删除 + 按标的存档；样式编辑在点中标注后的浮动条里 */
export default function AnnotationPanel({
  annotations,
  selectedId,
  savedCount,
  showStore,
  storeMsg,
  onSave,
  onRestore,
  onSelect,
  onToggleVisible,
  onDelete,
}: PanelProps) {
  return (
    <div className="ann-dock">
      <div className="ann-head">标注管理（{annotations.length}）</div>
      {showStore && (
        <div className="ann-store">
          <button onClick={onSave} disabled={annotations.length === 0} title="把当前图上全部标注存档到该标的（覆盖旧存档）">
            💾 保存
          </button>
          <button onClick={onRestore} disabled={savedCount === 0} title="恢复该标的的存档标注（替换当前图上的标注）">
            📂 恢复{savedCount > 0 && `（${savedCount}）`}
          </button>
        </div>
      )}
      {storeMsg && <div className="ann-store-msg">{storeMsg}</div>}
      {annotations.length === 0 ? (
        <div className="ann-empty">
          还没有标注
          <br />
          用左侧工具画一个
        </div>
      ) : (
        <div className="ann-list">
          {annotations.map((a) => (
            <div className={a.id === selectedId ? 'ann-row selected' : 'ann-row'} key={a.id}>
              <button
                className={a.visible ? 'ann-eye' : 'ann-eye off'}
                title={a.visible ? '隐藏' : '显示'}
                onClick={() => onToggleVisible(a.id)}
              >
                {a.visible ? '👁' : '·'}
              </button>
              <span
                className={a.visible ? 'ann-label' : 'ann-label off'}
                title="点击打开样式设置"
                onClick={() => onSelect(a.id)}
              >
                {a.label}
              </span>
              <span className="ann-swatch" style={{ background: a.borderColor, opacity: Math.max(a.lineOpacity, 0.3) }} />
              <button className="ann-del" title="删除" onClick={() => onDelete(a.id)}>
                删
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

interface EditorProps {
  ann: AnnMeta
  onChange: (id: string, patch: Partial<AnnMeta>) => void
  onDelete: (id: string) => void
  onClose: () => void
}

/** 点中标注后弹出的浮动样式条（TradingView式）；VPVR 有专属调整模式 */
export function AnnStyleEditor({ ann, onChange, onDelete, onClose }: EditorProps) {
  if (ann.tool === 'vpvr' && ann.vpvr) {
    const v = ann.vpvr
    const patch = (p: Partial<VpvrSettings>) => onChange(ann.id, { vpvr: { ...v, ...p } })
    return (
      <div className="ann-style-bar">
        <span className="asb-label">{ann.label}</span>
        <label className="asb-slider" title="价格档数">
          档
          <select className="asb-select" value={v.rows} onChange={(e) => patch({ rows: Number(e.target.value) })}>
            {[12, 24, 36, 48, 72].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label title="上涨量颜色">
          涨<input type="color" value={v.upColor} onChange={(e) => patch({ upColor: e.target.value })} />
        </label>
        <label title="下跌量颜色">
          跌<input type="color" value={v.dnColor} onChange={(e) => patch({ dnColor: e.target.value })} />
        </label>
        <label className="asb-slider" title="量柱透明度">
          柱
          <input
            type="range"
            min={10}
            max={90}
            value={Math.round(v.barOpacity * 100)}
            onChange={(e) => patch({ barOpacity: Number(e.target.value) / 100 })}
          />
          <span>{Math.round(v.barOpacity * 100)}%</span>
        </label>
        <button className="asb-del" title="删除该标注" onClick={() => onDelete(ann.id)}>
          🗑
        </button>
        <button className="asb-close" onClick={onClose}>
          ×
        </button>
      </div>
    )
  }
  return (
    <div className="ann-style-bar">
      <span className="asb-label">{ann.label}</span>
      <label title="边框/线条颜色">
        <input type="color" value={ann.borderColor} onChange={(e) => onChange(ann.id, { borderColor: e.target.value })} />
      </label>
      <label className="asb-slider" title="线条透明度">
        线
        <input
          type="range"
          min={10}
          max={100}
          value={Math.round(ann.lineOpacity * 100)}
          onChange={(e) => onChange(ann.id, { lineOpacity: Number(e.target.value) / 100 })}
        />
        <span>{Math.round(ann.lineOpacity * 100)}%</span>
      </label>
      <select
        className="asb-select"
        title="线型"
        value={ann.lineStyle}
        onChange={(e) => onChange(ann.id, { lineStyle: e.target.value as 'solid' | 'dashed' })}
      >
        <option value="solid">实线</option>
        <option value="dashed">虚线</option>
      </select>
      <select
        className="asb-select"
        title="线宽"
        value={ann.lineSize}
        onChange={(e) => onChange(ann.id, { lineSize: Number(e.target.value) })}
      >
        {[1, 2, 3, 4].map((n) => (
          <option key={n} value={n}>
            {n}px
          </option>
        ))}
      </select>
      <label title="填充颜色">
        <input type="color" value={ann.fillColor} onChange={(e) => onChange(ann.id, { fillColor: e.target.value })} />
      </label>
      <label className="asb-slider" title="填充透明度">
        填
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(ann.fillOpacity * 100)}
          onChange={(e) => onChange(ann.id, { fillOpacity: Number(e.target.value) / 100 })}
        />
        <span>{Math.round(ann.fillOpacity * 100)}%</span>
      </label>
      <button className="asb-del" title="删除该标注" onClick={() => onDelete(ann.id)}>
        🗑
      </button>
      <button className="asb-close" onClick={onClose}>
        ×
      </button>
    </div>
  )
}
