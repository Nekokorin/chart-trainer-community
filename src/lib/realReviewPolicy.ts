// Imported trades are independent of simulated training. Include every valid symbol.
export function isExcludedReviewSymbol(symbol: unknown): boolean {
  return typeof symbol !== 'string' || !symbol.trim()
}
export const REVIEW_EXCLUSION_NOTE = '仅统计主动导入的记录。快照不自动刷新，训练盈亏单独计算。'
