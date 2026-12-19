export type WorkspaceSection = 'overview' | 'plans' | 'market' | 'notes' | 'structures' | 'review' | 'training' | 'tools' | 'settings'

const labels: Record<WorkspaceSection, string> = {
  overview: '今日概览',
  market: '看盘',
  plans: '交易计划',
  notes: '研究笔记',
  structures: '结构分析',
  review: '复盘',
  training: '训练',
  tools: '工具',
  settings: '设置',
}

const paths = {
  overview: 'M3 10 12 3l9 7v10H3Z M9 20v-7h6v7',
  plans: 'M8 5H5v16h14V5h-3 M8 3h8v4H8z M8 12h8 M8 16h6',
  collapse: 'm11 6-6 6 6 6 m8-12-6 6 6 6',
  expand: 'm5 6 6 6-6 6 m8-12 6 6-6 6',
  enlarge: 'M4 10V4h6 M14 4h6v6 M20 14v6h-6 M10 20H4v-6',
  write: 'M4 20h4L21 7l-4-4L4 16z M14 6l4 4 M13 20h8',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0z M15 15l6 6',
  refresh: 'M20 11a8 8 0 0 0-14-4L4 10 M4 4v6h6 M4 13a8 8 0 0 0 14 4l2-3 M20 20v-6h-6',
  plus: 'M12 4v16 M4 12h16',
  external: 'M5 19 19 5M7 5h12v12',
  edit: 'M11 5H4v15h15v-7 M9 15l1-4 9-9 3 3-9 9z',
  market: 'M4 5h16v12H4z M7 13l3-3 3 2 4-4 M8 21h8 M12 17v4',
  notes: 'M12 5H5v15h14v-8 M10 14l1-4 7-7 3 3-7 7-4 1Z',
  structures: 'M3 4h18M3 20h18M3 10l5 6 5-9 4 6 4-4',
  review: 'M4 11a8 8 0 1 1 1.4 5.2 M4 6v5h5 M12 8v4l3 2',
  training: 'M4 18v-5h4v5z M10 18V9h4v9z M16 18V5h4v13z M3 21h18',
  tools: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  settings: 'M10 3l-1 2.4-2 1.1-2.6-.4-1.8 3.2L4.5 11v2l-1.9 1.7 1.8 3.2 2.6-.4 2 1.1 1 2.4h4l1-2.4 2-1.1 2.6.4 1.8-3.2-1.9-1.7v-2l1.9-1.7-1.8-3.2-2.6.4-2-1.1L14 3z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  arrow: 'M4 12h15 M13 6l6 6-6 6',
  close: 'm6 6 12 12 M18 6 6 18',
  brand: 'M3 18l5.5-6 4 3L21 6 M16.5 6H21v4.5',
}

export function WorkspaceIcon({ name }: { name: keyof typeof paths }) {
  return <svg className="ws-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}

export default function WorkspaceNav({ active, onSelect, compact, toggle }: {
  compact: boolean
  toggle: () => void
  active: WorkspaceSection
  onSelect: (section: WorkspaceSection) => void
}) {
  const item = (section: WorkspaceSection) => (
    <button type="button" key={section} title={labels[section]} aria-label={labels[section]} aria-current={active === section ? 'page' : undefined} onClick={() => onSelect(section)}>
      <WorkspaceIcon name={section} /><span>{labels[section]}</span>
    </button>
  )
  return (
    <aside className="ws-nav">
      <button className="ws-wordmark" type="button" aria-label="交易助手首页" onClick={() => onSelect('overview')}><WorkspaceIcon name="brand" /><span>交易助手</span></button>
      <nav className="ws-primary-nav" aria-label="主导航">{(['overview', 'market', 'notes', 'structures', 'plans', 'review', 'training', 'tools'] as const).map(item)}</nav>
      <div className="ws-nav-bottom">{item('settings')}<button aria-label={compact ? '展开导航' : '收起导航'} title={compact ? '展开导航' : '收起导航'} type="button" onClick={toggle}><WorkspaceIcon name={compact ? 'expand' : 'collapse'} /></button></div>
    </aside>
  )
}
