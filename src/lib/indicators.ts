/** 内置技术指标目录（全部来自 KLineCharts 内置计算，参数可调） */
export interface IndicatorDef {
  name: string
  label: string
  pane: 'main' | 'sub'
  defaultParams: number[]
  paramHint: string
}

export const INDICATORS: IndicatorDef[] = [
  // 主图叠加
  { name: 'MA', label: '均线 MA', pane: 'main', defaultParams: [5, 10, 30, 60], paramHint: '周期，逗号分隔' },
  { name: 'EMA', label: '指数均线 EMA', pane: 'main', defaultParams: [12, 26, 55], paramHint: '周期，逗号分隔' },
  { name: 'BOLL', label: '布林带 BOLL', pane: 'main', defaultParams: [20, 2], paramHint: '周期, 标准差倍数' },
  { name: 'SAR', label: '抛物线 SAR', pane: 'main', defaultParams: [2, 2, 20], paramHint: '起始, 步长, 最大（单位0.01）' },
  { name: 'BBI', label: '多空指数 BBI', pane: 'main', defaultParams: [3, 6, 12, 24], paramHint: '四个周期' },
  // 副图
  { name: 'VOL', label: '成交量 VOL', pane: 'sub', defaultParams: [], paramHint: '量均线周期，留空=不画均线' },
  { name: 'MACD', label: 'MACD', pane: 'sub', defaultParams: [12, 26, 9], paramHint: '快线, 慢线, DEA' },
  { name: 'KDJ', label: '随机指标 KDJ', pane: 'sub', defaultParams: [9, 3, 3], paramHint: 'N, K平滑, D平滑' },
  { name: 'RSI', label: '相对强弱 RSI', pane: 'sub', defaultParams: [6, 12, 24], paramHint: '周期，逗号分隔' },
  { name: 'WR', label: '威廉指标 WR', pane: 'sub', defaultParams: [6, 10, 14], paramHint: '周期，逗号分隔' },
  { name: 'CCI', label: '顺势指标 CCI', pane: 'sub', defaultParams: [20], paramHint: '周期' },
  { name: 'OBV', label: '能量潮 OBV', pane: 'sub', defaultParams: [30], paramHint: '均线周期' },
]

export interface ActiveIndicator {
  name: string
  params: number[]
}

export function parseParams(input: string): number[] {
  return input
    .split(/[,，\s]+/)
    .map((s) => parseFloat(s))
    .filter((n) => isFinite(n) && n > 0)
}
