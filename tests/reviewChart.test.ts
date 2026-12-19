import assert from 'node:assert/strict'
import { localDateInput, nearestReviewPoint, reviewChartWindow, reviewDateBounds, reviewTimeTicks, reviewValueScale } from '../src/lib/reviewChart'

export async function run() {
  let count = 0
  const test = (name: string, fn: () => void) => { fn(); count++; console.log(`✓ ${name}`) }
  const ts = (m: number, d: number, h = 0) => new Date(2026, m - 1, d, h).getTime()
  test('半年视图按自然月布置多个刻度，窄屏降密度且不越界', () => {
    const a = ts(4, 28), b = ts(10, 5), wide = reviewTimeTicks(a, b, 1000), narrow = reviewTimeTicks(a, b, 240)
    assert.ok(wide.length >= 6); assert.ok(wide.some(t => t.ts === ts(5, 1))); assert.ok(wide.some(t => t.ts === ts(10, 1)))
    assert.ok(narrow.length < wide.length)
    for (const [ticks, width] of [[wide, 1000], [narrow, 240]] as const) for (let i = 0; i < ticks.length; i++) {
      assert.ok(ticks[i].ts >= a && ticks[i].ts <= b)
      if (i) assert.ok((ticks[i].ts - ticks[i - 1].ts) / (b - a) * width >= 59)
    }
  })
  test('近一月有细分日期，跨年带年份，单日显示时间，单点只一个刻度', () => {
    assert.ok(reviewTimeTicks(ts(9, 5), ts(10, 5), 700).length >= 6)
    const cross = reviewTimeTicks(new Date(2025, 11, 1).getTime(), ts(2, 5), 700)
    assert.ok(cross.every(p => /2025|2026/.test(p.label)))
    assert.ok(reviewTimeTicks(ts(10, 5), ts(10, 5, 12), 700).every(p => p.label.includes(':')))
    assert.equal(reviewTimeTicks(ts(10, 5), ts(10, 5), 200).length, 1)
    assert.equal(reviewTimeTicks(ts(10, 5) - 1, ts(10, 5), 700).length, 1)
  })
  test('纵轴使用整洁步长并包含真实极值与零；资金视图保留细节', () => {
    const mixed = reviewValueScale([-304.74, 1707.22], true)
    assert.equal(mixed.step, 500); assert.ok(mixed.low < -304.74 && mixed.high > 1707.22); assert.ok(mixed.ticks.includes(0))
    const money = reviewValueScale([10000, 10500], false)
    assert.ok(money.low > 9000); assert.ok(money.high > 10500)
    for (const values of [[0], [5], [-5], [.0001, .0002], [1e8, 2e8]]) {
      const s = reviewValueScale(values, true); assert.ok(s.high > s.low); assert.ok(s.ticks.length >= 2 && s.ticks.length <= 13)
      assert.ok(s.ticks.every(Number.isFinite)); assert.equal(new Set(s.ticks).size, s.ticks.length)
    }
  })
  test('自定义区间保留起始累计值和终点已知值，不从零重新计算', () => {
    const source = [{ ts: 1, value: 100 }, { ts: 10, value: 150 }, { ts: 20, value: -80 }]
    const copy = structuredClone(source)
    assert.deepEqual(reviewChartWindow(source, 5, 15), [{ ts: 5, value: 100 }, { ts: 10, value: 150 }, { ts: 15, value: 150 }])
    assert.deepEqual(reviewChartWindow(source, 10, 20), source.slice(1)); assert.deepEqual(source, copy)
  })
  test('没有平仓的区间显示已知余额，数据之前为空，极窄区间不重复点', () => {
    const source = [{ ts: 10, value: 42 }, { ts: 100, value: 123 }]
    assert.deepEqual(reviewChartWindow(source, 20, 30), [{ ts: 20, value: 42 }, { ts: 30, value: 42 }])
    assert.deepEqual(reviewChartWindow(source, 1, 9), [])
    assert.deepEqual(reviewChartWindow(source, 20, 20), [{ ts: 20, value: 42 }])
    assert.deepEqual(reviewChartWindow(source, 30, 20), []); assert.deepEqual(reviewChartWindow([], 1, 2), [])
  })
  test('日期包括结束当天，今天截断到当前时刻，无效日期不能归一化成另一天', () => {
    const now = ts(10, 5, 13), b = reviewDateBounds('2026-09-05', '2026-09-18', now)!
    assert.equal(b.since, ts(9, 5)); assert.equal(b.until, ts(9, 19) - 1)
    assert.equal(reviewDateBounds('2026-10-05', '2026-10-05', now)!.until, now)
    for (const [a, z] of [['2026-02-30', '2026-03-01'], ['2026-10-06', '2026-10-06'], ['2026-10-01', '2026-10-06'], ['2026-10-05', '2026-10-04'], ['', '2026-10-05']]) assert.equal(reviewDateBounds(a, z, now), null)
    assert.equal(localDateInput(now), '2026-10-05')
  })
  test('最近记录查找处理极端不均匀间隔和边界，不伪造中间盈亏', () => {
    const points = [{ ts: 1, value: 5 }, { ts: 2, value: 10 }, { ts: 100000, value: -50 }]
    assert.equal(nearestReviewPoint(points, 500), 1); assert.equal(nearestReviewPoint(points, 99999), 2)
    assert.equal(nearestReviewPoint(points, -1), 0); assert.equal(nearestReviewPoint(points, 1e7), 2)
    assert.equal(nearestReviewPoint([points[0]], 1e7), 0)
  })
  console.log(`\n${count} review chart test groups passed`)
}
