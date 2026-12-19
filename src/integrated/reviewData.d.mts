export type Fill = {i:number|null;side:number|null;tag:string;type:string;price:number|null;n:number|null;fee:number|null;pnl:number|null}
export type Round={id:string;ts:number;symbol:string;interval:string;t0:number;t1:number;market:string;pnl:number;fills:number;list:Fill[]|null;fees:number|null;startW:number|null;endW:number|null;maxDD:number|null;bars:number|null;liqs:number|null;reason:string;peeked:boolean}
export type Memo={structure:string;trigger:string;discipline:string;risk:number|null;planConfirmed:boolean;invalidation:string;addRule:string;unplannedAdd:string;exitRule:string;notes:string}
export type Stats={initialCapital:number|null;capitalBase:number|null;returnRate:number|null;maxDrawdown:number|null;avgReturn:number|null;returnCoverage:number;avgLossRate:number|null;adverseAdds:number|null;adverseRounds:number|null;addCoverage:number;avgR:number|null;overRiskCount:number|null;planCoverage:number;unplannedAddRounds:number|null;disciplineCoverage:number;feeCoverage:number;avgWin:number|null;avgLoss:number|null;topWinShare:number|null;drawdownCoverage:number;n:number;traded:number;wins:number;losses:number;flats:number;pnl:number;fees:number|null;winRate:number|null;pf:number|null;avg:number|null;payoff:number|null;maxDD:number|null;peeked:number;liqs:number|null;completeFillDetails:number}
export function normalizeNote(raw:unknown):Memo
export function parseTable(content:string):Record<string,string>[]
export function parseExport(content:string):Round[]
export function mergeRounds(left:Round[],right:Round[]):{rows:Round[];added:number;updated:number;duplicates:number}
export function cumulativeFillPnlPoints(rows:Round[]):{day:string;delta:number;cumulative:number;kind:string;symbol:string;tag?:string}[]
export function adverseAddCount(row:Round):number|null
export function roundTradingMetrics(row:Round):{openingLeverage:number|null;turnover:number|null;pnlPer10kTurnover:number|null}
export function summarize(rows:Round[],notes?:Record<string,Memo>):Stats
export function summarizeTradingMetrics(rows:Round[]):{avgOpeningLeverage:number|null;openingLeverageCoverage:number;turnover:number|null;turnoverCoverage:number;turnoverPnl:number|null;pnlPer10kTurnover:number|null;winningPnlPer10kTurnover:number|null;losingPnlPer10kTurnover:number|null}
export function reviewMaterial(rows:Round[],notes:Record<string,Memo>,query:Record<string,unknown>,exit?:object|null):string
