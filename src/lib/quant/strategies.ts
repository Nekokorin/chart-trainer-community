import { QStrategyDef } from './types'
import { atr, ema } from './qindicators'
// The engine executes the strategy decision at the following open.
/** EMA金叉（验证用例）：快线上穿慢线做多，下穿平仓。教科书策略，用于核对引擎正确性。 */
const emaCross: QStrategyDef = {
  id: 'ema-cross',
  name: 'EMA金叉（验证用例）',
  description:
    '快EMA上穿慢EMA时做多，下穿时平仓。只做多不做空。这是引擎验证用的教科书策略，不构成任何交易建议——它存在的意义是让你亲眼看到：扫参数会出现噪音尖峰、加上成本后绩效如何变化。',
  params: [
    { key: 'fast', label: '快线周期', def: 20, min: 3, max: 120, step: 1 },
    { key: 'slow', label: '慢线周期', def: 50, min: 5, max: 300, step: 1 },
  ],
  warmup: (p) => Math.ceil(Math.max(p.fast, p.slow)) + 1,
  validate: (p) => (p.fast >= p.slow ? '快线周期必须小于慢线周期' : null),
  prepare: (bars, p) => {
    const closes = bars.map((b) => b.close)
    const fast = ema(closes, Math.round(p.fast))
    const slow = ema(closes, Math.round(p.slow))
    return (i, pos) => {
      const f = fast[i]
      const sl = slow[i]
      const fPrev = fast[i - 1]
      const sPrev = slow[i - 1]
      if (isNaN(f) || isNaN(sl) || isNaN(fPrev) || isNaN(sPrev)) return null
      const crossUp = fPrev <= sPrev && f > sl
      const crossDown = fPrev >= sPrev && f < sl
      if (pos !== 'long' && crossUp) return { target: 'long', reason: `EMA${p.fast}上穿EMA${p.slow}` }
      if (pos === 'long' && crossDown) return { target: 'flat', reason: `EMA${p.fast}下穿EMA${p.slow}` }
      return null
    }
  },
}

/** EMA金叉+ATR止损：同上，但入场时按 ATR 倍数挂保护性止损（测试引擎止损路径 + 展示风控对绩效的影响） */
const emaCrossAtr: QStrategyDef = {
  id: 'ema-cross-atr',
  name: 'EMA金叉+ATR止损',
  description:
    'EMA金叉做多、死叉平仓，入场同时按 入场价−ATR×倍数 挂保护性止损。与纯金叉版对比可以看到：止损如何改变回撤与收益的形状。同为教学验证用例。',
  params: [
    { key: 'fast', label: '快线周期', def: 20, min: 3, max: 120, step: 1 },
    { key: 'slow', label: '慢线周期', def: 50, min: 5, max: 300, step: 1 },
    { key: 'atrLen', label: 'ATR周期', def: 14, min: 5, max: 50, step: 1 },
    { key: 'atrMult', label: 'ATR止损倍数', def: 2.5, min: 0.5, max: 8, step: 0.5 },
  ],
  warmup: (p) => Math.ceil(Math.max(p.fast, p.slow, p.atrLen)) + 1,
  validate: (p) => (p.fast >= p.slow ? '快线周期必须小于慢线周期' : null),
  prepare: (bars, p) => {
    const closes = bars.map((b) => b.close)
    const highs = bars.map((b) => b.high)
    const lows = bars.map((b) => b.low)
    const fast = ema(closes, Math.round(p.fast))
    const slow = ema(closes, Math.round(p.slow))
    const a = atr(highs, lows, closes, Math.round(p.atrLen))
    return (i, pos) => {
      const f = fast[i]
      const sl = slow[i]
      const fPrev = fast[i - 1]
      const sPrev = slow[i - 1]
      if (isNaN(f) || isNaN(sl) || isNaN(fPrev) || isNaN(sPrev) || isNaN(a[i])) return null
      const crossUp = fPrev <= sPrev && f > sl
      const crossDown = fPrev >= sPrev && f < sl
      if (pos !== 'long' && crossUp) {
        const stop = closes[i] - a[i] * p.atrMult
        return { target: 'long', stop, reason: `EMA金叉，止损=${stop.toFixed(2)}(ATR×${p.atrMult})` }
      }
      if (pos === 'long' && crossDown) return { target: 'flat', reason: 'EMA死叉' }
      return null
    }
  },
}

export const STRATEGIES: QStrategyDef[] = [emaCross, emaCrossAtr]

export function getStrategy(id: string): QStrategyDef {
  const s = STRATEGIES.find((x) => x.id === id)
  if (!s) throw new Error(`未知策略：${id}`)
  return s
}
