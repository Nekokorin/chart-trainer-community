import { useEffect, useRef, useState } from 'react'

interface Props {
  /** 已加载完成的图片URL列表（按笔记内顺序） */
  urls: string[]
  /** 点开时的那张图 */
  initial: string
  onClose: () => void
}

const MAX_SCALE = 8

/** 图片灯箱：‹›按钮/←→方向键切换；滚轮缩放（跟随鼠标位置）、放大后拖拽平移、双击放大/复位 */
export default function ImageLightbox({ urls, initial, onClose }: Props) {
  const [i, setI] = useState(() => Math.max(0, urls.indexOf(initial)))
  const [scale, setScale] = useState(1)
  const [off, setOff] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null)
  const many = urls.length > 1

  const resetZoom = () => {
    setScale(1)
    setOff({ x: 0, y: 0 })
  }
  const prev = () => {
    setI((v) => Math.max(0, v - 1))
    resetZoom()
  }
  const next = () => {
    setI((v) => Math.min(urls.length - 1, v + 1))
    resetZoom()
  }

  /** 以视口中某点为锚缩放：缩放前后鼠标下的图像点保持不动 */
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const cx = clientX - window.innerWidth / 2
    const cy = clientY - window.innerHeight / 2
    setScale((s) => {
      const ns = Math.min(MAX_SCALE, Math.max(1, s * factor))
      if (ns === s) return s
      if (ns === 1) {
        setOff({ x: 0, y: 0 })
      } else {
        const k = ns / s
        setOff((o) => ({ x: cx - (cx - o.x) * k, y: cy - (cy - o.y) * k }))
      }
      return ns
    })
  }

  // capture阶段监听并拦截，避免方向键漏给底下的K线快捷键
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      } else if (e.key === 'ArrowLeft') {
        e.stopPropagation()
        e.preventDefault()
        prev()
      } else if (e.key === 'ArrowRight') {
        e.stopPropagation()
        e.preventDefault()
        next()
      }
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urls.length])

  return (
    <div
      className="nv-lightbox"
      onClick={onClose}
      onWheel={(e) => zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.25 : 0.8)}
    >
      {many && (
        <button
          className="nv-lb-btn prev"
          disabled={i <= 0}
          onClick={(e) => {
            e.stopPropagation()
            prev()
          }}
        >
          ‹
        </button>
      )}
      <img
        src={urls[i]}
        style={{
          transform: `translate(${off.x}px, ${off.y}px) scale(${scale})`,
          cursor: scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
          transition: dragging ? 'none' : 'transform 0.12s ease-out',
        }}
        title="滚轮缩放 · 放大后拖拽平移 · 双击放大/复位"
        draggable={false}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (scale > 1) resetZoom()
          else zoomAt(e.clientX, e.clientY, 2)
        }}
        onPointerDown={(e) => {
          if (scale <= 1) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { sx: e.clientX, sy: e.clientY, ox: off.x, oy: off.y }
          setDragging(true)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          setOff({ x: drag.current.ox + e.clientX - drag.current.sx, y: drag.current.oy + e.clientY - drag.current.sy })
        }}
        onPointerUp={(e) => {
          e.currentTarget.releasePointerCapture(e.pointerId)
          drag.current = null
          setDragging(false)
        }}
      />
      {many && (
        <button
          className="nv-lb-btn next"
          disabled={i >= urls.length - 1}
          onClick={(e) => {
            e.stopPropagation()
            next()
          }}
        >
          ›
        </button>
      )}
      {(many || scale > 1) && (
        <div className="nv-lb-count">
          {many ? `${i + 1} / ${urls.length}` : ''}
          {many && scale > 1 ? ' · ' : ''}
          {scale > 1 ? `${Math.round(scale * 100)}%` : ''}
        </div>
      )}
    </div>
  )
}
