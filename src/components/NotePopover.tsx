import { PointerEvent as RPointerEvent, useEffect, useRef, useState } from 'react'
import { TradeNote, fmtFull, readImage, sourceBadgeStyle } from '../lib/notes'
import ImageLightbox from './ImageLightbox'
import Md from './Md'

interface Props {
  notes: TradeNote[]
  idx: number
  onIdxChange: (i: number) => void
  onOpenInNotes: (noteId: string) => void
  onViewTrade?: (tradeId: string) => void
  onClose: () => void
  /** 笔记点位上图（按当日整组）：价格/时间独立显示，共用一次AI解析结果 */
  chartPriceShown: boolean
  chartTimeShown: boolean
  chartLoading: 'price' | 'time' | 'refresh' | null
  chartErr: string | null
  chartInfo: string | null
  /** 全部/仅核心：true=连次要参考点位（importance 3）一起画 */
  chartAll: boolean
  onToggleChart: (action: 'price' | 'time' | 'refresh', dayNotes: TradeNote[]) => void
  onChartAll: () => void
}

/** K线上📝标记点击后的浮动阅读卡：同一根K线多条笔记可翻页 */
export default function NotePopover({
  notes,
  idx,
  onIdxChange,
  onOpenInNotes,
  onViewTrade,
  onClose,
  chartPriceShown,
  chartTimeShown,
  chartLoading,
  chartErr,
  chartInfo,
  chartAll,
  onToggleChart,
  onChartAll,
}: Props) {
  const note = notes[Math.min(idx, notes.length - 1)]
  const [imgCache, setImgCache] = useState<Record<string, string>>({})
  const [lightbox, setLightbox] = useState<string | null>(null)
  // 拖动：按住卡头拖走。用left/top覆盖定位而非transform——transform会把内部灯箱的fixed定位
  // 变成相对本卡（transform祖先成为fixed的containing block），放大图会被切坏
  const rootRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const dragRef = useRef<{ sx: number; sy: number; ol: number; ot: number } | null>(null)

  const onHeadDown = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return // 点按钮不算拖
    const el = rootRef.current
    if (!el) return
    dragRef.current = { sx: e.clientX, sy: e.clientY, ol: el.offsetLeft, ot: el.offsetTop }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onHeadMove = (e: RPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    const el = rootRef.current
    if (!d || !el) return
    const parent = el.parentElement
    let left = d.ol + e.clientX - d.sx
    let top = d.ot + e.clientY - d.sy
    // 至少留一角在图表区内，防止拖没了抓不回来
    if (parent) {
      left = Math.min(Math.max(left, 70 - el.offsetWidth), parent.clientWidth - 70)
      top = Math.min(Math.max(top, 0), parent.clientHeight - 40)
    }
    setPos({ left, top })
  }
  const onHeadUp = (e: RPointerEvent<HTMLDivElement>) => {
    dragRef.current = null
    e.currentTarget.releasePointerCapture(e.pointerId)
  }

  useEffect(() => {
    for (const name of note?.images ?? []) {
      if (imgCache[name] != null) continue
      readImage(name)
        .then((url) => setImgCache((m) => ({ ...m, [name]: url })))
        .catch(() => setImgCache((m) => ({ ...m, [name]: '' })))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note?.id])

  if (!note) return null

  return (
    <div
      className="note-pop"
      ref={rootRef}
      style={pos ? { left: pos.left, top: pos.top, right: 'auto' } : undefined}
    >
      <div
        className="note-pop-head"
        onPointerDown={onHeadDown}
        onPointerMove={onHeadMove}
        onPointerUp={onHeadUp}
        title="按住此处拖动"
      >
        <span className="note-pop-title" title={note.title}>
          📝 {note.title}
        </span>
        <div className="note-pop-nav">
          {notes.length > 1 && (
            <>
              <button disabled={idx <= 0} onClick={() => onIdxChange(idx - 1)}>
                ‹
              </button>
              <span>
                {idx + 1}/{notes.length}
              </span>
              <button disabled={idx >= notes.length - 1} onClick={() => onIdxChange(idx + 1)}>
                ›
              </button>
            </>
          )}
          <button onClick={onClose} title="关闭">
            ✕
          </button>
        </div>
      </div>
      <div className="note-pop-meta">
        <span>{fmtFull(note.marketTs)}</span>
        <span className={note.source === '我' ? 'nv-badge me' : 'nv-badge'} style={sourceBadgeStyle(note.source)}>
          {note.source}
        </span>
        {note.channel && <span className="nv-badge nv-ch">{note.channel}</span>}
        {note.tags.map((t) => (
          <span className="nv-tag" key={t}>
            #{t}
          </span>
        ))}
      </div>
      <div className="note-pop-body">
        <Md text={note.body || '（无正文）'} />
        {note.images.length > 0 && (
          <div className="note-pop-imgs">
            {note.images.map((name) =>
              imgCache[name] ? (
                <img key={name} src={imgCache[name]} onClick={() => setLightbox(imgCache[name])} />
              ) : (
                <div key={name} className="nv-thumb-loading">…</div>
              ),
            )}
          </div>
        )}
      </div>
      <div className="note-pop-btns">
        <button className="mode-btn" onClick={() => onOpenInNotes(note.id)}>
          在笔记页打开
        </button>
        {onViewTrade && note.tradeIds.length > 0 && (
          <button className="mode-btn" onClick={() => onViewTrade(note.tradeIds[0])} title="跳到这笔交易的K线复盘">
            📈 关联交易
          </button>
        )}
        <button
          className={chartPriceShown ? 'mode-btn note-chart-on' : 'mode-btn'}
          disabled={chartLoading != null}
          title="只显示这一天笔记里的价格点位和价格区间；与时间按钮共用一次AI解析结果。再点一次只关闭价格标记"
          onClick={() => onToggleChart('price', notes)}
        >
          {chartLoading === 'price'
            ? '📍 价格解析中…'
            : chartPriceShown
              ? '📍 价格 ✓'
              : notes.length > 1
                ? `📍 价格（${notes.length}条）`
                : '📍 价格上图'}
        </button>
        <button
          className={chartTimeShown ? 'mode-btn note-chart-on' : 'mode-btn'}
          disabled={chartLoading != null}
          title="只显示这一天笔记里的日期重点和时间窗口；与价格按钮共用一次AI解析结果。再点一次只关闭时间标记"
          onClick={() => onToggleChart('time', notes)}
        >
          {chartLoading === 'time'
            ? '🕒 时间解析中…'
            : chartTimeShown
              ? '🕒 时间 ✓'
              : notes.length > 1
                ? `🕒 时间（${notes.length}条）`
                : '🕒 时间上图'}
        </button>
        {(chartPriceShown || chartTimeShown) && (
          <>
            {chartPriceShown && (
              <button
                className="mode-btn"
                disabled={chartLoading != null}
                title={chartAll ? '收起次要参考点位，只保留核心（操作价位+关键结构）' : '连次要参考点位一起画（半透明淡显）'}
                onClick={onChartAll}
              >
                {chartAll ? '☰ 仅核心' : '☰ 全部'}
              </button>
            )}
            <button
              className="mode-btn"
              disabled={chartLoading != null}
              title="忽略缓存，重新提取价格点位和时间重点；当前显示开关保持不变"
              onClick={() => onToggleChart('refresh', notes)}
            >
              {chartLoading === 'refresh' ? '🔄 解析中…' : '🔄'}
            </button>
          </>
        )}
      </div>
      {chartErr && <div className="note-pop-chart-msg err">{chartErr}</div>}
      {!chartErr && (chartPriceShown || chartTimeShown) && chartInfo && <div className="note-pop-chart-msg">{chartInfo}</div>}
      {lightbox && (
        <ImageLightbox
          urls={note.images.map((n) => imgCache[n]).filter(Boolean)}
          initial={lightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
