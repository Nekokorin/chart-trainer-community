import { emptyNote, type TradeNote } from '../lib/notes'
import { availableNotes } from '../lib/research'
import { createPlan, displayTime, latestPlans, type Plan } from '../lib/workspace'
import type { TimeframeKey } from '../lib/timeframes'
import './MarketNotes.css'

type Props = {
  symbol: string
  timeframe: TimeframeKey
  notes: TradeNote[]
  plans: boolean
  onPlan: (plan: Plan) => void
  onNotes: (draft?: TradeNote, selectId?: string) => void
}

export default function MarketNotes({symbol, timeframe, notes, plans, onPlan, onNotes}: Props) {
  const drafts=latestPlans().filter(p=>p.symbol===symbol).sort((a,b)=>b.updated-a.updated)
  const rows=availableNotes(notes,symbol)
  function write() {
    if(plans) onPlan({...createPlan(symbol), period:timeframe})
    else onNotes({...emptyNote(),symbol,timeframe})
  }
  return <section className="market-notes">
    <header><strong>{symbol} · {timeframe}</strong>
      <button type="button" onClick={write}>{plans?'新建计划':'写笔记'}</button>
    </header>
    {!(plans?drafts.length:rows.length) && <div className="market-guide">
      <h3>{plans?'还没有交易计划':'还没有研究笔记'}</h3>
      <p>{plans?'写下入场条件、失效条件和风险预算。计划会保留每次修改，便于复盘。':'记录当前周期的方向、量价变化和关键价位。可以从一篇笔记生成交易计划。'}</p>
    </div>}
    {plans ? drafts.map(p=><article key={p.id}>
      <small>{p.status} · {displayTime(p.updated,true)}</small>
      <h3>{p.title||p.symbol}</h3>
      <p>{p.trigger||p.background}</p>
      {p.invalid&&<p>失效条件　{p.invalid}</p>}
      <button onClick={()=>onPlan(p)}>查看计划</button>
    </article>) : rows.slice(0,40).map(n=><article key={n.id}>
      <small>{n.source} · {displayTime(n.marketTs,true)}</small>
      <h3>{n.title}</h3>
      <p>{n.body.slice(0,180)}</p>
      <button onClick={()=>onNotes(undefined,n.id)}>阅读笔记</button>
      <button onClick={()=>onPlan(createPlan(symbol,n))}>生成计划</button>
    </article>)}
  </section>
}
