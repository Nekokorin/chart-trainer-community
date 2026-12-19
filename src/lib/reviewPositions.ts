import { isExcludedReviewSymbol } from './realReviewPolicy'

const STORAGE_KEY = 'local-position-snapshots-v1'
export interface ReviewPosition {
  id: string; symbol: string; side: 'long' | 'short'; quantity: number; quantityUnit: string
  entryPrice: number; markPrice: number | null; unrealizedPnl: number | null; pnlCurrency: string
  leverage: number | null; liquidationPrice: number | null; margin: number | null; marginMode: string
  stopLoss: number | null; takeProfit: number | null; openedAt: number | null
}
export interface PositionSnapshot {
  accountId: string; accountName: string; exchange: string; capturedAt: number
  source: 'api' | 'csv'; scope: string; positions: ReviewPosition[]; excludedCount: number
}
type Row = Record<string, unknown>
const str = (v: unknown) => v == null ? '' : String(v)
const num = (v: unknown): number | null => {
  if (v == null || str(v).trim() === '') return null
  const x = Number(v); return Number.isFinite(x) ? x : null
}
const pos = (v: unknown) => { const n = num(v); return n != null && n > 0 ? n : null }
const coinFromSymbol = (symbol: string) => symbol.replace(/[-_]?USD.*$/, '')
function finish(p: ReviewPosition): ReviewPosition {
  if (!p.id || !p.symbol || !Number.isFinite(p.quantity) || p.quantity <= 0 || !Number.isFinite(p.entryPrice) || p.entryPrice <= 0 || !p.quantityUnit || !p.pnlCurrency) throw new Error(`持仓 ${p.symbol || '未知品种'} 缺少有效数量、入场价或币种，原快照保留。`)
  return p
}

export function normalizeReviewPosition(exchange: string, raw: Row, scope: string): ReviewPosition | null {
  const quantity = num(exchange === 'bybit' ? raw.size : exchange === 'okx' ? raw.pos : raw.positionAmt)
  if (quantity === 0) return null
  if (quantity == null) throw new Error('持仓数量格式异常，原快照保留。')
  const symbol = str(exchange === 'okx' ? raw.instId : raw.symbol).toUpperCase()
  const side = exchange === 'bybit' ? str(raw.side) === 'Sell' ? 'short' : str(raw.side) === 'Buy' ? 'long' : null
    : exchange === 'okx' ? str(raw.posSide) === 'short' || quantity < 0 ? 'short' : 'long'
      : str(raw.positionSide) === 'SHORT' || quantity < 0 ? 'short' : 'long'
  if (!side) throw new Error(`持仓 ${symbol} 缺少方向。`)
  const inverse = scope === 'coinm' || scope === 'inverse' || (exchange === 'okx' && !/-(USDT|USDC)-/.test(symbol))
  const pnlCurrency = exchange === 'okx' ? str(raw.ccy) : str(raw.marginAsset) || (inverse ? coinFromSymbol(symbol) : symbol.endsWith('USDC') ? 'USDC' : 'USDT')
  return finish({
    id: `${scope}:${symbol}:${str(raw.positionIdx ?? raw.posId ?? raw.positionSide) || side}`,
    symbol, side, quantity: Math.abs(quantity), quantityUnit: exchange === 'okx' || inverse ? '张' : symbol.replace(/(?:USDT|USDC)$/, ''),
    entryPrice: pos(raw.avgPrice ?? raw.avgPx ?? raw.entryPrice) ?? NaN,
    markPrice: pos(raw.markPrice ?? raw.markPx),
    unrealizedPnl: num(raw.unrealisedPnl ?? raw.upl ?? raw.unRealizedProfit), pnlCurrency,
    leverage: pos(raw.leverage ?? raw.lever), liquidationPrice: pos(raw.liqPrice ?? raw.liquidationPrice),
    margin: exchange === 'binance' ? num(raw.positionInitialMargin ?? (raw.marginType === 'isolated' ? raw.isolatedMargin : null)) : num(raw.positionIM ?? raw.margin),
    marginMode: exchange === 'bybit' ? '按账户保证金模式' : str(raw.mgnMode ?? raw.marginType) || '—',
    stopLoss: pos(raw.stopLoss), takeProfit: pos(raw.takeProfit), openedAt: pos(raw.createdTime ?? raw.cTime),
  })
}

function parseSnapshot(x: unknown): PositionSnapshot | null {
  if (!x || typeof x !== 'object') return null
  const s = x as PositionSnapshot
  if (typeof s.accountId !== 'string' || !s.accountId || typeof s.accountName !== 'string' || !Number.isFinite(s.capturedAt) || s.capturedAt <= 0 || !Array.isArray(s.positions) || !['api','csv'].includes(s.source)) return null
  try {
    const positions = s.positions.filter(p => !isExcludedReviewSymbol(p.symbol)).map(p => {
      if (!['long','short'].includes(p.side)) throw new Error('direction')
      for (const value of [p.markPrice,p.unrealizedPnl,p.leverage,p.liquidationPrice,p.margin,p.stopLoss,p.takeProfit,p.openedAt]) if (value != null && !Number.isFinite(value)) throw new Error('invalid numeric field')
      return finish(p)
    })
    return { ...s, positions }
  } catch { return null }
}
export function loadPositionSnapshots(): PositionSnapshot[] {
  try { const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); return Array.isArray(data) ? data.map(parseSnapshot).filter((s): s is PositionSnapshot => !!s) : [] } catch { return [] }
}
export function savePositionSnapshot(next: PositionSnapshot): PositionSnapshot[] {
  const valid = parseSnapshot(next); if (!valid) throw new Error('持仓快照校验失败。')
  const old = loadPositionSnapshots()
  if (old.some(s => s.accountId === valid.accountId && s.capturedAt > valid.capturedAt)) throw new Error('导入快照早于已保存快照，未覆盖当前持仓。')
  const list = [valid, ...old.filter(s => s.accountId !== valid.accountId)]
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); return list
}

export const POSITION_CSV_HEADER = 'symbol,side,quantity,quantityUnit,entryPrice,markPrice,unrealizedPnl,pnlCurrency,leverage,liquidationPrice,margin,marginMode,stopLoss,takeProfit,openedAt'
export const POSITION_CSV_EXAMPLE = POSITION_CSV_HEADER + '\r\nBTCUSDT,long,0.01,BTC,85000,86000,10,USDT,3,60000,283.33,isolated,82000,90000,2026-10-01T08:00:00+08:00\r\n'
export function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false
  text = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') { if (quoted && text[i+1] === '"') { cell += '"'; i++ } else { if (!quoted && cell) throw new Error('CSV 引号格式错误'); quoted = !quoted } }
    else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(cell); cell = ''
      if (c !== ',') { if (row.some(x => x.trim())) rows.push(row); row = []; if (c === '\r' && text[i+1] === '\n') i++ }
    } else cell += c
  }
  if (quoted) throw new Error('CSV 引号没有闭合')
  row.push(cell); if (row.some(x => x.trim())) rows.push(row)
  return rows
}
export function parsePositionsCsv(text: string): { positions: ReviewPosition[]; excludedCount: number } {
  if (text.length > 2_000_000) throw new Error('CSV 文件过大，请限制在 2 MB 内。')
  const rows = csvRows(text), headers = rows.shift()?.map(s => s.trim()) ?? []
  for (const field of ['symbol','side','quantity','quantityUnit','entryPrice','pnlCurrency']) if (!headers.includes(field)) throw new Error(`CSV 缺少列 ${field}，请按模板导入。`)
  if (new Set(headers).size !== headers.length) throw new Error('CSV 存在重复列名')
  const excludedCount = 0; const positions: ReviewPosition[] = [], seen = new Set<string>()
  if (rows.length > 5000) throw new Error('最多导入 5000 行持仓。')
  rows.forEach((cells, index) => {
    if (cells.length !== headers.length) throw new Error(`第 ${index+2} 行列数与表头不一致`)
    const r = Object.fromEntries(headers.map((h, i) => [h, cells[i].trim()]))
    const symbol = r.symbol.toUpperCase()
    if (isExcludedReviewSymbol(symbol)) throw new Error(`第 ${index+2} 行缺少品种`)
    const side = ['long','多','buy'].includes(r.side.toLowerCase()) ? 'long' : ['short','空','sell'].includes(r.side.toLowerCase()) ? 'short' : null
    if (!side || !/^[A-Z0-9_:/-]{2,60}$/.test(symbol)) throw new Error(`第 ${index+2} 行品种或方向无效`)
    const optional = (key: string) => { if (!r[key]) return null; const n = num(r[key]); if (n == null || (key !== 'unrealizedPnl' && n < 0)) throw new Error(`第 ${index+2} 行 ${key} 无效`); return n }
    const openedAt = r.openedAt ? Date.parse(r.openedAt) : null
    if (openedAt != null && (!Number.isFinite(openedAt) || !/(Z|[+-]\d\d:\d\d)$/.test(r.openedAt))) throw new Error(`第 ${index+2} 行 openedAt 请填写带时区的 ISO 时间`)
    const id = `csv:${symbol}:${side}:${r.marginMode || ''}`
    if (seen.has(id)) throw new Error(`第 ${index+2} 行同品种、方向与保证金模式重复，请先合并。`)
    seen.add(id)
    positions.push(finish({ id, symbol, side, quantity: pos(r.quantity) ?? NaN, quantityUnit: r.quantityUnit, entryPrice: pos(r.entryPrice) ?? NaN, markPrice: optional('markPrice'), unrealizedPnl: optional('unrealizedPnl'), pnlCurrency: r.pnlCurrency.toUpperCase(), leverage: optional('leverage'), liquidationPrice: optional('liquidationPrice'), margin: optional('margin'), marginMode: r.marginMode || '—', stopLoss: optional('stopLoss'), takeProfit: optional('takeProfit'), openedAt }))
  })
  return { positions, excludedCount }
}

export function positionPnlTotals(snapshots: PositionSnapshot[]): { currency: string; value: number; missing: number }[] {
  const map = new Map<string, { currency: string; value: number; missing: number }>()
  for (const s of snapshots) for (const p of s.positions) {
    if (isExcludedReviewSymbol(p.symbol)) continue
    const total = map.get(p.pnlCurrency) ?? { currency: p.pnlCurrency, value: 0, missing: 0 }
    if (p.unrealizedPnl == null) total.missing++; else total.value += p.unrealizedPnl
    map.set(p.pnlCurrency, total)
  }
  return [...map.values()]
}
