/** Match the option-chain display: show complete days and hours, without rounding up expiry. */
export function splitOptionDuration(days: number): { days: number; hours: number } {
  if (!Number.isFinite(days) || days < 0) return { days: NaN, hours: NaN }
  const totalHours = Math.floor(days * 24 + 1e-8)
  return { days: Math.floor(totalHours / 24), hours: totalHours % 24 }
}

export function formatOptionDuration(days: number): string {
  const parts = splitOptionDuration(days)
  if (!Number.isFinite(parts.days)) return '—'
  if (days > 0 && parts.days === 0 && parts.hours === 0) return '不足 1 小时'
  return `${parts.days} 日 ${parts.hours} 小时`
}
