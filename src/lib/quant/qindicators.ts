/** 回测用指标计算：输入收盘价数组，输出与输入等长的指标数组（未就绪位置为 NaN）。
 *  与图表指标(lib/indicators.ts=KLineCharts内置)无关，这里是纯数学实现，冒烟测试可独立验证。 */

/** 简单移动平均：前 period-1 位为 NaN */
export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  if (period <= 0 || values.length < period) return out
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out[i] = sum / period
  }
  return out
}

/** 指数移动平均：种子用前 period 根的 SMA（TradingView/talib 同款算法），之前为 NaN */
export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  if (period <= 0 || values.length < period) return out
  const k = 2 / (period + 1)
  let seed = 0
  for (let i = 0; i < period; i++) seed += values[i]
  let prev = seed / period
  out[period - 1] = prev
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

/** 最高价滚动窗口最大值（不含当前bar，用于突破判定），未就绪为 NaN */
export function rollingMax(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(NaN)
  for (let i = period; i < values.length; i++) {
    let m = -Infinity
    for (let j = i - period; j < i; j++) if (values[j] > m) m = values[j]
    out[i] = m
  }
  return out
}

/** ATR（Wilder 平滑），用于波动止损；前 period 位为 NaN */
export function atr(high: number[], low: number[], close: number[], period: number): number[] {
  const n = high.length
  const out = new Array<number>(n).fill(NaN)
  if (n < period + 1) return out
  const tr = new Array<number>(n).fill(NaN)
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]))
  }
  let seed = 0
  for (let i = 1; i <= period; i++) seed += tr[i]
  let prev = seed / period
  out[period] = prev
  for (let i = period + 1; i < n; i++) {
    prev = (prev * (period - 1) + tr[i]) / period
    out[i] = prev
  }
  return out
}
