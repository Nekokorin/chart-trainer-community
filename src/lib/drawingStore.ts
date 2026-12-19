import { VpvrSettings } from './overlays'

/** 画图存档：按标的保存标注（坐标+样式），供复盘时恢复 */
export interface SavedPoint {
  timestamp?: number
  value?: number
}

export interface SavedDrawingMeta {
  label: string
  visible: boolean
  borderColor: string
  fillColor: string
  lineOpacity: number
  fillOpacity: number
  lineStyle: 'solid' | 'dashed'
  lineSize: number
  vpvr?: VpvrSettings
  plan?: { text?: string; color?: string }
}

export interface SavedDrawing {
  tool: string
  extendData?: unknown
  points: SavedPoint[]
  meta: SavedDrawingMeta
}

const KEY = 'chart-trainer-drawings-v1'

function loadAll(): Record<string, SavedDrawing[]> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const map = JSON.parse(raw)
    return map && typeof map === 'object' ? map : {}
  } catch {
    return {}
  }
}

export function loadDrawings(symbol: string): SavedDrawing[] {
  return loadAll()[symbol] ?? []
}

export function saveDrawings(symbol: string, list: SavedDrawing[]) {
  const all = loadAll()
  if (list.length === 0) delete all[symbol]
  else all[symbol] = list
  localStorage.setItem(KEY, JSON.stringify(all))
}
