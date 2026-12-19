export const TIMEFRAMES = [
  { key: '15m', label: '15分' },
  { key: '1h', label: '1时' },
  { key: '4h', label: '4时' },
  { key: '8h', label: '8时' },
  { key: '1d', label: '日线' },
  { key: '3d', label: '3天' },
  { key: '1w', label: '周线' },
] as const

export type TimeframeKey = (typeof TIMEFRAMES)[number]['key']

export const DEFAULT_TIMEFRAME: TimeframeKey = '1d'

/** 每个周期一根K线的毫秒时长（Binance 各interval均为固定长度） */
export const TF_MS: Record<TimeframeKey, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '8h': 8 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
  '3d': 3 * 24 * 60 * 60_000,
  '1w': 7 * 24 * 60 * 60_000,
}
