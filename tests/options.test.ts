import assert from 'node:assert/strict'
import { DEFAULT_OPTION_PLAN as D, estimateOpeningFee, expiryPnl, expirySummary, modelPnl, normalCdf, openingCash, OptionPlan, optionValue, parseSavedPlans, scenarioGreeks, validateOptionPlan } from '../src/lib/options'
import { DeribitBook, DeribitInstrument, openingQuote, planFromBooks } from '../src/lib/deribitOptions'
let passed = 0
function test(name: string, fn: () => void) { fn(); passed++; console.log(`✓ ${name}`) }
function near(actual: number, expected: number, epsilon = 1e-7) { assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`) }
const p = (overrides: Partial<OptionPlan> = {}): OptionPlan => ({ ...D, spot: 84671.6, premium: 510, hedgePremium: 285, ...overrides })

test('计算示例：卖 76k Put 的六个到期情景及回本点', () => {
  const plan = p({ protect: false })
  for (const [price, pnl] of [[85000, 51], [76000, 51], [75000, -49], [72000, -349], [70000, -549], [0, -7549]]) near(expiryPnl(plan, price), pnl)
  const s = expirySummary(plan); near(s.maxProfit, 51); near(s.maxLoss, 7549); near(s.breakevens[0], 75490)
})
test('计算示例：76k/72k 保护价差的深跌上限与回本点', () => {
  for (const [price, pnl] of [[85000, 22.5], [76000, 22.5], [75000, -77.5], [72000, -377.5], [70000, -377.5], [0, -377.5]]) near(expiryPnl(p(), price), pnl)
  const s = expirySummary(p()); near(s.maxProfit, 22.5); near(s.maxLoss, 377.5); near(s.breakevens[0], 75775)
})
test('买 Call：成本、回本点、无限上涨收益', () => {
  const plan = p({ trade: 'long-call', protect: false, strike: 90000, premium: 2000, fees: 2 })
  near(openingCash(plan), -200); near(expiryPnl(plan, 92020), 0); near(expiryPnl(plan, 100000), 798)
  const s = expirySummary(plan); near(s.maxLoss, 202); assert.equal(s.maxProfit, Infinity)
})
test('买 Put：下跌收益有限，归零价上限正确', () => {
  const plan = p({ trade: 'long-put', protect: false, fees: 2 })
  near(expiryPnl(plan, 75470), 0); near(expirySummary(plan).maxProfit, 7547); near(expirySummary(plan).maxLoss, 53)
})
test('裸卖 Call：美元损失无限', () => {
  const plan = p({ trade: 'short-call', protect: false, fees: 2 })
  assert.equal(expirySummary(plan).maxLoss, Infinity); near(expiryPnl(plan, 77000), -51)
})
test('Call 保护价差限制上涨损失', () => {
  const plan = p({ trade: 'short-call', hedgeStrike: 80000 })
  near(expiryPnl(plan, 76000), 22.5); near(expiryPnl(plan, 100000), -377.5)
  near(expirySummary(plan).maxLoss, 377.5); near(expirySummary(plan).breakevens[0], 76225)
})
test('费用只扣一次，开仓毛现金流保持原义', () => {
  near(openingCash(p({ fees: 5 })), 22.5); near(expiryPnl(p({ fees: 5 }), 85000), 17.5)
  near(expirySummary(p({ fees: 5 })).maxLoss, 382.5)
})
test('标准开仓费：0.03% 名义量、12.5% 权利金上限', () => {
  near(estimateOpeningFee(p({ protect: false })), 2.540148)
  near(estimateOpeningFee(p()), 5.080296)
  near(estimateOpeningFee(p({ protect: false, premium: 1 })), 0.0125)
  near(estimateOpeningFee(p({ settlement: 'BTC', protect: false, premium: 0.006 })), 0.00003)
})
test('BTC 卖 Put：原生赔付除以结算价，不能当美元固定利润', () => {
  const plan = p({ settlement: 'BTC', protect: false, premium: 0.006 })
  near(expiryPnl(plan, 85000), 0.0006); near(expiryPnl(plan, 70000), 0.0006 - 6000 / 70000 * 0.1)
  assert.equal(expirySummary(plan).maxLoss, Infinity)
  near(expirySummary(plan).breakevens[0], 76000 / 1.006)
  assert.ok(Number.isNaN(expiryPnl(plan, 0)))
})
test('BTC Put 价差仍有无限 BTC 亏损极限', () => {
  const plan = p({ settlement: 'BTC', premium: 0.006, hedgePremium: 0.0032 })
  near(expiryPnl(plan, 70000), 0.00028 - 4000 / 70000 * 0.1)
  assert.equal(expirySummary(plan).maxLoss, Infinity)
  near(expirySummary(plan).maxProfit, 0.00028)
})
test('BTC 买 Put 无限币收益；BTC 裸卖 Call 币亏损有界', () => {
  assert.equal(expirySummary(p({ settlement: 'BTC', trade: 'long-put', protect: false, premium: 0.006 })).maxProfit, Infinity)
  const plan = p({ settlement: 'BTC', trade: 'short-call', protect: false, premium: 0.006 })
  near(expirySummary(plan).maxLoss, 0.0994); near(expirySummary(plan).breakevens[0], 76000 / 0.994)
})
test('BTC Call 价差最坏值在保护行权价，而非无穷远', () => {
  const plan = p({ settlement: 'BTC', trade: 'short-call', premium: 0.006, hedgePremium: 0.003, hedgeStrike: 80000 })
  near(expirySummary(plan).maxLoss, 4000 / 80000 * 0.1 - 0.0003)
})
test('零费用免费期权、无回本点的负收益组合均可解释', () => {
  assert.ok(expirySummary(p({ trade: 'long-call', protect: false, premium: 0 })).zeroRanges.length)
  const s = expirySummary(p({ hedgePremium: 600 })); assert.equal(s.maxProfit, 0); assert.equal(s.breakevens.length, 0); assert.ok(s.bestPnl < 0)
})
test('输入校验：空值、负数、保护方向、无效类型', () => {
  for (const overrides of [{ quantity: 0 }, { quantity: NaN }, { premium: -1 }, { fees: -1 }, { days: Infinity }, { iv: NaN }, { hedgeStrike: 80000 }, { hedgePremium: -1 }, { trade: 'long-put' as const }, { trade: 'invalid' as never }]) assert.ok(validateOptionPlan(p(overrides)).length)
  assert.equal(validateOptionPlan(p()).length, 0)
})
test('标准 B-S 已知值与看涨看跌平价（零利率）', () => {
  near(optionValue('call', 100, 100, 365, 20), 7.965567455, 2e-5)
  near(optionValue('call', 110, 100, 90, 35) - optionValue('put', 110, 100, 90, 35), 10, 1e-10)
  near(normalCdf(0), 0.5, 1e-8)
})
test('零天数、零 IV、零价格均退化为内在价值', () => {
  near(optionValue('call', 110, 100, 0, 40), 10); near(optionValue('put', 90, 100, 30, 0), 10)
  near(optionValue('put', 0, 100, 30, 40), 100)
  for (const settlement of ['USDC', 'BTC'] as const) near(modelPnl(p({ settlement }), 70000, 0), expiryPnl(p({ settlement }), 70000))
})
test('模型敏感度：多头 Call 的 Delta / Vega 为正、Theta 为负', () => {
  const g = scenarioGreeks(p({ trade: 'long-call', protect: false }), 80000, 30)!
  assert.ok(g.delta > 0 && g.vega > 0 && g.theta < 0)
  assert.equal(scenarioGreeks(p(), 80000, 0), null)
})
test('两腿使用独立 IV，保护腿 IV 变化会改变估值', () => {
  assert.ok(modelPnl(p({ hedgeIv: 100 }), 74000, 7) > modelPnl(p({ hedgeIv: 10 }), 74000, 7))
})
test('随机情景落在解析边界内、解析回本点代入为零', () => {
  for (const settlement of ['USDC', 'BTC'] as const) for (const trade of ['long-call', 'long-put', 'short-call', 'short-put'] as const) for (const protect of [false, true]) {
    if (protect && trade.startsWith('long')) continue
    const plan = p({ settlement, trade, protect, premium: settlement === 'BTC' ? 0.01 : 1000, hedgePremium: settlement === 'BTC' ? 0.004 : 400, fees: settlement === 'BTC' ? 0.00003 : 3, hedgeStrike: trade.endsWith('call') ? 80000 : 72000 })
    const s = expirySummary(plan)
    for (const price of [1, 100, 30000, 70000, 72000, 75000, 76000, 78000, 80000, 100000, 1000000]) {
      const pnl = expiryPnl(plan, price); assert.ok(pnl <= s.bestPnl + 1e-7 && pnl >= s.worstPnl - 1e-7)
    }
    for (const root of s.breakevens) near(expiryPnl(plan, root), 0)
  }
})
const now = 1791028363000
const instrument: DeribitInstrument = { instrument_name: 'BTC_USDC-30OCT26-76000-P', kind: 'option', base_currency: 'BTC', quote_currency: 'USDC', settlement_currency: 'USDC', option_type: 'put', strike: 76000, expiration_timestamp: now + 27 * 86400000, contract_size: 1, min_trade_amount: 0.01, is_active: true }
const book: DeribitBook = { instrument_name: instrument.instrument_name, timestamp: now - 1000, state: 'open', best_bid_price: 510, best_bid_amount: 20, best_ask_price: 545, best_ask_amount: 20, mark_price: 529, mark_iv: 37, index_price: 84671.6, bids: [[510, 20]], asks: [[545, 20]] }
test('报价带入：卖取买一、买取卖一，禁止标记价替代', () => {
  near(openingQuote(book, 'sell', 0.1, now), 510); near(openingQuote(book, 'buy', 0.1, now), 545)
  for (const invalid of [{ best_bid_price: 0 }, { best_bid_price: null }, { best_bid_amount: 0 }, { best_bid_amount: 0.05 }, { timestamp: now - 61000 }, { timestamp: now + 11000 }, { state: 'closed' }]) assert.throws(() => openingQuote({ ...book, ...invalid }, 'sell', 0.1, now))
})
test('报价带入校验产品、数量精度、到期和保护方向', () => {
  const single = p({ protect: false })
  const result = planFromBooks(single, instrument, book, undefined, now)
  near(result.plan.premium, 510); near(result.plan.days, 27); near(result.plan.spot, 84671.6)
  for (const invalid of [{ contract_size: 10 }, { settlement_currency: 'BTC' }, { expiration_timestamp: now }, { option_type: 'call' as const }, { min_trade_amount: 1 }]) assert.throws(() => planFromBooks(single, { ...instrument, ...invalid }, book, undefined, now))
  assert.throws(() => planFromBooks(p({ protect: false, quantity: 0.015 }), instrument, book, undefined, now))
  assert.throws(() => planFromBooks(p(), instrument, book, undefined, now))
})
test('双腿报价：同到期且同产品，保护买入用卖一', () => {
  const hedge = { instrument: { ...instrument, instrument_name: 'BTC_USDC-30OCT26-72000-P', strike: 72000 }, book: { ...book, instrument_name: 'BTC_USDC-30OCT26-72000-P', best_bid_price: 250, best_ask_price: 285 } }
  near(openingCash(planFromBooks(p(), instrument, book, hedge, now).plan), 22.5)
  assert.throws(() => planFromBooks(p(), instrument, book, { ...hedge, instrument: { ...hedge.instrument, expiration_timestamp: now + 86400000 } }, now))
})
test('本地方案读回：校验坏数据、历史元信息不伪装实时', () => {
  const good = { id: 'test', name: '历史方案', savedAt: now, plan: p() }
  assert.equal(parseSavedPlans([null, {}, good, { ...good, plan: p({ quantity: -1 }) }]).length, 1)
  assert.equal(parseSavedPlans({}).length, 0)
  assert.equal(parseSavedPlans([{ ...good, quote: { timestamp: 'bad' } }])[0].quote, undefined)
})
console.log(`\n${passed} option test groups passed.`)
