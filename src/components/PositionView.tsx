import { useMemo, useState } from 'react'
import {
  CutItem,
  Diagnostic,
  LAYER_DEVICES,
  LEVELS,
  LEVEL_COLORS,
  POSITION_DEFAULTS,
  PositionConfig,
  RecPref,
  RecScale,
  computePosition,
  diagnostics,
  loadPositionConfig,
  preTradeChecklist,
  recommendParams,
  riskScore,
  savePositionConfig,
  waterfall,
} from '../lib/positionMgmt'

interface Props {
  onClose: () => void
}

const fmt = (n: number, d = 2) =>
  (isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
const fmtU = (wu: number) => fmt(wu * 10000, 0)
const pct = (r: number) => (r * 100).toFixed(1) + '%'

/** 万U 金额输入行 */
function NumField({ label, value, onChange, hint }: { label: string; value: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="pm-field" title={hint}>
      <span className="pm-field-label">{label}</span>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
      />
      <span className="pm-field-unit">万U</span>
    </label>
  )
}

/** 百分比输入行（内部存 0-1 比例） */
function PctField({ label, value, onChange, hint }: { label: string; value: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <label className="pm-field" title={hint}>
      <span className="pm-field-label">{label}</span>
      <input
        type="number"
        step="any"
        value={+(value * 100).toFixed(2)}
        onChange={(e) => onChange((parseFloat(e.target.value) || 0) / 100)}
      />
      <span className="pm-field-unit">%</span>
    </label>
  )
}

export default function PositionView({ onClose }: Props) {
  const [cfg, setCfg] = useState<PositionConfig>(() => loadPositionConfig())
  const [recScale, setRecScale] = useState<RecScale>('中')
  const [recPref, setRecPref] = useState<RecPref>('平衡')
  const [checked, setChecked] = useState<Set<number>>(new Set())
  const [resetArmed, setResetArmed] = useState(false)

  const r = useMemo(() => computePosition(cfg), [cfg])
  const diags = useMemo(() => diagnostics(r, cfg), [r, cfg])
  const rs = useMemo(() => riskScore(r, cfg), [r, cfg])
  const checklist = useMemo(() => preTradeChecklist(r.level), [r.level])

  const sim = cfg.simTrade ?? cfg.plannedTrade
  const wf = useMemo(() => waterfall(r, sim), [r, sim])
  const wfUsedTotal = wf.uTrade + wf.uBackup + wf.uMid + wf.uBtc + wf.uLife

  const update = (patch: Partial<PositionConfig>) => {
    setCfg((c) => {
      const next = { ...c, ...patch }
      savePositionConfig(next)
      return next
    })
  }

  const rec = useMemo(() => recommendParams(recScale, recPref), [recScale, recPref])

  const layerAmounts: Record<string, number> = {
    trade: r.trade,
    backup: r.backup,
    mid: r.mid,
    btc: r.btc,
    life: r.life,
  }
  const layerUsed: Record<string, number> = {
    trade: wf.uTrade,
    backup: wf.uBackup,
    mid: wf.uMid,
    btc: wf.uBtc,
    life: wf.uLife,
  }
  const layerColors: Record<string, string> = {
    trade: '#34d399',
    backup: '#f472b6',
    mid: '#a78bfa',
    btc: '#e8b339',
    life: '#4a9eff',
  }

  // 阻力等级表的金额区间文本
  const ranges = [
    `0 ~ ${fmt(r.c1)}`,
    `${fmt(r.c1)} ~ ${fmt(r.c2)}`,
    `${fmt(r.c2)} ~ ${fmt(r.c3)}`,
    `${fmt(r.c3)} ~ ${fmt(r.c4)}`,
    `${fmt(r.c4)} ~ ${fmt(r.c5)}`,
    `> ${fmt(r.c5)}`,
  ]

  // 校验项
  const checks = [
    {
      ok: Math.abs(cfg.lifeRatio + cfg.btcRatio + cfg.altMaxRatio - 1) < 1e-4,
      t: '三类仓位合计 = 100%',
      d: `救命钱+BTC+山寨 = ${((cfg.lifeRatio + cfg.btcRatio + cfg.altMaxRatio) * 100).toFixed(1)}%`,
    },
    {
      ok: Math.abs(cfg.midRatio + cfg.smallRatio - cfg.altMaxRatio) < 1e-4,
      t: '中账户 + 小账户 = 山寨上限',
      d: `${(cfg.midRatio * 100).toFixed(1)}% + ${(cfg.smallRatio * 100).toFixed(1)}% = ${((cfg.midRatio + cfg.smallRatio) * 100).toFixed(1)}%`,
    },
    { ok: r.regular >= 0, t: '常规管理资金非负', d: `总资金 − 切割仓 = ${fmt(r.regular)} 万U` },
  ]

  // 切割仓记录表操作
  const cutSum = cfg.cutItems.reduce((a, it) => a + (parseFloat(it.size) || 0), 0)
  const setCutItem = (idx: number, key: keyof CutItem, v: string) => {
    update({ cutItems: cfg.cutItems.map((it, i) => (i === idx ? { ...it, [key]: v } : it)) })
  }

  const toggleCheck = (i: number) => {
    setChecked((s) => {
      const n = new Set(s)
      if (n.has(i)) n.delete(i)
      else n.add(i)
      return n
    })
  }

  const handleReset = () => {
    if (!resetArmed) {
      setResetArmed(true)
      setTimeout(() => setResetArmed(false), 2600)
      return
    }
    setResetArmed(false)
    const next = { ...POSITION_DEFAULTS, cutItems: [] }
    setCfg(next)
    savePositionConfig(next)
  }

  const sevIcon: Record<Diagnostic['sev'], string> = { ok: '✓', info: 'ⓘ', warn: '⚠', danger: '✕' }
  const lvColor = LEVEL_COLORS[r.level]

  return (
    <div className="stats-view pm-view">
      <div className="sv-head">
        <div className="sv-title">仓位管理 · 资金切割与阻力风控</div>
        <div className="pm-mode-badge" style={r.bigMode ? { borderColor: '#e8b339', color: '#e8b339' } : undefined}>
          {r.bigMode ? '大资金模式' : '标准模式'}
        </div>
        <div className="sv-actions">
          <button onClick={handleReset} className={resetArmed ? 'sv-danger' : ''}>
            {resetArmed ? '确认重置？' : '重置默认'}
          </button>
          <button onClick={onClose}>关闭</button>
        </div>
      </div>

      <div className="pm-body">
        {/* ---- 顶部：核心数字 + 当前阻力等级 ---- */}
        <div className="pm-stat-row">
          <div className="pm-stat">
            <span className="k">总资金</span>
            <span className="v">{fmt(cfg.totalCapital, 0)} 万U</span>
          </div>
          <div className="pm-stat">
            <span className="k">切割仓（长期）</span>
            <span className="v">{fmt(cfg.cutAmount)} 万U</span>
          </div>
          <div className="pm-stat">
            <span className="k">常规管理资金</span>
            <span className="v">{fmt(r.regular)} 万U</span>
          </div>
          <div className="pm-stat">
            <span className="k">计划交易</span>
            <span className="v">{fmt(cfg.plannedTrade)} 万U</span>
          </div>
          <div className="pm-stat pm-stat-level" style={{ borderColor: lvColor }}>
            <span className="k">阻力等级</span>
            <span className="v" style={{ color: lvColor }}>
              {r.level} 级
            </span>
            <span className="pm-level-name">{LEVELS[r.level].name}</span>
          </div>
        </div>

        <div className="pm-action-box" style={{ borderLeftColor: lvColor }}>
          {LEVELS[r.level].action}
        </div>

        <div className="pm-grid">
          {/* ---- 左列：参数配置 + 校验 + 智能推荐 ---- */}
          <div className="pm-col">
            <section className="pm-card">
              <h3>参数配置</h3>
              <NumField label="总资金" value={cfg.totalCapital} onChange={(v) => update({ totalCapital: v })} />
              <NumField label="计划交易金额" value={cfg.plannedTrade} onChange={(v) => update({ plannedTrade: v })} />
              <NumField
                label="切割仓位"
                value={cfg.cutAmount}
                onChange={(v) => update({ cutAmount: v })}
                hint="长期价值标的，独立管理，不参与短线交易"
              />
              <div className="pm-sep" />
              <PctField label="救命钱" value={cfg.lifeRatio} onChange={(v) => update({ lifeRatio: v })} hint="黑天鹅备用金，禁止动用" />
              <PctField label="BTC 趋势仓" value={cfg.btcRatio} onChange={(v) => update({ btcRatio: v })} />
              <PctField label="山寨币上限" value={cfg.altMaxRatio} onChange={(v) => update({ altMaxRatio: v })} hint="= 中账户 + 小账户" />
              <PctField label="中账户" value={cfg.midRatio} onChange={(v) => update({ midRatio: v })} hint="高流动性大市值资产" />
              <PctField label="小账户" value={cfg.smallRatio} onChange={(v) => update({ smallRatio: v })} hint="新币/小币合约/高风险仓" />
              <PctField
                label="小账户可交易"
                value={cfg.smallTradableRatio}
                onChange={(v) => update({ smallTradableRatio: v })}
                hint={`小账户内部比例，备用自动 = ${pct(r.smallBackupRatio)}`}
              />
              <div className="pm-sep" />
              <NumField label="大资金门槛" value={cfg.bigCapThreshold} onChange={(v) => update({ bigCapThreshold: v })} hint="总资金超过此额进入大资金模式" />
              <PctField label="大资金·山寨上限" value={cfg.bigCapAltMax} onChange={(v) => update({ bigCapAltMax: v })} />
              <PctField label="大资金·BTC参考" value={cfg.bigCapBtc} onChange={(v) => update({ bigCapBtc: v })} />

              <div className="pm-checks">
                {checks.map((c, i) => (
                  <div key={i} className={c.ok ? 'pm-check ok' : 'pm-check bad'}>
                    <span className="ic">{c.ok ? '✓' : '!'}</span>
                    <span>
                      <b>{c.t}</b>
                      <em>{c.d}</em>
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="pm-card">
              <h3>智能推荐</h3>
              <div className="pm-chip-row">
                <span className="pm-chip-label">规模</span>
                {(['小', '中', '大'] as RecScale[]).map((s) => (
                  <button key={s} className={recScale === s ? 'chip active' : 'chip'} onClick={() => setRecScale(s)}>
                    {s}户
                  </button>
                ))}
              </div>
              <div className="pm-chip-row">
                <span className="pm-chip-label">偏好</span>
                {(['保守', '平衡', '激进'] as RecPref[]).map((s) => (
                  <button key={s} className={recPref === s ? 'chip active' : 'chip'} onClick={() => setRecPref(s)}>
                    {s}
                  </button>
                ))}
              </div>
              <div className="pm-rec-preview">
                救命钱 <b>{pct(rec.lifeRatio!)}</b> · BTC <b>{pct(rec.btcRatio!)}</b> · 山寨 <b>{pct(rec.altMaxRatio!)}</b>
                （中 {pct(rec.midRatio!)} / 小 {pct(rec.smallRatio!)}）
                <br />
                小账户可交易 <b>{pct(rec.smallTradableRatio!)}</b> · 大资金山寨 ≤ <b>{pct(rec.bigCapAltMax!)}</b> · BTC参考{' '}
                <b>{pct(rec.bigCapBtc!)}</b>
              </div>
              <button className="pm-apply-btn" onClick={() => update(rec)}>
                套用推荐配置（{recScale}户 · {recPref}）
              </button>
            </section>

            <section className="pm-card">
              <h3>
                风险评分
                <span className="pm-risk-tag" style={{ color: rs.color, borderColor: rs.color }}>
                  {rs.label}
                </span>
              </h3>
              <div className="pm-risk-nums">
                <div>
                  <span className="big" style={{ color: rs.color }}>
                    {Math.round(rs.score)}
                  </span>
                  <span className="sub">风险分</span>
                </div>
                <div>
                  <span className="big">{Math.round(rs.health)}</span>
                  <span className="sub">配置健康度</span>
                </div>
              </div>
              <div className="pm-risk-bar">
                <i style={{ width: `${rs.score}%`, background: rs.color }} />
              </div>
              <div className="pm-diags">
                {diags.map((d, i) => (
                  <div key={i} className={`pm-diag ${d.sev}`}>
                    <span className="ic">{sevIcon[d.sev]}</span>
                    <span>
                      <b>{d.t}</b>
                      <em>→ {d.fix}</em>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* ---- 右列：等级表 + 分层卡片 + 清单 + 模拟 + 切割仓 ---- */}
          <div className="pm-col pm-col-wide">
            <section className="pm-card">
              <h3>阻力等级表 <span className="pm-h3-sub">计划交易金额落在哪层，就是几级阻力</span></h3>
              <table className="pm-table">
                <thead>
                  <tr>
                    <th>等级</th>
                    <th>金额区间（万U）</th>
                    <th>麻烦程度</th>
                    <th>强制冷静</th>
                  </tr>
                </thead>
                <tbody>
                  {LEVELS.map((lv, i) => (
                    <tr key={i} className={i === r.level ? 'active' : ''} style={i === r.level ? { color: LEVEL_COLORS[i] } : undefined}>
                      <td>{i} 级</td>
                      <td className="pm-mono">{ranges[i]}</td>
                      <td>{lv.trouble}</td>
                      <td>{lv.wait}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="pm-card">
              <h3>资金分层 · 设备隔离 <span className="pm-h3-sub">动用大钱必须换设备，用物理成本换冷静</span></h3>
              <div className="pm-layers">
                {LAYER_DEVICES.map((L) => {
                  const amt = layerAmounts[L.key]
                  const ofReg = r.regular > 0 ? amt / r.regular : 0
                  const c = layerColors[L.key]
                  return (
                    <div className="pm-layer" key={L.key}>
                      <div className="pm-layer-head">
                        <span className="nm" style={{ color: c }}>
                          {L.name}
                        </span>
                        <span className="dev">{L.dev}</span>
                      </div>
                      <div className="pm-layer-amt">
                        {fmt(amt)} <small>万U</small>
                        <span className="u">≈ {fmtU(amt)} U</span>
                      </div>
                      <div className="pm-layer-bar">
                        <i style={{ width: `${(ofReg * 100).toFixed(1)}%`, background: c }} />
                      </div>
                      <div className="pm-layer-pct">占常规资金 {pct(ofReg)}</div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="pm-card">
              <h3>交易前检查清单（{r.level} 级）</h3>
              <div className="pm-checklist">
                {checklist.map((t, i) => (
                  <div key={i} className={checked.has(i) ? 'pm-chk done' : 'pm-chk'} onClick={() => toggleCheck(i)}>
                    <span className="box">{checked.has(i) ? '✓' : ''}</span>
                    <span>{t}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="pm-card">
              <h3>
                交易模拟 <span className="pm-h3-sub">瀑布式消耗：可交易 → 备用 → 中账户 → BTC仓 → 救命钱</span>
              </h3>
              <div className="pm-sim-input">
                <NumField label="实际成交金额" value={sim} onChange={(v) => update({ simTrade: v })} />
                <button className="pm-sync-btn" onClick={() => update({ simTrade: cfg.plannedTrade })}>
                  同步计划金额
                </button>
              </div>
              <div className="pm-sim-summary">
                <span>
                  已消耗 <b style={{ color: '#ef5350' }}>{fmt(wfUsedTotal)}</b> 万U
                </span>
                <span>
                  剩余可动用 <b style={{ color: '#26a69a' }}>{fmt(Math.max(0, r.regular - wfUsedTotal))}</b> 万U
                </span>
                {wf.uncovered > 1e-9 && (
                  <span style={{ color: '#ef5350' }}>⚠ 超出总资金 {fmt(wf.uncovered)} 万U</span>
                )}
              </div>
              <div className="pm-sim-rows">
                {LAYER_DEVICES.map((L) => {
                  const orig = layerAmounts[L.key]
                  const used = layerUsed[L.key]
                  const left = Math.max(0, orig - used)
                  const c = layerColors[L.key]
                  return (
                    <div className="pm-sim-row" key={L.key} style={used > 1e-9 ? { borderColor: c } : undefined}>
                      <div className="head">
                        <span className="nm">{L.name}</span>
                        <span className="dev">{L.dev}</span>
                      </div>
                      <div className="nums">
                        原 <b>{fmt(orig)}</b> · 消耗 <b style={{ color: used > 1e-9 ? '#ef5350' : undefined }}>{fmt(used)}</b> · 剩余{' '}
                        <b style={{ color: '#26a69a' }}>{fmt(left)}</b> 万U
                      </div>
                      <div className="bar">
                        <i className="used" style={{ width: orig > 1e-9 ? `${((used / orig) * 100).toFixed(1)}%` : '0%' }} />
                        <i style={{ width: orig > 1e-9 ? `${((left / orig) * 100).toFixed(1)}%` : '0%', background: c }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>

            <section className="pm-card">
              <h3>
                切割仓位记录 <span className="pm-h3-sub">长期价值标的：写清买入逻辑、卖出条件与复盘时间</span>
              </h3>
              <table className="pm-table pm-cut-table">
                <thead>
                  <tr>
                    <th>标的</th>
                    <th>买入价</th>
                    <th>仓位(万U)</th>
                    <th>卖出条件</th>
                    <th>复盘日期</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {cfg.cutItems.length === 0 && (
                    <tr>
                      <td colSpan={6} className="pm-cut-empty">
                        暂无记录，点"新增"开始填写长期价值标的
                      </td>
                    </tr>
                  )}
                  {cfg.cutItems.map((it, idx) => (
                    <tr key={idx}>
                      <td>
                        <input value={it.sym} placeholder="如 BTC" onChange={(e) => setCutItem(idx, 'sym', e.target.value)} />
                      </td>
                      <td>
                        <input value={it.price} placeholder="买入价" onChange={(e) => setCutItem(idx, 'price', e.target.value)} />
                      </td>
                      <td>
                        <input value={it.size} placeholder="万U" type="number" step="any" onChange={(e) => setCutItem(idx, 'size', e.target.value)} />
                      </td>
                      <td>
                        <input value={it.cond} placeholder="卖出条件" onChange={(e) => setCutItem(idx, 'cond', e.target.value)} />
                      </td>
                      <td>
                        <input value={it.review} placeholder="YYYY-MM-DD" onChange={(e) => setCutItem(idx, 'review', e.target.value)} />
                      </td>
                      <td>
                        <button
                          className="pm-del-btn"
                          onClick={() => update({ cutItems: cfg.cutItems.filter((_, i) => i !== idx) })}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="pm-cut-foot">
                <span>
                  已记录 <b>{cfg.cutItems.length}</b> 个标的 · 合计 <b>{fmt(cutSum)}</b> 万U
                  {cfg.cutAmount > 0 && (
                    <>
                      {' '}
                      / 切割仓 <b>{fmt(cfg.cutAmount)}</b> 万U{' '}
                      {Math.abs(cutSum - cfg.cutAmount) < 1e-9 ? (
                        <em className="ok">✓ 一致</em>
                      ) : cutSum > cfg.cutAmount ? (
                        <em className="warn">⚠ 超出切割仓</em>
                      ) : (
                        <em className="warn">⚠ 未用满，差 {fmt(cfg.cutAmount - cutSum)}</em>
                      )}
                    </>
                  )}
                </span>
                <span className="pm-cut-btns">
                  <button onClick={() => update({ cutItems: [...cfg.cutItems, { sym: '', price: '', size: '', cond: '', review: '' }] })}>
                    新增
                  </button>
                  <button onClick={() => update({ cutAmount: +cutSum.toFixed(4) })} disabled={cfg.cutItems.length === 0}>
                    同步合计到切割仓
                  </button>
                </span>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
