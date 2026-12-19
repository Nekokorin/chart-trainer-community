/** 仓位管理（资金切割 + 阻力等级风控）
 *
 * 方法来源：liandu24 cwbox 仓位管理系统（ZTZZBTC & 彭博叁）。
 * 核心思想：把资金按风险切到不同账户、不同设备上（设备隔离），
 * 交易越大动钱越麻烦，用"物理阻力"对抗冲动交易。
 *
 * 金额单位统一为 万U（WU）。
 */

export interface CutItem {
  sym: string
  price: string
  size: string
  cond: string
  review: string
}

export interface PositionConfig {
  totalCapital: number // 总资金（万U）
  plannedTrade: number // 计划交易金额（万U）
  lifeRatio: number // 救命钱比例（黑天鹅备用，禁止动用）
  btcRatio: number // BTC 趋势仓比例
  altMaxRatio: number // 山寨币上限比例（= 中账户 + 小账户）
  midRatio: number // 中账户比例（高流动性大市值）
  smallRatio: number // 小账户比例（新币/小币合约/高风险）
  smallTradableRatio: number // 小账户内部可交易比例（默认 0.7）
  bigCapThreshold: number // 大资金门槛（万U），超过进入大资金模式
  bigCapAltMax: number // 大资金模式·山寨上限
  bigCapBtc: number // 大资金模式·BTC 参考
  cutAmount: number // 切割仓位金额（长期价值标的，独立管理）
  cutItems: CutItem[]
  simTrade?: number // 交易模拟金额（默认跟随 plannedTrade）
}

export const POSITION_DEFAULTS: PositionConfig = {
  totalCapital: 100,
  plannedTrade: 0.5,
  lifeRatio: 0.3,
  btcRatio: 0.5,
  altMaxRatio: 0.2,
  midRatio: 0.15,
  smallRatio: 0.05,
  smallTradableRatio: 0.7,
  bigCapThreshold: 1000,
  bigCapAltMax: 0.1,
  bigCapBtc: 0.65,
  cutAmount: 0,
  cutItems: [],
}

/** 6 级阻力元数据：等级越高，动钱越麻烦，强制冷静措施越重 */
export const LEVELS = [
  { name: '小账户可交易部分可覆盖', trouble: '无额外麻烦', wait: '至少确认逻辑', action: '金额在小账户可交易范围内，但仍需确认交易逻辑。' },
  { name: '需要小账户备用划转', trouble: '划转小账户备用', wait: '暂停 5 分钟', action: '先停止 5 分钟，重新确认是否值得动用备用资金。' },
  { name: '需要中账户/换手机', trouble: '换账户/换手机', wait: '暂停 15 分钟', action: '需要换账户/换手机，建议至少延迟 15 分钟再决定。' },
  { name: '需要大账户/回家电脑', trouble: '必须回家电脑操作', wait: '隔夜复盘', action: '需要回家电脑操作，建议等待完整复盘后再执行。' },
  { name: '动用救命钱/强制复核', trouble: '再次从理财资管划转', wait: '原则上禁止', action: '已触及救命钱，原则上禁止，除非有书面交易计划。' },
  { name: '超出总资金，禁止交易', trouble: '无法覆盖', wait: '禁止', action: '超出总资金，禁止交易。' },
] as const

export const LEVEL_COLORS = ['#26a69a', '#26a69a', '#a3e635', '#fbbf24', '#fb923c', '#ef5350']

/** 资金分层（瀑布消耗顺序）与设备隔离映射 */
export const LAYER_DEVICES = [
  { key: 'trade', name: '小账户 · 可交易', dev: '手机 2' },
  { key: 'backup', name: '小账户 · 备用', dev: '手机 2 / 理财' },
  { key: 'mid', name: '中账户', dev: '手机 1' },
  { key: 'btc', name: '大账户 · BTC趋势仓', dev: '家里电脑' },
  { key: 'life', name: '大账户 · 救命钱', dev: '家里电脑 / 理财' },
] as const

export interface ComputeResult {
  smallBackupRatio: number
  regular: number // 常规管理资金 = 总资金 - 切割仓
  life: number
  btc: number
  mid: number
  smallTotal: number
  trade: number
  backup: number
  /** 累计覆盖上限：c1=可交易 c2=+备用 c3=+中账户 c4=+BTC仓 c5=+救命钱 */
  c1: number
  c2: number
  c3: number
  c4: number
  c5: number
  level: number // 0-5 级阻力
  bigMode: boolean
  recBtc: number
  recAlt: number
  recLife: number
}

export function computePosition(p: PositionConfig): ComputeResult {
  const smallBackupRatio = 1 - p.smallTradableRatio
  const regular = Math.max(p.totalCapital - p.cutAmount, 0)
  const life = regular * p.lifeRatio
  const btc = regular * p.btcRatio
  const mid = regular * p.midRatio
  const smallTotal = regular * p.smallRatio
  const trade = smallTotal * p.smallTradableRatio
  const backup = smallTotal * smallBackupRatio

  const c1 = trade
  const c2 = c1 + backup
  const c3 = c2 + mid
  const c4 = c3 + btc
  const c5 = c4 + life
  const plan = p.plannedTrade
  let level: number
  if (plan <= c1) level = 0
  else if (plan <= c2) level = 1
  else if (plan <= c3) level = 2
  else if (plan <= c4) level = 3
  else if (plan <= c5) level = 4
  else level = 5

  const bigMode = p.totalCapital >= p.bigCapThreshold
  const recBtc = p.totalCapital * (bigMode ? p.bigCapBtc : p.btcRatio)
  const recAlt = p.totalCapital * (bigMode ? p.bigCapAltMax : p.altMaxRatio)
  const recLife = p.totalCapital * p.lifeRatio

  return {
    smallBackupRatio, regular, life, btc, mid, smallTotal, trade, backup,
    c1, c2, c3, c4, c5, level, bigMode, recBtc, recAlt, recLife,
  }
}

export interface WaterfallUsage {
  uTrade: number
  uBackup: number
  uMid: number
  uBtc: number
  uLife: number
  uncovered: number
}

/** 瀑布式消耗：按 可交易→备用→中账户→BTC仓→救命钱 顺序逐层扣减 */
export function waterfall(r: ComputeResult, amount: number): WaterfallUsage {
  let used = Math.min(amount, r.trade)
  let rem = amount - used
  const uBackup = Math.max(0, Math.min(rem, r.backup))
  rem -= uBackup
  const uMid = Math.max(0, Math.min(rem, r.mid))
  rem -= uMid
  const uBtc = Math.max(0, Math.min(rem, r.btc))
  rem -= uBtc
  const uLife = Math.max(0, Math.min(rem, r.life))
  rem -= uLife
  return { uTrade: used, uBackup, uMid, uBtc, uLife, uncovered: Math.max(0, rem) }
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

export interface RiskScore {
  score: number // 0-100，越高越危险
  health: number // 100 - score
  label: '低风险' | '中风险' | '高风险'
  color: string
}

/** 综合风险评分：阻力等级(45) + 交易规模(15) + 山寨超配(15) + 集中度 + 切割仓超标(10) */
export function riskScore(r: ComputeResult, p: PositionConfig): RiskScore {
  const fLevel = (r.level / 5) * 45
  const fSize = p.totalCapital > 0 ? clamp((p.plannedTrade / p.totalCapital) * 100 * 0.5, 0, 15) : 0
  const altExcess = r.bigMode ? Math.max(0, p.altMaxRatio - p.bigCapAltMax) : Math.max(0, p.altMaxRatio - 0.3)
  const fAlt = clamp(altExcess * 100, 0, 15)
  const maxLayer = Math.max(p.btcRatio, p.altMaxRatio, p.lifeRatio)
  const fConc = maxLayer > 0.7 ? (maxLayer - 0.7) * 100 * 0.3 : 0
  const fCut = p.totalCapital > 0 && p.cutAmount > 0 ? clamp((p.cutAmount / p.totalCapital - 0.2) * 100, 0, 10) : 0
  const s = clamp(fLevel + fSize + fAlt + fConc + fCut, 0, 100)
  if (s < 30) return { score: s, health: 100 - s, label: '低风险', color: '#26a69a' }
  if (s < 60) return { score: s, health: 100 - s, label: '中风险', color: '#fbbf24' }
  return { score: s, health: 100 - s, label: '高风险', color: '#ef5350' }
}

export type RecScale = '小' | '中' | '大'
export type RecPref = '保守' | '平衡' | '激进'

/** 智能推荐：规模 × 偏好 → 一组比例配置 */
export function recommendParams(scale: RecScale, pref: RecPref): Partial<PositionConfig> {
  const base = {
    保守: { life: 0.4, btc: 0.45, alt: 0.15, trade: 0.6, bigAlt: 0.06, bigBtc: 0.55 },
    平衡: { life: 0.3, btc: 0.5, alt: 0.2, trade: 0.7, bigAlt: 0.1, bigBtc: 0.65 },
    激进: { life: 0.2, btc: 0.55, alt: 0.25, trade: 0.8, bigAlt: 0.12, bigBtc: 0.7 },
  }[pref]
  let { life, btc, alt } = { life: base.life, btc: base.btc, alt: base.alt }
  if (scale === '大') {
    alt = Math.min(alt, base.bigAlt)
    btc = Math.min(btc, base.bigBtc)
  } else if (scale === '小') {
    // 小户：山寨的 20% 挪进救命钱，进一步收敛
    const cut = +(alt * 0.2).toFixed(4)
    alt = +(alt - cut).toFixed(4)
    life = +(life + cut).toFixed(4)
  }
  const mid = +(alt * 0.75).toFixed(4)
  const small = +(alt * 0.25).toFixed(4)
  return {
    lifeRatio: life,
    btcRatio: btc,
    altMaxRatio: +alt.toFixed(4),
    midRatio: mid,
    smallRatio: small,
    smallTradableRatio: base.trade,
    bigCapAltMax: base.bigAlt,
    bigCapBtc: base.bigBtc,
  }
}

/** 交易前检查清单：等级越高，清单越长 */
export function preTradeChecklist(level: number): string[] {
  const list = ['写下买入理由与卖出条件（任何交易前必做）', '确认这不是被 KOL / 社群情绪推动的 FOMO']
  if (level >= 1) list.push('暂停至少 5 分钟，重新确认是否值得动用备用资金')
  if (level >= 2) list.push('切换账户 / 换手机，自问：这笔仓是否过大？')
  if (level >= 3) list.push('回家电脑操作，至少隔夜复盘后再执行')
  if (level >= 4) list.push('已触及救命钱：除非有完整书面交易计划，否则禁止')
  if (level >= 5) list.push('计划金额超出总资金：禁止交易')
  return list
}

export interface Diagnostic {
  sev: 'ok' | 'info' | 'warn' | 'danger'
  t: string
  fix: string
}

const pct = (r: number) => (r * 100).toFixed(1) + '%'

export function diagnostics(r: ComputeResult, p: PositionConfig): Diagnostic[] {
  const d: Diagnostic[] = []
  if (Math.abs(p.lifeRatio + p.btcRatio + p.altMaxRatio - 1) >= 1e-4)
    d.push({ sev: 'danger', t: '三类仓位比例合计 ≠ 100%', fix: '调整 救命钱 / BTC / 山寨 使其相加 = 100%' })
  if (Math.abs(p.midRatio + p.smallRatio - p.altMaxRatio) >= 1e-4)
    d.push({ sev: 'danger', t: '中账户 + 小账户 ≠ 山寨上限', fix: '调整 中账户 / 小账户 使其相加 = 山寨上限' })
  if (r.bigMode && p.altMaxRatio > p.bigCapAltMax + 1e-4)
    d.push({ sev: 'warn', t: '大资金模式下山寨币超配', fix: `山寨上限建议 ≤ ${pct(p.bigCapAltMax)}（当前 ${pct(p.altMaxRatio)}）` })
  if (Math.max(p.btcRatio, p.altMaxRatio, p.lifeRatio) > 0.7)
    d.push({ sev: 'warn', t: '单一仓位过度集中', fix: '单一类别 > 70%，建议分散以降低波动风险' })
  if (r.bigMode && p.btcRatio < p.bigCapBtc - 1e-4)
    d.push({ sev: 'info', t: '大资金模式可适度提高 BTC 权重', fix: `可考虑 BTC 参考 ${pct(p.bigCapBtc)}` })
  if (p.cutAmount > 0 && p.cutAmount / p.totalCapital > 0.2)
    d.push({ sev: 'danger', t: '切割仓位过大（>20%）', fix: '切割仓易"买出感情"，建议压缩或设硬止损' })
  if (r.level >= 4)
    d.push({ sev: 'danger', t: '当前计划交易将触及救命钱', fix: '原则上禁止，除非有完整书面交易计划' })
  if (r.smallBackupRatio < 0.2 - 1e-4)
    d.push({ sev: 'warn', t: '小账户备用比例偏低', fix: `小账户备用建议 ≥ 20%（当前 ${pct(r.smallBackupRatio)}），防爆仓` })
  if (d.length === 0) d.push({ sev: 'ok', t: '未检测到明显配置隐患', fix: '当前配置健康，继续保持' })
  return d
}

// ---- 持久化（与 journal 相同的 localStorage 模式） ----

const LS_KEY = 'chart-trainer-position-mgmt-v1'

export function loadPositionConfig(): PositionConfig {
  try {
    const raw = localStorage.getItem(LS_KEY)
    if (raw) {
      const s = JSON.parse(raw)
      const merged = { ...POSITION_DEFAULTS, ...s }
      if (!Array.isArray(merged.cutItems)) merged.cutItems = []
      return merged
    }
  } catch {
    /* 忽略损坏数据，回落默认 */
  }
  return { ...POSITION_DEFAULTS }
}

export function savePositionConfig(p: PositionConfig) {
  localStorage.setItem(LS_KEY, JSON.stringify(p))
}
