import { fetchKlines, Kline, loadAllSymbols } from './binance'
import { fetchStockKlines, STOCK_PREFIX } from './stocks'
import { CN_PREFIX, fetchCnKlines } from './cnstocks'
import { TimeframeKey } from './timeframes'
/** 盲测可选市场（混合模式=数组多选） */
export type BlindMarketSel = 'crypto' | 'stock' | 'cn'

/** 杠杆代币与法币/稳定币不进盲测池 */
const EXCLUDE_SUFFIX = /(UP|DOWN|BULL|BEAR)USDT$/
const STABLE_BASES = new Set([
  'USDT', 'USDC', 'TUSD', 'BUSD', 'FDUSD', 'DAI', 'USDP', 'USTC', 'USDD', 'USDE', 'PYUSD', 'AEUR', 'EURI', 'USD1', 'USDS', 'FRAX', 'GUSD', 'LUSD',
  'EUR', 'GBP', 'AUD', 'TRY', 'BRL', 'ARS', 'BIDR', 'IDRT', 'NGN', 'RUB', 'UAH', 'ZAR', 'PLN', 'RON', 'COP', 'JPY', 'MXN', 'CZK',
  'WBTC', 'WETH', 'WBETH', 'STETH', 'WSTETH', 'WEETH', 'RETH', 'METH', 'CBBTC', 'LBTC', 'SOLVBTC', 'CBETH', 'EZETH', 'RSETH', 'JITOSOL', 'BNSOL',
])

export interface BlindPick {
  symbol: string
  bars: Kline[]
}

const DAY = 86_400_000

/**
 * 各周期的最低K线数门槛：大周期一根跨的时间长，要求500根等于要求近10年历史，
 * 几乎没有币满足，所以门槛按周期缩放。
 */
const MIN_BARS: Record<TimeframeKey, number> = {
  '15m': 500,
  '1h': 500,
  '4h': 500,
  '8h': 450,
  '1d': 400,
  '3d': 250,
  '1w': 150,
}

/**
 * 随机抽一个品种 + 随机历史时段（60天 ~ 3.5年前），拉一段K线。
 * 从当前可用的 USDT 现货交易对中抽样，存在幸存者偏差；
 * 数据不足该周期门槛就换一次重抽。
 */
export async function pickBlindSegment(tf: TimeframeKey, maxTries = 12): Promise<BlindPick> {
  const all = await loadAllSymbols()
  const tradable = new Set(all.filter((s) => !EXCLUDE_SUFFIX.test(s)))
  const minBars = MIN_BARS[tf]

  for (let i = 0; i < maxTries; i++) {
    const backMs = 60 * DAY + Math.random() * (3.5 * 365 - 60) * DAY
    const endTime = Math.floor(Date.now() - backMs)
    // 币安 USDT 现货，剔除稳定币/法币/质押包装资产
    const pool = all.filter(s=>s.endsWith('USDT')).map(s=>s.slice(0,-4))
      .filter((sym) => !STABLE_BASES.has(sym))
      .map((sym) => `${sym}USDT`)
      .filter((pair) => tradable.has(pair))
    if (pool.length === 0) continue
    const symbol = pool[Math.floor(Math.random() * pool.length)]
    try {
      const bars = await fetchKlines(symbol, tf, { endTime })
      if (bars.length >= minBars) return { symbol, bars }
    } catch {
      // 抽到停牌/接口异常的直接换下一个
    }
  }
  throw new Error(
    `连抽${maxTries}次都没拿到足够历史数据（当前周期至少需要${minBars}根）。大周期本来就难抽，可换小一点的周期，或再点一次`,
  )
}

// ---- 美股盲测 ----

/** 美股盲测池：大盘股+主流ETF（约130个，长期存续的流动性标的） */
const STOCK_POOL = [
  'AAPL', 'MSFT', 'NVDA', 'GOOGL', 'AMZN', 'META', 'TSLA', 'AVGO', 'BRK-B', 'LLY',
  'JPM', 'V', 'UNH', 'XOM', 'MA', 'JNJ', 'PG', 'HD', 'COST', 'ORCL',
  'ABBV', 'MRK', 'CVX', 'CRM', 'AMD', 'KO', 'PEP', 'BAC', 'WMT', 'NFLX',
  'TMO', 'ADBE', 'CSCO', 'ACN', 'MCD', 'LIN', 'ABT', 'DHR', 'INTC', 'WFC',
  'TXN', 'PM', 'IBM', 'QCOM', 'GE', 'CAT', 'VZ', 'NOW', 'AMGN', 'INTU',
  'NEE', 'UBER', 'PFE', 'RTX', 'SPGI', 'HON', 'LOW', 'UNP', 'AMAT', 'GS',
  'BLK', 'COP', 'T', 'ELV', 'BKNG', 'PLD', 'MS', 'SYK', 'DE', 'ISRG',
  'MDT', 'LMT', 'ADI', 'TJX', 'GILD', 'MMC', 'VRTX', 'CVS', 'AXP', 'SCHW',
  'C', 'ZTS', 'CB', 'PGR', 'ETN', 'BSX', 'MU', 'CI', 'BA', 'SLB',
  'DIS', 'PANW', 'SNPS', 'KLAC', 'CDNS', 'ANET', 'MAR', 'ORLY', 'LRCX', 'NKE',
  'COIN', 'MSTR', 'PLTR', 'PYPL', 'SNOW', 'CRWD', 'ABNB', 'DASH', 'RBLX', 'SOFI',
  'HOOD', 'NIO', 'BABA', 'PDD', 'JD', 'TSM', 'ASML', 'ARM', 'SMCI', 'SHOP',
  'SPY', 'QQQ', 'IWM', 'DIA', 'XLK', 'XLF', 'XLE', 'SMH', 'ARKK', 'GLD',
  'SLV', 'TLT', 'USO',
]

/** 美股各周期的随机回看天数范围（受Yahoo数据保留期限制）；null=不支持 */
const STOCK_BACK_DAYS: Record<TimeframeKey, [number, number] | null> = {
  '15m': null, // 只有60天历史，没有盲测空间
  '1h': [60, 300],
  '4h': [60, 300],
  '8h': [60, 350],
  '1d': [60, 1278],
  '3d': [60, 1278],
  '1w': [60, 1278],
}

/** 美股各周期最低K线数（交易日制，比币少） */
const STOCK_MIN_BARS: Record<TimeframeKey, number> = {
  '15m': 400,
  '1h': 350,
  '4h': 200,
  '8h': 150,
  '1d': 300,
  '3d': 120,
  '1w': 100,
}

async function pickStockSegment(tf: TimeframeKey, maxTries = 12): Promise<BlindPick> {
  const range = STOCK_BACK_DAYS[tf]
  if (!range) throw new Error('美股15分钟级别历史太短（数据源只留60天），盲测请切到1小时及以上周期')
  const minBars = STOCK_MIN_BARS[tf]
  for (let i = 0; i < maxTries; i++) {
    const backMs = (range[0] + Math.random() * (range[1] - range[0])) * DAY
    const endTime = Math.floor(Date.now() - backMs)
    const symbol = STOCK_PREFIX + STOCK_POOL[Math.floor(Math.random() * STOCK_POOL.length)]
    try {
      const bars = await fetchStockKlines(symbol, tf, { endTime })
      if (bars.length >= minBars) return { symbol, bars }
    } catch {
      // 抽到退市/接口异常的换下一个
    }
  }
  throw new Error(`连抽${maxTries}次美股都没拿到足够历史数据，请再点一次或换周期`)
}

// ---- A股盲测 ----

/** A股盲测池：沪深核心资产 + 主流ETF + 指数（东财secid） */
const CN_POOL = [
  // 沪市大盘
  '1.600519', '1.601318', '1.600036', '1.601899', '1.600900', '1.601012', '1.600030',
  '1.601398', '1.601288', '1.601988', '1.600028', '1.601857', '1.600000', '1.600276',
  '1.603288', '1.600309', '1.601888', '1.601166', '1.600887', '1.601601', '1.601628',
  '1.600809', '1.601088', '1.600585', '1.601668', '1.600690', '1.600941', '1.600104',
  '1.601127', '1.603501', '1.601728', '1.600438', '1.601633', '1.600050', '1.601985',
  '1.600011', '1.600150', '1.600893', '1.601989', '1.600760', '1.600089', '1.601225',
  // 科创板
  '1.688981', '1.688111', '1.688041', '1.688012', '1.688008', '1.688036', '1.688271',
  // 深市主板+创业板
  '0.000858', '0.000333', '0.002594', '0.000001', '0.300059', '0.002475', '0.000725',
  '0.000651', '0.000568', '0.002415', '0.300124', '0.300760', '0.002714', '0.002371',
  '0.300750', '0.002460', '0.300274', '0.002812', '0.000002', '0.000063', '0.300308',
  '0.002230', '0.300015', '0.000100', '0.002049', '0.300454', '0.300661', '0.002050',
  // ETF与指数
  '1.510300', '1.510050', '1.588000', '1.512880', '1.518880', '0.159915', '0.159919',
  '1.000001', '1.000300', '0.399001', '0.399006',
]

/** A股各周期随机回看范围（分钟级只有近期历史） */
const CN_BACK_DAYS: Record<TimeframeKey, [number, number] | null> = {
  '15m': null,
  '1h': [60, 300],
  '4h': [60, 300],
  '8h': [60, 350],
  '1d': [60, 1278],
  '3d': [60, 1278],
  '1w': [60, 1278],
}

const CN_MIN_BARS: Record<TimeframeKey, number> = {
  '15m': 300,
  '1h': 250,
  '4h': 120,
  '8h': 80,
  '1d': 300,
  '3d': 120,
  '1w': 100,
}

async function pickCnSegment(tf: TimeframeKey, maxTries = 12): Promise<BlindPick> {
  const range = CN_BACK_DAYS[tf]
  if (!range) throw new Error('A股15分钟级别历史太短，盲测请切到1小时及以上周期')
  const minBars = CN_MIN_BARS[tf]
  for (let i = 0; i < maxTries; i++) {
    const backMs = (range[0] + Math.random() * (range[1] - range[0])) * DAY
    const endTime = Math.floor(Date.now() - backMs)
    const symbol = CN_PREFIX + CN_POOL[Math.floor(Math.random() * CN_POOL.length)]
    try {
      const bars = await fetchCnKlines(symbol, tf, { endTime })
      if (bars.length >= minBars) return { symbol, bars }
    } catch {
      // 抽到停牌/退市/接口异常的换下一个
    }
  }
  throw new Error(`连抽${maxTries}次A股都没拿到足够历史数据，请再点一次或换周期`)
}

/** 按所选市场抽盲测段：多选时随机顺序逐个市场尝试，失败换下一个 */
export async function pickBlindAny(
  tf: TimeframeKey,
  markets: BlindMarketSel[],
  maxTries = 12,
): Promise<BlindPick> {
  const pool: BlindMarketSel[] = markets.length > 0 ? markets : ['crypto']
  const order = [...pool].sort(() => Math.random() - 0.5)
  const per = Math.max(4, Math.floor(maxTries / order.length))
  let lastErr: unknown = null
  for (const m of order) {
    try {
      if (m === 'crypto') return await pickBlindSegment(tf, per)
      if (m === 'stock') return await pickStockSegment(tf, per)
      return await pickCnSegment(tf, per)
    } catch (e) {
      lastErr = e
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('抽取失败，请再点一次')
}
