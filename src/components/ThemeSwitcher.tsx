import { useEffect, useRef, useState } from 'react'
import { applyTheme, currentTheme, THEMES } from '../lib/theme'

/** 顶栏右角的主题切换按钮：🎨 下拉五套主题，选择存 localStorage */
export default function ThemeSwitcher() {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useState(currentTheme())
  const boxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  const pick = (id: string) => {
    applyTheme(id)
    setTheme(id)
    setOpen(false)
  }

  return (
    <div className="theme-switch" ref={boxRef}>
      <button className="theme-switch-btn" title="切换UI主题" onClick={() => setOpen((v) => !v)}>
        🎨
      </button>
      {open && (
        <div className="theme-menu">
          {THEMES.map((t) => (
            <button key={t.id} className={t.id === theme ? 'on' : ''} onClick={() => pick(t.id)}>
              <span className="theme-dot" style={{ background: t.dot }} />
              {t.label}
              {t.id === theme && <span style={{ marginLeft: 'auto' }}>✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
