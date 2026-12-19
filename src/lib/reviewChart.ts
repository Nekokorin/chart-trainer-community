import { ChartPoint } from './reviewAnalytics'

export const localDateInput = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function parseDay(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number), d = new Date(year, month - 1, day)
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d : null
}
/** Inclusive local dates; today ends at now rather than a future midnight. */
export function reviewDateBounds(from: string, to: string, now: number) {
  const first = parseDay(from), last = parseDay(to)
  if (!first || !last || +first > +last || +first > now || to > localDateInput(now)) return null
  const next = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)
  return { since: +first, until: Math.min(+next - 1, now) }
}
/** Carry known cumulative values to boundaries, without resetting or interpolating PnL. */
export function reviewChartWindow(points: ChartPoint[], since: number, until: number): ChartPoint[] {
  if (!points.length || since > until || until < points[0].ts) return []
  const visible = points.filter(p => p.ts >= since && p.ts <= until)
  let previous: ChartPoint | undefined
  for (const p of points) { if (p.ts >= since) break; previous = p }
  if (previous && (!visible.length || visible[0].ts > since)) visible.unshift({ ...previous, ts: since })
  const last = visible[visible.length - 1]
  if (last && last.ts < until) visible.push({ ...last, ts: until })
  return visible
}
export interface ReviewTick { ts: number; label: string }
/** Calendar ticks depend on time and available pixels, never on trade density. */
export function reviewTimeTicks(min: number, max: number, pixels: number): ReviewTick[] {
  const shortDate = (t: number, year = false) => new Date(t).toLocaleDateString('zh-CN', { ...(year ? { year: 'numeric' as const } : {}), month: '2-digit', day: '2-digit' })
  if (min === max) return [{ ts: min, label: shortDate(min) }]
  if (max - min < 60000) return [{ ts: max, label: new Date(max).toLocaleTimeString('zh-CN', { hour12: false }) }]
  const spanDays = (max - min) / 86400000, capacity = Math.max(2, Math.min(14, Math.floor(pixels / 76)))
  const crossYear = new Date(min).getFullYear() !== new Date(max).getFullYear(), candidates: ReviewTick[] = []
  const add = (ts: number, label: string) => { if (ts >= min && ts <= max) candidates.push({ ts, label }) }
  if (spanDays < 2) {
    const step = [1, 2, 3, 4, 6, 12, 24].find(n => n >= (max - min) / 3600000 / capacity) || 24
    const d = new Date(min); d.setMinutes(0, 0, 0); d.setHours(Math.ceil(d.getHours() / step) * step)
    for (let guard = 0; +d <= max && guard < 100; guard++, d.setHours(d.getHours() + step)) add(+d, d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }))
  } else if (spanDays < 100) {
    const step = [1, 2, 3, 5, 7, 14, 21, 30].find(n => n >= spanDays / capacity) || 30
    const d = new Date(min); d.setHours(0, 0, 0); if (+d < min) d.setDate(d.getDate() + 1)
    for (let guard = 0; +d <= max && guard < 100; guard++, d.setDate(d.getDate() + step)) add(+d, shortDate(+d, crossYear))
  } else {
    const months = (new Date(max).getFullYear() - new Date(min).getFullYear()) * 12 + new Date(max).getMonth() - new Date(min).getMonth()
    const step = Math.max(1, Math.ceil(months / capacity)), d = new Date(min)
    d.setDate(1); d.setHours(0, 0, 0); if (+d < min) d.setMonth(d.getMonth() + 1)
    for (let guard = 0; +d <= max && guard < 100; guard++, d.setMonth(d.getMonth() + step)) add(+d, shortDate(+d, crossYear))
  }
  const gap = crossYear ? 90 : 60, distance = (a: number, b: number) => Math.abs(a - b) / (max - min) * pixels
  const result: ReviewTick[] = []
  for (const tick of candidates) if (!result.length || distance(tick.ts, result[result.length - 1].ts) >= gap) result.push(tick)
  const boundaryLabel = (ts: number) => spanDays < 2 ? new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : shortDate(ts, crossYear)
  if (!result.length || distance(min, result[0].ts) >= gap) result.unshift({ ts: min, label: boundaryLabel(min) })
  if (distance(max, result[result.length - 1].ts) >= gap) result.push({ ts: max, label: boundaryLabel(max) })
  return result
}
export function reviewValueScale(values: number[], includeZero: boolean) {
  let min = includeZero ? 0 : values[0], max = min
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value) }
  const span = max - min || Math.max(Math.abs(max) * .1, 1), raw = span / 5, magnitude = 10 ** Math.floor(Math.log10(raw)), fraction = raw / magnitude
  const step = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10) * magnitude
  const low = Math.floor((min - span * .06) / step) * step, high = Math.ceil((max + span * .06) / step) * step, ticks: number[] = []
  for (let i = 0; i <= 12; i++) { const v = low + i * step; if (v > high + step * .001) break; ticks.push(Math.abs(v) < step * .001 ? 0 : Number(v.toPrecision(12))) }
  return { low, high, ticks, step }
}
export function nearestReviewPoint(points: ChartPoint[], target: number) {
  let low = 0, high = points.length - 1
  while (low < high) { const mid = Math.floor((low + high) / 2); if (points[mid].ts < target) low = mid + 1; else high = mid }
  return low > 0 && Math.abs(points[low - 1].ts - target) < Math.abs(points[low].ts - target) ? low - 1 : low
}
