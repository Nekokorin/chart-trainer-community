// The calculation rules come from the user's local kline-review/public/data.mjs.
// V2 uses complete ledgers and keeps the legacy identity for cross-version deduplication.
export const GOAL = 20;
const DAY = 86_400_000;
const BJ = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });
export const dayOf = (ts = Date.now()) => BJ.format(new Date(ts));
const moveDay = (day, days) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10);
const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
  Number.isFinite(Date.parse(value)) && moveDay(value, 0) === value;

const clean = (value, max = 100) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const number = value => (typeof value === 'number' || (typeof value === 'string' && value.trim())) &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const timestamp = (value, market = false) => {
  const text = clean(value);
  let ts = number(value);
  if (ts === null && text) {
    const bjDate = market && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?$/.test(text);
    ts = Date.parse(bjDate ? text.replace(' ', 'T') + '+08:00' : text);
  }
  return Number.isFinite(ts) && ts >= 0 && ts < 8.64e15 ? ts : null;
};

export function parseTable(content) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"') {
      if (quoted && content[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (quoted) cell += ch;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && content[i + 1] === '\n') i++;
      rows.push([...row, cell]); row = []; cell = '';
    } else cell += ch;
  }
  if (quoted) throw new Error('CSV 有未闭合的引号。');
  if (cell || row.length) rows.push([...row, cell]);
  const columns = (rows.shift() || []).map(key => key.trim());
  if(new Set(columns).size!==columns.length)throw Error('CSV 表头重复。')
  return rows.filter(items => items.some(Boolean)).map(items => {
    if (items.length !== columns.length) throw new Error('CSV 有一行的列数和表头不一致。');
    return Object.fromEntries(columns.map((key, i) => [key, items[i]]));
  });
}

export function parseCsv(content) {
  const rows=parseTable(content)
  const required=['ts','symbol','interval','t0','t1','pnl','fills']
  if(!rows.length||required.some(key=>!(key in rows[0])))throw new Error('CSV 表头与 KKING2020 战绩导出不匹配。')
  return rows
}
function normalizeRound(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`第 ${index + 1} 局的格式无效。`);
  const ts = timestamp(raw.ts), t0 = timestamp(raw.t0, true), t1 = timestamp(raw.t1, true);
  const symbol = clean(raw.symbol, 64), interval = clean(raw.interval, 24);
  const pnl = number(raw.pnl), fills = number(raw.fills);
  if (!symbol || !interval || t1<t0 || [ts, t0, t1, pnl, fills].includes(null) || !Number.isInteger(fills) || fills < 0) {
    throw new Error(`第 ${index + 1} 局的完成时间、行情区间、净盈亏或成交笔数无效。`);
  }
  // CSV truncates both market timestamps to minutes. Use that precision in both formats.
  const id = JSON.stringify([ts, symbol, interval, Math.floor(t0 / 60000), Math.floor(t1 / 60000)]);
  const list = Array.isArray(raw.list) ? raw.list.filter(fill => fill && typeof fill === 'object').map(fill => ({
    i: number(fill.i), side: number(fill.side), tag: clean(fill.tag), type: clean(fill.type),
    price: number(fill.price), n: number(fill.n), fee: number(fill.fee), pnl: number(fill.pnl)
  })) : null;
  return { id, ts, symbol, interval, t0, t1, market: clean(raw.market), pnl, fills, list,
    fees: number(raw.fees), startW: number(raw.startW), endW: number(raw.endW),
    maxDD: number(raw.maxDD), bars: number(raw.bars), liqs: number(raw.liqs),
    reason: clean(raw.reason), peeked: raw.peeked === true || raw.peeked === 'true' || raw.peeked === 1 || raw.peeked === '1' };
}

export function parseExport(content) {
  const trimmed = content.replace(/^\uFEFF/, '').trim();
  if (!trimmed) throw new Error('文件是空的。');
  let raw;
  if (trimmed.startsWith('{')) {
    let value;
    try { value = JSON.parse(trimmed); } catch { throw new Error('文件不是有效的 JSON。'); }
    if (!Array.isArray(value.rounds)) throw new Error('JSON 缺少 KKING2020 导出的 rounds 数组。');
    raw = value.rounds;
  } else raw = parseCsv(trimmed);
  return raw.map(normalizeRound);
}

export function mergeRounds(existing, incoming) {
  const rows = new Map(existing.map(row => [row.id, row]));
  let added = 0, updated = 0, duplicates = 0;
  for (const row of incoming) {
    const old = rows.get(row.id);
    if (!old) { rows.set(row.id, row); added++; continue; }
    const merged = { ...old };
    for (const [key, value] of Object.entries(row)) {
      if ((old[key] == null || old[key] === '') && value != null && value !== '') merged[key] = value;
    }
    if (row.list && (!old.list || row.list.length > old.list.length)) merged.list = row.list;
    if (row.list && !old.list) { merged.t0 = row.t0; merged.t1 = row.t1; }
    if (JSON.stringify(merged) === JSON.stringify(old)) duplicates++;
    else { rows.set(row.id, merged); updated++; }
  }
  return { rows: [...rows.values()].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id)), added, updated, duplicates };
}

export function normalizeNote(raw) {
  const structures = ['上升趋势', '下降趋势', '震荡', '无序'];
  const disciplines = ['遵守', '部分偏离', '未遵守'];
  const risk = number(raw?.risk);
  return { structure: structures.includes(raw?.structure) ? raw.structure : '',
    trigger: clean(raw?.trigger, 260), discipline: disciplines.includes(raw?.discipline) ? raw.discipline : '',
    risk: risk > 0 ? risk : null, planConfirmed: raw?.planConfirmed === true && risk > 0,
    invalidation: clean(raw?.invalidation, 260), addRule: clean(raw?.addRule, 260),
    unplannedAdd: ['yes', 'no'].includes(raw?.unplannedAdd) ? raw.unplannedAdd : '',
    exitRule: clean(raw?.exitRule, 260), notes: clean(raw?.notes, 500) };
}

export function normalizeQuery(raw = {}, today = dayOf()) {
  const period = ['day', '7', '30', 'all'].includes(raw.period) ? raw.period : 'day';
  return { period, end: period === 'all' ? '' : validDay(raw.end) ? raw.end : today,
    interval: clean(raw.interval, 24), blind: raw.blind === true };
}

export function selectRounds(rows, query) {
  const start = query.period === 'all' ? '' : moveDay(query.end, 1 - (Number(query.period) || 1));
  return rows.filter(row => {
    const day = dayOf(row.ts);
    return (!start || (day >= start && day <= query.end)) && (!query.interval || row.interval === query.interval) &&
      (!query.blind || !row.peeked);
  });
}

export function cumulativeFillPnlPoints(rows) {
  const ordered = rows.map((row, index) => ({ row, roundNumber: index + 1 }))
    .sort((a, b) => a.row.ts - b.row.ts || a.roundNumber - b.roundNumber);
  const points = [];
  let cumulative = 0, lastDay = '', fillNumber = 0;
  for (const { row, roundNumber } of ordered) {
    if (!Number.isFinite(row.pnl) || (row.fills === 0 && row.pnl === 0)) continue;
    const day = dayOf(row.ts);
    if (day !== lastDay) fillNumber = 0;
    lastDay = day;
    const context = { day, roundNumber, symbol: row.symbol };
    const count = Number.isSafeInteger(row.fills) && row.fills > 0 ? row.fills : 0;
    const settled = cumulative + row.pnl;
    const ledger = row.list;
    if (!count || !Array.isArray(ledger) || ledger.length !== count ||
        !ledger.every(fill => Number.isFinite(fill?.pnl) && Number.isFinite(fill?.fee))) {
      fillNumber += count;
      points.push({ ...context, kind: 'round', fillNumber: null, delta: row.pnl, cumulative: settled });
    } else {
      const changes = ledger.map(fill => fill.pnl - fill.fee);
      const remainder = row.pnl - changes.reduce((sum, delta) => sum + delta, 0);
      // The source rounds gross fill PnL and settled round PnL to cents, and fill fees to 4 decimals.
      const isRounding = Math.abs(remainder) <= 0.005 + 0.00505 * count + 1e-9;
      let localPnl = 0;
      for (let i = 0; i < count; i++) {
        localPnl += changes[i];
        const lastFill = i === count - 1 && isRounding;
        points.push({ ...context, kind: 'fill', fillNumber: ++fillNumber, tag: ledger[i].tag,
          delta: changes[i], cumulative: lastFill ? settled : cumulative + localPnl,
          ...(lastFill && Math.abs(remainder) > 1e-9 ? { rounding: remainder } : {}) });
      }
      if (!isRounding) {
        points.push({ ...context, kind: 'adjustment', fillNumber: null, delta: remainder, cumulative: settled });
      }
    }
    cumulative = settled;
  }
  return points;
}

// The trainer exports notional to cents and price to eight significant digits.
// Carry the rounding range through partial closes and weighted-average entries.
function fillBounds(fill) {
  if (!(fill.n > 0 && fill.price > 0)) return null;
  const error = 0.5 * 10 ** (Math.floor(Math.log10(fill.price)) - 7);
  const low = fill.price - error, high = fill.price + error;
  return { low, high, minQty: Math.max(0, fill.n - 0.005) / high, maxQty: (fill.n + 0.005) / low };
}

function meanAfterAdd(position, fill) {
  const wMin = fill.minQty / (position.maxQty + fill.minQty);
  const wMax = fill.maxQty / (position.minQty + fill.maxQty);
  const blend = (old, price, weight) => old + (price - old) * weight;
  return {
    low: blend(position.low, fill.low, fill.low < position.low ? wMax : wMin),
    high: blend(position.high, fill.high, fill.high > position.high ? wMax : wMin),
    minQty: position.minQty + fill.minQty, maxQty: position.maxQty + fill.maxQty
  };
}

// An adverse add increases an existing position below its average cost for a long
// or above it for a short. A partial exit leaves the remaining average unchanged.
export function adverseAddCount(row) {
  if (!(row.fills > 0) || !Array.isArray(row.list) || row.list.length !== row.fills) return null;
  let position = null, direction = 0, count = 0, lastBar = -1;
  for (const fill of row.list) {
    const order = fillBounds(fill);
    const tag = /^(?:(止损|止盈|结束|强平)·)?(开|加|平|反手开)(多|空)$/.exec(fill.tag);
    if (!order || !tag || !Number.isInteger(fill.i) || fill.i < 0 || fill.i < lastBar) return null;
    lastBar = fill.i;
    const side = tag[3] === '多' ? 1 : -1;
    const action = tag[2];
    if (tag[1] && action !== '平') return null;
    if (fill.side !== (action === '平' ? -side : side)) return null;
    if (action === '开') {
      if (position && position.minQty > 0) return null;
      position = order;
      direction = side;
      continue;
    }
    if (!position || (action === '反手开' ? side === direction : side !== direction)) return null;
    if (action === '加') {
      const below = order.high < position.low, above = order.low > position.high;
      if (!above && !below) return null;
      if (direction > 0 ? below : above) count++;
      position = meanAfterAdd(position, order);
    } else if (action === '反手开') {
      // The reversal's notional includes the old position closed by this order.
      const minQty = Math.max(0, order.minQty - position.maxQty), maxQty = order.maxQty - position.minQty;
      if (maxQty <= 0) return null;
      position = { ...order, minQty, maxQty };
      direction = side;
    } else {
      const maxQty = position.maxQty - order.minQty;
      if (maxQty < 0) return null;
      position = { ...position, minQty: Math.max(0, position.minQty - order.maxQty), maxQty };
    }
  }
  // Completed rounds settle all positions, including forced exits.
  return position && position.minQty > 0 ? null : count;
}

function pnlPer10k(pnl, turnover) {
  const amount = Number.isFinite(turnover) && turnover > 0 && Number.isFinite(pnl) ? pnl / turnover * 10_000 : null;
  return Number.isFinite(amount) ? amount : null;
}

export function roundTradingMetrics(row) {
  if (!(row.fills > 0) || !Array.isArray(row.list) || !row.list.length) {
    return { openingLeverage: null, turnover: null, pnlPer10kTurnover: null };
  }
  const [first] = row.list;
  const isOpening = first && ((first.tag === '开多' && first.side === 1) || (first.tag === '开空' && first.side === -1));
  const leverage = isOpening && Number.isFinite(first.n) && first.n > 0 && Number.isFinite(row.startW) && row.startW > 0
    ? first.n / row.startW : null;
  const volume = row.list.length === row.fills && row.list.every(fill => Number.isFinite(fill?.n) && fill.n > 0)
    ? row.list.reduce((total, fill) => total + fill.n, 0) : null;
  const turnover = Number.isFinite(volume) ? volume : null;
  return {
    openingLeverage: Number.isFinite(leverage) ? leverage : null,
    turnover,
    pnlPer10kTurnover: pnlPer10k(row.pnl, turnover)
  };
}

export function summarizeTradingMetrics(rows) {
  let leverageSum = 0, openingLeverageCoverage = 0;
  let turnoverSum = 0, pnlSum = 0, turnoverCoverage = 0;
  let winningTurnover = 0, winningPnl = 0, winningTurnoverCoverage = 0;
  let losingTurnover = 0, losingPnl = 0, losingTurnoverCoverage = 0;
  for (const row of rows) {
    const { openingLeverage, turnover } = roundTradingMetrics(row);
    if (openingLeverage !== null) {
      leverageSum += openingLeverage;
      openingLeverageCoverage++;
    }
    if (turnover !== null && Number.isFinite(row.pnl)) {
      turnoverSum += turnover;
      pnlSum += row.pnl;
      turnoverCoverage++;
      if (row.pnl > 0) {
        winningTurnover += turnover;
        winningPnl += row.pnl;
        winningTurnoverCoverage++;
      } else if (row.pnl < 0) {
        losingTurnover += turnover;
        losingPnl += row.pnl;
        losingTurnoverCoverage++;
      }
    }
  }
  return {
    avgOpeningLeverage: openingLeverageCoverage ? leverageSum / openingLeverageCoverage : null,
    openingLeverageCoverage,
    turnover: turnoverCoverage ? turnoverSum : null,
    turnoverPnl: turnoverCoverage ? pnlSum : null,
    pnlPer10kTurnover: pnlPer10k(pnlSum, turnoverSum),
    turnoverCoverage,
    winningTurnover: winningTurnoverCoverage ? winningTurnover : null,
    winningTurnoverPnl: winningTurnoverCoverage ? winningPnl : null,
    winningPnlPer10kTurnover: pnlPer10k(winningPnl, winningTurnover),
    winningTurnoverCoverage,
    losingTurnover: losingTurnoverCoverage ? losingTurnover : null,
    losingTurnoverPnl: losingTurnoverCoverage ? losingPnl : null,
    losingPnlPer10kTurnover: pnlPer10k(losingPnl, losingTurnover),
    losingTurnoverCoverage
  };
}

// A fresh wallet or a filter gap starts a separate capital segment. Comparing
// round-end balances across that boundary would treat a reset as a trading loss.
function capitalPerformance(rows, netPnl) {
  const ordered = [...rows].sort((a, b) => a.ts - b.ts);
  const first = ordered[0]?.startW;
  const result = { initialCapital: Number.isFinite(first) && first >= 0 ? first : null,
    capitalBase: null, capitalSegments: null, returnRate: null, maxDrawdown: null };
  if (!ordered.length) return result;

  let capital = 0, segments = 0, peak = 0, drawdown = 0, previousEnd = null;
  for (const { startW, endW, pnl } of ordered) {
    // Balance and P&L are independently rounded to cents in both trainer formats.
    if (!Number.isFinite(startW) || !Number.isFinite(endW) || !Number.isFinite(pnl) ||
        startW < 0 || endW < 0 || Math.abs(endW - startW - pnl) > 0.015001 ||
        (startW === 0 && endW !== 0)) return result;
    if (previousEnd === null || Math.abs(startW - previousEnd) > 0.005) {
      capital += startW;
      segments++;
      peak = startW;
    }
    peak = Math.max(peak, endW);
    if (peak > 0) drawdown = Math.max(drawdown, (peak - endW) / peak);
    previousEnd = endW;
  }
  return { ...result, capitalBase: capital, capitalSegments: segments,
    returnRate: capital > 0 ? netPnl / capital : null, maxDrawdown: capital > 0 ? drawdown : null };
}

function confirmedR(row, note) {
  if (!row.fills || note?.planConfirmed !== true || !Number.isFinite(note.risk) || note.risk <= 0) return null;
  const r = row.pnl / note.risk;
  return Number.isFinite(r) ? r : null;
}

// A recorded adverse add is a price observation. Only the trader can classify
// the decision against the plan. A complete ledger with no adverse adds can
// establish a negative; a conflicting self-report stays out of the denominator.
function unplannedAddResult(adverse, answer) {
  if (adverse === 0) return answer === 'yes' ? null : false;
  if (answer === 'yes') return true;
  if (answer === 'no') return false;
  return null;
}

function progressMetrics(traded, notes) {
  let sumReturn = 0, sumLoss = 0, sumR = 0;
  let returnCoverage = 0, lossCoverage = 0, addCoverage = 0, planCoverage = 0, disciplineCoverage = 0;
  let adverseRounds = 0, adverseAdds = 0, overRiskCount = 0, unplannedAddRounds = 0;
  for (const row of traded) {
    const rate = row.startW > 0 ? row.pnl / row.startW : null;
    if (Number.isFinite(rate)) {
      sumReturn += rate;
      returnCoverage++;
      if (row.pnl < 0) { sumLoss -= rate; lossCoverage++; }
    }
    const adverse = adverseAddCount(row);
    if (adverse !== null) {
      addCoverage++;
      adverseAdds += adverse;
      if (adverse > 0) adverseRounds++;
    }
    const note = notes[row.id];
    const r = confirmedR(row, note);
    if (r === null) continue;
    sumR += r;
    planCoverage++;
    if (-row.pnl > note.risk) overRiskCount++;
    const unplanned = unplannedAddResult(adverse, note.unplannedAdd);
    if (unplanned === null) continue;
    disciplineCoverage++;
    if (unplanned) unplannedAddRounds++;
  }
  return {
    avgReturn: returnCoverage ? sumReturn / returnCoverage : null, returnCoverage,
    avgLossRate: lossCoverage ? sumLoss / lossCoverage : null, lossCoverage,
    adverseRounds: addCoverage ? adverseRounds : null, adverseAdds: addCoverage ? adverseAdds : null, addCoverage,
    avgR: planCoverage ? sumR / planCoverage : null, overRiskCount: planCoverage ? overRiskCount : null, planCoverage,
    unplannedAddRounds: disciplineCoverage ? unplannedAddRounds : null, disciplineCoverage
  };
}

export function summarize(rows, notes = {}) {
  const traded = rows.filter(row => row.fills > 0);
  const wins = traded.filter(row => row.pnl > 0), losses = traded.filter(row => row.pnl < 0);
  const up = wins.reduce((sum, row) => sum + row.pnl, 0);
  const down = losses.reduce((sum, row) => sum - row.pnl, 0);
  const fees = rows.filter(row => row.fees !== null);
  const drawdowns = traded.flatMap(row => Number.isFinite(row.maxDD) && row.maxDD >= 0 ? [row.maxDD] : []);
  const liqs = rows.filter(row => row.liqs !== null);
  const pnl = rows.reduce((sum, row) => sum + row.pnl, 0);
  return { ...capitalPerformance(rows, pnl), ...progressMetrics(traded, notes),
    n: rows.length, traded: traded.length, wins: wins.length, losses: losses.length,
    flats: traded.length - wins.length - losses.length, pnl,
    feeCoverage: fees.length, fees: fees.length ? fees.reduce((sum, row) => sum + row.fees, 0) : null,
    winRate: traded.length ? wins.length / traded.length : null,
    pf: down ? up / down : null, avg: traded.length ? traded.reduce((sum, row) => sum + row.pnl, 0) / traded.length : null,
    avgWin: wins.length ? up / wins.length : null, avgLoss: losses.length ? down / losses.length : null,
    payoff: wins.length && losses.length ? (up / wins.length) / (down / losses.length) : null,
    topWinShare: up ? wins.reduce((max, row) => Math.max(max, row.pnl), 0) / up : null,
    drawdownCoverage: drawdowns.length,
    maxDD: drawdowns.length ? drawdowns.reduce((max, value) => Math.max(max, value)) : null,
    peeked: rows.filter(row => row.peeked).length,
    liqs: liqs.length ? liqs.reduce((sum, row) => sum + row.liqs, 0) : null,
    fillDetails: traded.filter(row => row.list?.length).length,
    completeFillDetails: traded.filter(row => row.list?.length === row.fills).length };
}

export function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const label = key(row);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  }
  return groups;
}

export function dailyCounts(rows, end, days = 7) {
  const grouped = groupBy(rows, row => dayOf(row.ts));
  return Array.from({ length: days }, (_, i) => {
    const day = moveDay(end, i - days + 1);
    const found = grouped.get(day) || [];
    return { day, n: found.length, traded: found.filter(row => row.fills > 0).length };
  });
}

export function calendarDays(records, query, notes = {}) {
  const filtered = selectRounds(records, { ...query, period: 'all' });
  return [...groupBy(filtered, row => dayOf(row.ts))]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, group]) => ({ day, ...summarize(group, notes) }));
}

export function payoffHistory(records, query) {
  if (query.period !== 'day') return null;
  let wins = 0, losses = 0, traded = 0, grossProfit = 0, grossLoss = 0;
  for (const row of selectRounds(records, { ...query, period: 'all' })) {
    if (row.fills <= 0 || dayOf(row.ts) > query.end) continue;
    traded++;
    if (row.pnl > 0) { wins++; grossProfit += row.pnl; }
    if (row.pnl < 0) { losses++; grossLoss -= row.pnl; }
  }
  return { traded, wins, losses, payoff: wins && losses ? (grossProfit / wins) / (grossLoss / losses) : null };
}

const rounded = (_, value) => typeof value === 'number' && !Number.isInteger(value) ? Number(value.toFixed(5)) : value;

export function normalizeExitWindows(raw, query, rows) {
  if (query.period !== 'day' || !raw || typeof raw !== 'object') return null;
  const { traded, eligible, fiveCount, tenCount, positiveClose10 } = raw;
  const counts = [traded, eligible, fiveCount, tenCount, positiveClose10];
  if (counts.some((n, i) => !Number.isSafeInteger(n) || n < 0 || (i > 0 && n > counts[i - 1])) ||
      traded !== rows.reduce((sum, row) => sum + Number(row.fills > 0), 0)) return null;
  const windows = { traded, eligible, fiveCount, tenCount, positiveClose10 };
  for (const [key, count] of [['favorable5', fiveCount], ['adverse5', fiveCount], ['favorable10', tenCount], ['adverse10', tenCount]]) {
    const value = raw[key];
    if (count && !(Number.isFinite(value) && value >= 0)) return null;
    windows[key] = count ? value : null;
  }
  return windows;
}

export function reviewMaterial(rows, notes, query, exitWindows = null) {
  const indexed = rows.map((row, index) => ({ row, index, note: notes[row.id] }));
  const included = indexed.length <= 72 ? indexed : [...indexed.slice(0, 10), ...indexed.slice(-48),
    ...indexed.slice(10, -48).sort((a, b) => Math.abs(b.row.pnl) - Math.abs(a.row.pnl)).slice(0, 14)]
    .sort((a, b) => a.index - b.index);
  const packet = {
    timezone: 'Asia/Shanghai', dailyGoal: GOAL, selection: query, totals: summarize(rows, notes),
    metricNotes: {
      maxDD: '逐根训练K线收盘计算含浮盈亏的权益，各局独立记录从本局峰值的最大跌幅。',
      capital: 'initialCapital 为第一局起始资金；钱包重置或筛选导致资金不连续时按段统计。capitalBase 为各段起始资金之和，returnRate 为所选局净盈亏总额除以 capitalBase。maxDrawdown 为各段按局末结算资金计算的最大峰谷跌幅。收益率与回撤为小数。',
      progress: 'avgReturn 按每个成交局的净盈亏除以本局正数初始金额，等权平均，有效局数为 returnCoverage。avgLossRate 为亏损局收益率绝对值的均值，分母为 lossCoverage。比例以小数表示，无有效样本为 null。',
      riskPlan: '仅本人确认开仓前已定整局正数预算（planConfirmed）的成交局计 R。avgR 为净盈亏/预算的均值，overRiskCount 为已结算净亏超过该预算的局数，分母为 planCoverage。自报的计划时间不能独立验证。unplannedAddRounds 按可判的事前计划局 disciplineCoverage 计，自评有/无，或逐笔流水可确认没有浮亏加仓。缺评、与流水矛盾的情况不计；旧补记的 risk 不能追认为事前计划。',
      adverseAdds: '浮亏加仓次数。多仓加仓价低于当时剩余持仓均价，空仓高于均价。addCoverage 是可判的成交局数。',
      payoff: '平均盈利局金额 ÷ 平均亏损局金额绝对值，缺少盈利或亏损样本时无值。',
      peeked: '选择揭示时，训练器会先平仓结束本局再显示未来行情，此标记无法证明持仓时看过未来。',
      exitRule: '由练习者补记的结构退出条件，填写时间不能证明当时已定计划。',
      ...(exitWindows ? { exitWindows: '每成交局取末次自主清仓，排除强平、结算清仓。以成交价为基准，只看之后的完整原周期K线。favorable/adverse 是按原持仓方向最有利/最不利波幅的样本中位数，百分数 2.85 即 2.85%。eligible 是可识别的局数，fiveCount、tenCount 是完整5根或10根的局数，positiveClose10 是第10根收盘仍沿原方向盈利的局数。历史价格空间属于事后统计，不是可实现利润或退出信号。' } : {})
    },
    ...(exitWindows ? { exitWindows } : {}),
    roundsWithNotes: indexed.filter(item => item.note).length,
    byInterval: Object.fromEntries([...groupBy(rows, row => row.interval)].map(([key, group]) => [key, summarize(group, notes)])),
    byDay: [...groupBy(rows, row => dayOf(row.ts))].slice(-31).map(([date, group]) => ({ date, ...summarize(group, notes) })),
    roundsShown: included.length,
    rounds: included.map(({ row, index, note }) => ({
      id: `#${index + 1}`, completed: new Date(row.ts).toISOString(), symbol: row.symbol, interval: row.interval,
      pnl: row.pnl, fees: row.fees, maxDD: row.maxDD, bars: row.bars, fills: row.fills, liqs: row.liqs,
      adverseAdds: adverseAddCount(row),
      reason: row.reason, peeked: row.peeked,
      ledger: row.list?.slice(0, 12).map(fill => [fill.i, fill.tag, fill.type, fill.price, fill.n, fill.fee, fill.pnl]) ?? null,
      ledgerShown: Math.min(12, row.list?.length || 0), note: note || undefined, R: confirmedR(row, note) ?? undefined
    }))
  };
  return JSON.stringify(packet, rounded, 2);
}
