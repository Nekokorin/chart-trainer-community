import { useEffect, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import type { BlindMarketSel } from '../lib/blind'
import { applyTheme, currentTheme, THEMES } from '../lib/theme'
import type { ThemeDef } from '../lib/theme'
import './WorkspaceHome.css'

export type WorkspaceTool = 'quant' | 'options' | 'riskReward' | 'position'

type HomeIcon = 'replay' | 'blind' | 'guess' | 'stats' | 'learn' | 'arrow'
  | 'quant' | 'options' | 'riskReward' | 'position' | 'ai'

const iconPaths: Record<HomeIcon, ReactNode> = {
  replay: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 8 6 4-6 4z"/></>,
  blind: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6a14 14 0 0 1-3.2 3.5M6.5 16.5A16 16 0 0 1 2.5 12M8.5 17.4a9.2 9.2 0 0 0 3.5.6c.9 0 1.7-.1 2.4-.3"/><path d="m4 4 16 16M10 10a2.8 2.8 0 0 0 4 4"/></>,
  guess: <><path d="M12 3 5 13h6l-1 8 9-11h-6l1-7z"/></>,
  stats: <><path d="M4 3v17h17M8 16v-4m5 4V8m5 8v-6"/></>,
  learn: <><path d="M12 6a8.5 8.5 0 0 0-8.5-1.4v13A8.4 8.4 0 0 1 12 19m0-13a8.5 8.5 0 0 1 8.5-1.4v13A8.4 8.4 0 0 0 12 19m0-13v13"/></>,
  arrow: <><path d="M4 12h15m-6-6 6 6-6 6"/></>,
  quant: <><path d="M4 3v17h17M7 14l4-5 4 3 5-6"/><path d="M17.5 6H20v2.5"/></>,
  options: <><path d="M4 4v16h17M7 16l5-5h7M7 9h5l5 6h3"/></>,
  riskReward: <><path d="M12 3v17M6 20h12M4 6h16M6 6l-3 8h6L6 6Zm12 0-3 8h6l-3-8Z"/></>,
  position: <><path d="M4 7h16M4 12h16M4 17h16"/><path d="M9 5v4m6 1v4m-5 1v4" strokeWidth="2.5"/></>,
  ai: <><path d="M12 3c.7 4.8 2.2 6.3 7 7-4.8.7-6.3 2.2-7 7-.7-4.8-2.2-6.3-7-7 4.8-.7 6.3-2.2 7-7Zm6 12v6m-3-3h6"/></>,
}

function Icon({ name }: { name: HomeIcon }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{iconPaths[name]}</svg>
}

function Heading({ title, description }: { title: string; description?: string }) {
  return <header className="wh-page-heading">
    <h1>{title}</h1>
    {description && <p>{description}</p>}
  </header>
}

function Entry({ icon, title, description, onClick, meta }: {
  icon: HomeIcon
  title: string
  description: string
  onClick: () => void
  meta?: ReactNode
}) {
  return <button type="button" className="wh-entry" onClick={onClick}>
    <span className="wh-icon"><Icon name={icon} /></span>
    <span className="wh-entry-copy"><strong>{title}</strong><span>{description}</span></span>
    {meta && <span className="wh-entry-meta">{meta}</span>}
    <span className="wh-arrow"><Icon name="arrow" /></span>
  </button>
}

interface TrainingHomeProps {
  onReplay: () => void
  onBlind: (markets: BlindMarketSel[]) => void
  onGuess: () => void
  onStats: () => void
  onLearn: () => void
  loading: boolean
  tradeCount: number
}

const blindMarkets: { id: BlindMarketSel; label: string }[] = [
  { id: 'crypto', label: '加密货币' },
  { id: 'stock', label: '美股' },
  { id: 'cn', label: 'A股' },
]

export function TrainingHome({ onReplay, onBlind, onGuess, onStats, onLearn, loading, tradeCount }: TrainingHomeProps) {
  const [markets, setMarkets] = useState<BlindMarketSel[]>(['crypto'])

  function toggleMarket(market: BlindMarketSel) {
    setMarkets(previous => previous.includes(market) ? previous.filter(item => item !== market) : [...previous, market])
  }

  return <section className="wh-page wh-training" aria-label="训练">
    <Heading title="训练" description="用历史 K 线练习盘面判断、模拟执行和复盘。" />
    <div className="wh-training-grid">
      <article className="wh-training-card wh-training-feature">
        <span className="wh-icon"><Icon name="replay" /></span>
        <div className="wh-training-copy">
          <h2>K 线回放</h2>
          <p>在当前图表上选起点，逐根回放历史行情，在训练账户中模拟交易。</p>
        </div>
        <button type="button" className="wh-action wh-action-primary" onClick={onReplay} disabled={loading}>选择回放起点 <Icon name="arrow" /></button>
      </article>
      <article className="wh-training-card">
        <span className="wh-icon"><Icon name="blind" /></span>
        <div className="wh-training-copy">
          <h2>盲测训练</h2>
          <p>随机抽取历史片段，揭晓前隐藏品种和日期。</p>
        </div>
        <fieldset className="wh-market-group">
          <legend>抽样市场</legend>
          <div className="wh-market-options">
            {blindMarkets.map(market => <label className="wh-market-option" key={market.id}>
              <input type="checkbox" checked={markets.includes(market.id)} onChange={() => toggleMarket(market.id)} />
              <span>{market.label}</span>
            </label>)}
          </div>
        </fieldset>
        <button type="button" className="wh-action" onClick={() => onBlind(markets)} disabled={loading || markets.length === 0}>开始盲测 <Icon name="arrow" /></button>
      </article>
      <article className="wh-training-card">
        <span className="wh-icon"><Icon name="guess" /></span>
        <div className="wh-training-copy">
          <h2>盘感快练</h2>
          <p>先看 60 根 K 线，判断后续 10 根的收盘方向。</p>
        </div>
        <button type="button" className="wh-action" onClick={onGuess} disabled={loading}>开始快练 <Icon name="arrow" /></button>
      </article>
    </div>
    {loading && <p className="wh-status" role="status">正在加载行情…</p>}
    <div className="wh-section" aria-label="训练记录与学习">
      <div className="wh-section-heading"><h2>记录与学习</h2></div>
      <div className="wh-entry-list">
        <Entry icon="stats" title="训练统计" description="按交易和批次复盘，查看错题记录。" meta={`${tradeCount} 笔训练记录`} onClick={onStats} />
        <Entry icon="learn" title="学习系统" description="管理交易体系、知识点和掌握进度。" onClick={onLearn} />
      </div>
    </div>
  </section>
}

const toolGroups: { title: string; tools: { id: WorkspaceTool; title: string; description: string }[] }[] = [
  { title: '策略研究', tools: [
    { id: 'quant', title: '量化回测', description: '在历史行情中验证策略，查看参数扫描、样本外表现与交易明细。' },
    { id: 'options', title: '期权实验室', description: '计算 BTC 期权盈亏，比较到期和提前平仓情景。' },
  ] },
  { title: '仓位与风险', tools: [
    { id: 'riskReward', title: '盈亏比计算', description: '根据入场价、资金和止损止盈价格计算预计盈亏与盈亏比。' },
    { id: 'position', title: '仓位管理', description: '分配交易资金，按风险等级管理仓位。' },
  ] },
]

export function ToolsHome({ onOpen }: { onOpen: (tool: WorkspaceTool) => void }) {
  return <section className="wh-page wh-tools" aria-label="工具">
    <Heading title="工具" />
    {toolGroups.map(group => <section className="wh-section" key={group.title}>
      <div className="wh-section-heading"><h2>{group.title}</h2></div>
      <div className="wh-entry-list">
        {group.tools.map(tool => <Entry key={tool.id} icon={tool.id} title={tool.title} description={tool.description} onClick={() => onOpen(tool.id)} />)}
      </div>
    </section>)}
  </section>
}

function ThemeButton({ theme, selected, onSelect, featured = false }: {
  theme: ThemeDef
  selected: boolean
  onSelect: () => void
  featured?: boolean
}) {
  const swatchStyle = { '--wh-swatch': theme.dot } as CSSProperties
  return <button type="button" className={`wh-theme${featured ? ' wh-theme-featured' : ''}`} aria-pressed={selected} onClick={onSelect} style={swatchStyle}>
    {featured && <span aria-hidden="true" className="wh-theme-preview" data-look={theme.id}>
      <span className="wh-theme-preview-rail"><i/><i/><i/></span>
      <span className="wh-theme-preview-body">
        <i/>
        <svg viewBox="0 0 160 42" preserveAspectRatio="none"><path d="M2 36 20 26 38 29 56 12 72 18 86 15 105 28 125 19 141 23 158 7" /></svg>
      </span>
    </span>}
    <span className="wh-theme-label"><i aria-hidden="true" className="wh-theme-swatch"/>{theme.label}<span aria-hidden="true" className="wh-theme-selected">{selected ? '已启用' : ''}</span></span>
  </button>
}

export function WorkspaceSettings({ onAiSettings }: { onAiSettings: () => void }) {
  const [activeTheme, setActiveTheme] = useState(currentTheme)

  useEffect(() => {
    const syncTheme = () => setActiveTheme(currentTheme())
    window.addEventListener('ct-theme', syncTheme)
    return () => window.removeEventListener('ct-theme', syncTheme)
  }, [])

  const workspaceThemes = THEMES.filter(theme => theme.id === 'studio' || theme.id === 'studio-dark')
  const otherThemes = THEMES.filter(theme => theme.id !== 'studio' && theme.id !== 'studio-dark')

  return <section className="wh-page wh-settings" aria-label="设置">
    <Heading title="设置" />
    <section className="wh-section">
      <div className="wh-section-heading"><h2>界面外观</h2></div>
      <div className="wh-theme-featured-grid">
        {workspaceThemes.map(theme => <ThemeButton key={theme.id} theme={theme} selected={activeTheme === theme.id} onSelect={() => applyTheme(theme.id)} featured />)}
      </div>
      <details className="wh-other-themes" open={otherThemes.some(theme => theme.id === activeTheme)}>
        <summary>其他主题</summary>
        <div className="wh-theme-grid">
          {otherThemes.map(theme => <ThemeButton key={theme.id} theme={theme} selected={activeTheme === theme.id} onSelect={() => applyTheme(theme.id)} />)}
        </div>
      </details>
    </section>
    <section className="wh-section">
      <div className="wh-section-heading"><h2>本地数据与可选服务</h2></div>
      <p>社区版仅支持模拟交易。数据保存在本机，程序不会连接交易账户。可在「复盘 → 数据管理」导入或导出训练档案。</p>
      <div className="wh-entry-list">
        <Entry icon="ai" title="AI 模型设置" description="默认未配置。使用 AI 会把所选内容发送给你配置的服务商，可能产生费用。" onClick={onAiSettings} />
      </div>
    </section>
  </section>
}
