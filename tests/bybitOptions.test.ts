import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { DEFAULT_OPTION_PLAN as D, expiryPnl, expirySummary, modelPnl, estimateOpeningFee, parseSavedPlans, scenarioGreeks } from '../src/lib/options'
import { bybitGet, bybitPlanFromBooks, loadBybitInstruments, loadBybitBook, normalizeBybitInstrument, normalizeBybitTicker, BybitRawInstrument, BybitRawTicker } from '../src/lib/bybitOptions'

export async function run() {
  let passed = 0
  const test = async (name: string, fn: () => unknown) => { await fn(); passed++; console.log(`✓ ${name}`) }
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`)
  const now = Date.now(), expiry = now + 30 * 86400000
  const raw: BybitRawInstrument = { symbol: 'BTC-30OCT26-86500-C-USDT', status: 'Trading', baseCoin: 'BTC', quoteCoin: 'USDT', settleCoin: 'USDT', optionsType: 'Call', deliveryTime: String(expiry), deliveryFeeRate: '0.00015', lotSizeFilter: { minOrderQty: '0.01', maxOrderQty: '500', qtyStep: '0.01' }, priceFilter: { tickSize: '5' } }
  const ticker: BybitRawTicker = { symbol: raw.symbol, bid1Price: '690', bid1Size: '2', bid1Iv: '0.308', ask1Price: '695', ask1Size: '2', ask1Iv: '0.309', markPrice: '693', markIv: '0.3085', indexPrice: '85282.9', underlyingPrice: '85300' }
  const instrument = normalizeBybitInstrument(raw, now)!, book = normalizeBybitTicker(ticker, now)
  const plan = { ...D, settlement: 'USDT' as const, trade: 'long-call' as const, protect: false, strike: 86500, premium: 695, quantity: 0.1, fees: 0, iv: 30.9, days: 4 + 17 / 24 }
  await test('USDT 计算示例：0.1 BTC Call 到期 88000 盈利 80.5、回本 87195', () => {
    near(expiryPnl(plan, 88000), 80.5); near(expirySummary(plan).maxLoss, 69.5); near(expirySummary(plan).breakevens[0], 87195)
    const spread = { ...D, settlement: 'USDT' as const, premium: 500, hedgePremium: 280 }
    near(expiryPnl(spread, 0), -378); near(expirySummary(spread).maxProfit, 22); near(expirySummary(spread).maxLoss, 378)
  })
  await test('USDT 提前平仓与 USDC 线性模型一致，零剩余时间回到到期值', () => {
    for (const price of [0, 76000, 86500, 88000, 100000]) {
      near(modelPnl(plan, price, 0), expiryPnl(plan, price))
      near(modelPnl(plan, price, 3 + 17 / 24), modelPnl({ ...plan, settlement: 'USDC' }, price, 3 + 17 / 24))
    }
    const g = scenarioGreeks(plan, 88000, 3 + 17 / 24)!
    assert.ok(g.delta > 0 && g.gamma > 0 && g.theta < 0 && g.vega > 0)
    assert.ok(modelPnl(plan, 88000, 3 + 17 / 24) > expiryPnl(plan, 88000))
    assert.equal(parseSavedPlans([{ id: 'usdt', name: 'Bybit', savedAt: now, plan }]).length, 1)
  })
  await test('Bybit 开仓费采用 7% 权利金上限，与 Deribit 12.5% 区分', () => {
    near(estimateOpeningFee({ ...plan, spot: 100000, premium: 100 }), 0.7)
    near(estimateOpeningFee({ ...plan, spot: 100000, premium: 100, settlement: 'USDC' }), 1.25)
    near(estimateOpeningFee({ ...plan, spot: 100000, premium: 1000 }), 3)
  })
  await test('合约过滤、行权价解析、IV 小数转百分数；空报价不转为零', () => {
    assert.equal(instrument.strike, 86500); near(book.ask_iv, 30.9); near(book.bid_iv, 30.8)
    assert.equal(normalizeBybitTicker({ ...ticker, ask1Iv: '0.3182' }, now).ask_iv, 31.82)
    for (const override of [{ status: 'Settling' }, { settleCoin: 'USDC' }, { quoteCoin: 'USDC' }, { optionsType: 'Put' }, { deliveryTime: String(now) }, { symbol: 'BTC-30OCT26-86500-C' }, { lotSizeFilter: { ...raw.lotSizeFilter, qtyStep: '' } }]) assert.equal(normalizeBybitInstrument({ ...raw, ...override }, now), null)
    assert.ok(Number.isNaN(normalizeBybitTicker({ ...ticker, bid1Price: '' }, now).best_bid_price))
  })
  await test('买入取卖一和卖一 IV，卖出取买一；缺侧 IV 才回退标记 IV', () => {
    const bought = bybitPlanFromBooks(plan, instrument, book, undefined, now)
    near(bought.plan.premium, 695); near(bought.plan.iv, 30.9); near(bought.plan.days, 30)
    const sold = bybitPlanFromBooks({ ...plan, trade: 'short-call' }, instrument, book, undefined, now)
    near(sold.plan.premium, 690); near(sold.plan.iv, 30.8)
    near(bybitPlanFromBooks(plan, instrument, { ...book, ask_iv: NaN }, undefined, now).plan.iv, 30.85)
  })
  await test('阻止过时/未来快照、缺报价、深度不足、交叉盘口和错误数量', () => {
    for (const override of [{ timestamp: now - 61000 }, { timestamp: now + 11000 }, { best_ask_price: NaN }, { best_ask_amount: 0.09 }, { best_bid_price: 700 }, { index_price: NaN }, { mark_iv: NaN }]) assert.throws(() => bybitPlanFromBooks(plan, instrument, { ...book, ...override }, undefined, now))
    for (const quantity of [0.005, 0.015, 501, NaN]) assert.throws(() => bybitPlanFromBooks({ ...plan, quantity }, instrument, book, undefined, now))
    assert.throws(() => bybitPlanFromBooks({ ...plan, settlement: 'USDC' }, instrument, book, undefined, now))
  })
  await test('保护腿买入报价、期限与保护方向校验', () => {
    const p = { ...plan, trade: 'short-call' as const, protect: true }
    const h = { instrument: { ...instrument, instrument_name: 'BTC-30OCT26-90000-C-USDT', strike: 90000 }, book: { ...book, instrument_name: 'BTC-30OCT26-90000-C-USDT', best_bid_price: 190, best_ask_price: 200 } }
    near(bybitPlanFromBooks(p, instrument, book, h, now).plan.hedgePremium, 200)
    assert.throws(() => bybitPlanFromBooks(p, instrument, book, undefined, now))
    for (const override of [{ expiration_timestamp: expiry + 1 }, { strike: 85000 }, { settlement_currency: 'USDC' }]) assert.throws(() => bybitPlanFromBooks(p, instrument, book, { ...h, instrument: { ...h.instrument, ...override } }, now))
  })
  // Exercise the exact production IPC block, not a copied URL policy.
  await test('桌面行情通道只接受 Bybit 两个公开期权端点', async () => {
    const source = fs.readFileSync('electron/main.cjs', 'utf8')
    const block = source.slice(source.indexOf('const ALLOWED_HOSTS ='), source.indexOf('// AI接口POST代理'))
    let handler: (_: unknown, url: string) => Promise<unknown> = null!, calls = 0
    vm.runInNewContext(block, { URL, AbortSignal, handle: (_: string, fn: typeof handler) => { handler = fn }, net: { fetch: async () => { calls++; return { ok: true, json: async () => ({ ok: true }) } } } })
    for (const url of ['https://api.bybit.com/v5/order/create?category=option', 'https://api.bybit.com/v5/market/tickers?category=spot', 'https://api.bybit.com/v5/market/tickers?category=option&category=spot', 'http://api.bybit.com/v5/market/tickers?category=option', 'https://user@api.bybit.com/v5/market/tickers?category=option']) await assert.rejects(handler(null, url))
    assert.equal(calls, 0)
    await handler(null, 'https://api.bybit.com/v5/market/tickers?category=option&baseCoin=BTC')
    assert.equal(calls, 1)
  })
  const originalWindow = (globalThis as any).window
  try {
    let requests: URL[] = []
    const mock = (fn: (u: URL) => unknown) => { requests = []; (globalThis as any).window = { trainerNative: { fetchJson: async (url: string) => { const u = new URL(url); requests.push(u); return fn(u) } } } }
    const ok = (result: unknown) => ({ retCode: 0, retMsg: 'OK', result, time: now })
    await test('公开请求分页并去重，固定 option 产品，单合约取数匹配', async () => {
      mock(u => ok({ list: [raw], nextPageCursor: u.searchParams.has('cursor') ? '' : 'page2' }))
      assert.equal((await loadBybitInstruments()).length, 1); assert.equal(requests.length, 2)
      assert.ok(requests.every(u => u.searchParams.get('category') === 'option' && u.hostname === 'api.bybit.com'))
      mock(() => ok({ list: [ticker] }))
      near((await loadBybitBook(raw.symbol)).ask_iv, 30.9)
      assert.equal(requests[0].searchParams.get('symbol'), raw.symbol)
      await assert.rejects(loadBybitBook('missing'))
    })
    await test('API 失败、分页循环、缺服务器时间、取消请求均不带入坏数据', async () => {
      mock(() => ok({ list: [raw], nextPageCursor: 'repeated' })); await assert.rejects(loadBybitInstruments(), /游标重复/)
      mock(() => ({ retCode: 10001, retMsg: 'bad request' })); await assert.rejects(bybitGet('tickers', {}), /10001/)
      mock(() => ({ retCode: 0, result: {} })); await assert.rejects(bybitGet('tickers', {}), /服务器时间/)
      mock(() => new Promise(() => {})); const c = new AbortController(); c.abort(); await assert.rejects(bybitGet('tickers', {}, c.signal), /取消/)
    })
  } finally { (globalThis as any).window = originalWindow }
  console.log(`\n${passed} Bybit test groups passed.`)
}
