/** 主题系统：切换只改 <html data-theme>，颜色全部由 styles.css 的 CSS 变量驱动。
 *  K线图不吃CSS变量，靠监听 'ct-theme' 事件重建样式（见 ChartPanel.buildChartStyles）。 */

export interface ThemeDef {
  id: string
  label: string
  /** 切换菜单里的色点，用主题强调色示意 */
  dot: string
}

export const THEMES: ThemeDef[] = [
  { id: 'studio', label: '暖白 · 松绿', dot: '#1b5942' },
  { id: 'studio-dark', label: '深墨绿', dot: '#a5d3ac' },
  { id: 'default', label: '默认 · 暗金', dot: '#e8b339' },
  { id: 'tv', label: 'TradingView 灰阶', dot: '#2962ff' },
  { id: 'linear', label: 'Linear 深空', dot: '#7c7fff' },
  { id: 'terminal', label: 'Bloomberg 终端', dot: '#ff9f0a' },
  { id: 'binance', label: '币安暖金', dot: '#fcd535' },
  { id: 'sakura', label: '二次元 · 樱花粉', dot: '#ff7eb6' },
  { id: 'ink', label: '中式水墨', dot: '#a83f39' },
]

const STORE_KEY = 'chart-trainer-workspace-theme'

export function currentTheme(): string {
  const saved = localStorage.getItem(STORE_KEY)
  return THEMES.some((t) => t.id === saved) ? (saved as string) : 'studio'
}

export function applyTheme(id: string) {
  if (id === 'default') {
    delete document.documentElement.dataset.theme
  } else {
    document.documentElement.dataset.theme = id
  }
  localStorage.setItem(STORE_KEY, id)
  window.dispatchEvent(new Event('ct-theme'))
}

/** 启动时恢复上次选择的主题（main.tsx 渲染前调用） */
export function initTheme() {
  applyTheme(currentTheme())
}

/** 读取当前生效的CSS变量值（图表样式重建用） */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
