import { useEffect, useId, useRef, useState } from 'react'
import { NOTE_SOURCE_OPTIONS } from '../App'
import { guessPricePrecision, loadAllSymbols, matchSymbols } from '../lib/binance'
import { searchStocks, StockHit } from '../lib/stocks'
import { CnHit, searchCnStocks } from '../lib/cnstocks'
import { BlindMarketSel } from '../lib/blind'
import { TIMEFRAMES, TimeframeKey } from '../lib/timeframes'
import { ActiveIndicator } from '../lib/indicators'
import { sourceDotColor } from '../lib/notes'
import IndicatorList from './IndicatorMenu'
import './WorkspaceChart.css'

interface Props {
  symbol: string
  timeframe: TimeframeKey
  barCount: number
  loading: boolean
  blindActive: boolean
  hideSearch: boolean
  trainingActive?: boolean
  indicators: ActiveIndicator[]
  onToggleIndicator: (name: string) => void
  onIndicatorParams: (name: string, params: number[]) => void
  onSelectSymbol: (s: string) => void
  onSelectTimeframe: (tf: TimeframeKey) => void
  onRefresh: () => void
  onStartBlind: (markets: BlindMarketSel[]) => void
  onStartGuess: () => void
  onToggleDock: () => void
  dockOpen: boolean
  showDockToggle?: boolean
  notesOn: boolean
  onToggleNotes: () => void
  noteSources: string[]
  onToggleNoteSource: (s: string) => void
  price: number | null
  lastBarTime: number | null
}

type ToolbarMenu = 'indicators' | 'layers' | 'blind'

const blindMarkets: { key: BlindMarketSel; label: string }[] = [
  { key: 'crypto', label: '加密货币' },
  { key: 'stock', label: '美股' },
  { key: 'cn', label: 'A股' },
]

const barTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export default function TopBar({
  symbol,
  timeframe,
  barCount,
  loading,
  blindActive,
  hideSearch,
  trainingActive = false,
  indicators,
  onToggleIndicator,
  onIndicatorParams,
  onSelectSymbol,
  onSelectTimeframe,
  onRefresh,
  onStartBlind,
  onStartGuess,
  onToggleDock,
  dockOpen,
  showDockToggle = true,
  notesOn,
  onToggleNotes,
  noteSources,
  onToggleNoteSource,
  price,
  lastBarTime,
}: Props) {
  const [query, setQuery] = useState('')
  const [allSymbols, setAllSymbols] = useState<string[]>([])
  const [stockHits, setStockHits] = useState<StockHit[]>([])
  const [cnHits, setCnHits] = useState<CnHit[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchingMarkets, setSearchingMarkets] = useState(false)
  const [selectedHit, setSelectedHit] = useState(-1)
  const [menu, setMenu] = useState<ToolbarMenu | null>(null)
  const [mixSel, setMixSel] = useState<Record<BlindMarketSel, boolean>>({
    crypto: true,
    stock: true,
    cn: false,
  })
  const searchRef = useRef<HTMLDivElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const buttonRefs = useRef<Partial<Record<ToolbarMenu, HTMLButtonElement | null>>>({})
  const searchId = useId()
  const indicatorsId = useId()
  const layersId = useId()
  const blindId = useId()

  useEffect(() => {
    let active = true
    loadAllSymbols()
      .then((symbols) => { if (active) setAllSymbols(symbols) })
      .catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    const onClickOutside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (!searchRef.current?.contains(target)) setSearchOpen(false)
      if (!toolbarRef.current?.contains(target)) setMenu(null)
    }
    document.addEventListener('pointerdown', onClickOutside)
    return () => document.removeEventListener('pointerdown', onClickOutside)
  }, [])

  useEffect(() => {
    if (hideSearch || query.trim().length < 2) return
    let active = true
    const timer = window.setTimeout(async () => {
      const term = query.trim()
      await Promise.allSettled([
        searchStocks(term).then((hits) => { if (active) setStockHits(hits) }),
        searchCnStocks(term).then((hits) => { if (active) setCnHits(hits) }),
      ])
      if (active) setSearchingMarkets(false)
    }, 350)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [query, hideSearch])

  const hits = [
    ...matchSymbols(allSymbols, query).map((s) => ({ symbol: s, label: s, name: '', market: '币安' })),
    ...cnHits.map((h) => ({ symbol: h.symbol, label: h.code, name: h.name, market: 'A股' })),
    ...stockHits.map((h) => ({ symbol: h.symbol, label: h.symbol.slice(3), name: h.name, market: '美股' })),
  ]
  const showResults = searchOpen && query.trim().length > 0
  const selected = selectedHit >= 0 && selectedHit < hits.length ? selectedHit : -1

  const handleInput = (value: string) => {
    setQuery(value)
    setStockHits([])
    setCnHits([])
    setSelectedHit(-1)
    setSearchingMarkets(value.trim().length >= 2)
    setSearchOpen(true)
  }

  const pick = (value: string) => {
    onSelectSymbol(value)
    handleInput('')
    setSearchOpen(false)
  }

  const toggleMenu = (value: ToolbarMenu) => {
    setMenu((current) => current === value ? null : value)
  }

  const startBlind = (markets: BlindMarketSel[]) => {
    onStartBlind(markets)
    setMenu(null)
  }

  const us = symbol.startsWith('US:')
  const cn = symbol.startsWith('CN:')
  const visibleSymbol = us ? symbol.slice(3) : cn ? (symbol.slice(3).split('.')[1] ?? symbol.slice(3)) : symbol
  const symbolLabel = hideSearch ? '隐藏标的' : visibleSymbol
  const market = us ? '美股' : cn ? 'A股' : '加密货币'
  const unit = us ? 'USD' : cn ? 'CNY' : 'USDT'
  const source = us ? 'Yahoo Finance' : cn ? '东方财富' : '币安现货'
  const displayPrice = !loading && price !== null && Number.isFinite(price) ? price : null
  const priceText = displayPrice === null ? '—' : displayPrice.toLocaleString('zh-CN', {
    minimumFractionDigits: displayPrice >= 1 ? 2 : 0,
    maximumFractionDigits: guessPricePrecision(displayPrice),
  })
  const timeText = !loading && lastBarTime !== null && Number.isFinite(lastBarTime) ? barTimeFormat.format(lastBarTime) : null
  const mixedMarkets = blindMarkets.filter(({ key }) => mixSel[key]).map(({ key }) => key)

  return (
    <header className="workspace-chart-toolbar">
      <div className="workspace-chart-quote">
        <div className="workspace-chart-symbol">
          <strong>{symbolLabel}</strong>
          {!hideSearch && <span>{market}</span>}
        </div>
        {!hideSearch && (
          <>
            <div className="workspace-chart-price" aria-label="最近一根K线的价格">
              <strong>{priceText}</strong>
              {displayPrice !== null && <span>{unit}</span>}
            </div>
            <div className="workspace-chart-meta">
              <span>{loading ? '加载中…' : source}</span>
              {timeText && <span>最后一根 {timeText}</span>}
              {!loading && barCount > 0 && <span>{barCount.toLocaleString('zh-CN')} 根K线</span>}
            </div>
          </>
        )}
        {hideSearch && <span className="workspace-chart-meta">揭晓前隐藏品种与日期</span>}
      </div>

      <div className="workspace-chart-actions">
        {!hideSearch && (
          <div className="workspace-chart-search" ref={searchRef} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSearchOpen(false)
          }}>
            <input
              type="search"
              role="combobox"
              aria-label="搜索图表品种"
              aria-autocomplete="list"
              aria-expanded={showResults}
              aria-controls={showResults ? searchId : undefined}
              aria-activedescendant={showResults && selected >= 0 ? searchId + '-' + selected : undefined}
              value={query}
              placeholder="搜索加密货币 / 美股 / A股"
              onChange={(event) => handleInput(event.target.value)}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && showResults) {
                  event.preventDefault()
                  event.stopPropagation()
                  setSearchOpen(false)
                } else if (showResults && hits.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
                  event.preventDefault()
                  const next = event.key === 'ArrowDown'
                    ? (selected + 1) % hits.length
                    : selected <= 0 ? hits.length - 1 : selected - 1
                  setSelectedHit(next)
                  document.getElementById(searchId + '-' + next)?.scrollIntoView({ block: 'nearest' })
                } else if (showResults && hits.length > 0 && event.key === 'Enter') {
                  event.preventDefault()
                  pick(hits[Math.max(selected, 0)].symbol)
                }
              }}
            />
            {showResults && (
              <div className="workspace-chart-menu workspace-chart-results">
                <ul id={searchId} role="listbox" aria-label="品种搜索结果">
                  {hits.map((hit, index) => (
                    <li
                      key={hit.symbol}
                      id={searchId + '-' + index}
                      role="option"
                      aria-selected={selected === index}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => pick(hit.symbol)}
                    >
                      <strong>{hit.label}</strong>
                      {hit.name && <span className="workspace-chart-result-name">{hit.name}</span>}
                      <span className="workspace-chart-result-market">{hit.market}</span>
                    </li>
                  ))}
                </ul>
                {!hits.length && <p role="status">{searchingMarkets ? '正在搜索…' : '未找到匹配的品种'}</p>}
              </div>
            )}
          </div>
        )}

        <nav className="workspace-chart-periods" aria-label="图表周期">
          {TIMEFRAMES.map((tf) => (
            <button
              type="button"
              key={tf.key}
              aria-pressed={tf.key === timeframe}
              onClick={() => onSelectTimeframe(tf.key)}
            >
              {tf.label}
            </button>
          ))}
        </nav>

        <div className="workspace-chart-tools" ref={toolbarRef}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || menu === null) return
            event.stopPropagation()
            setMenu(null)
            buttonRefs.current[menu]?.focus()
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null)
          }}
        >
          <div className="workspace-chart-menu-wrap">
            <button type="button" ref={(node) => { buttonRefs.current.indicators = node }}
              aria-expanded={menu === 'indicators'} aria-controls={menu === 'indicators' ? indicatorsId : undefined}
              onClick={() => toggleMenu('indicators')}>
              指标 <span aria-hidden="true">⌄</span>
            </button>
            {menu === 'indicators' && (
              <div id={indicatorsId} className="workspace-chart-menu workspace-chart-indicators" aria-label="指标设置">
                <IndicatorList active={indicators} onToggle={onToggleIndicator} onParams={onIndicatorParams} />
              </div>
            )}
          </div>
          {!hideSearch && (
            <div className="workspace-chart-menu-wrap">
              <button type="button" ref={(node) => { buttonRefs.current.layers = node }}
                aria-expanded={menu === 'layers'} aria-controls={menu === 'layers' ? layersId : undefined}
                onClick={() => toggleMenu('layers')}>
                图层 <span aria-hidden="true">⌄</span>
              </button>
              {menu === 'layers' && (
                <div id={layersId} className="workspace-chart-menu workspace-chart-layers" aria-label="图层设置">
                  <label>
                    <input type="checkbox" checked={notesOn} onChange={onToggleNotes} />
                    笔记标记
                  </label>
                  {notesOn && (
                    <fieldset>
                      <legend>笔记来源</legend>
                      {NOTE_SOURCE_OPTIONS.map((item) => (
                        <label key={item}>
                          <input type="checkbox" checked={noteSources.includes(item)} onChange={() => onToggleNoteSource(item)} />
                          <span className="workspace-chart-source-dot" style={{ backgroundColor: sourceDotColor(item) }} aria-hidden="true" />
                          {item}
                        </label>
                      ))}
                    </fieldset>
                  )}
                </div>
              )}
            </div>
          )}
          {blindActive ? (
            <span className="workspace-chart-blind-status">{hideSearch ? '盲测中' : '已揭晓'}</span>
          ) : trainingActive && (
            <div className="workspace-chart-menu-wrap">
              <button type="button" ref={(node) => { buttonRefs.current.blind = node }}
                disabled={loading} aria-expanded={menu === 'blind'} aria-controls={menu === 'blind' ? blindId : undefined}
                onClick={() => toggleMenu('blind')}>
                盲测 <span aria-hidden="true">⌄</span>
              </button>
              {menu === 'blind' && (
                <div id={blindId} className="workspace-chart-menu workspace-chart-blind-menu" aria-label="开始盲测">
                  {blindMarkets.map(({ key, label }) => (
                    <button type="button" key={key} onClick={() => startBlind([key])}>{label}</button>
                  ))}
                  <fieldset>
                    <legend>混合随机</legend>
                    {blindMarkets.map(({ key, label }) => (
                      <label key={key}>
                        <input type="checkbox" checked={mixSel[key]} onChange={(event) => {
                          const checked = event.target.checked
                          setMixSel((current) => ({ ...current, [key]: checked }))
                        }} />
                        {label}
                      </label>
                    ))}
                    <button type="button" disabled={!mixedMarkets.length} onClick={() => startBlind(mixedMarkets)}>
                      开始混合盲测
                    </button>
                  </fieldset>
                  <button type="button" onClick={() => { onStartGuess(); setMenu(null) }}>娱乐盲猜</button>
                </div>
              )}
            </div>
          )}
          {!blindActive && <button type="button" onClick={onRefresh} disabled={loading}>刷新</button>}
          {showDockToggle && (
            <button type="button" aria-expanded={dockOpen} onClick={onToggleDock}>
              {dockOpen ? '收起右栏' : '展开右栏'}
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
