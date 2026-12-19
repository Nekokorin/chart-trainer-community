import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import catalog from '../src/history.json'
import { TF_MS } from '../src/lib/timeframes'
import { periods,createTape,periodOpen,barMs, type Tape } from '../src/training/market'
import { enter,processCandle,reduce,cancel,amend,freshBook,liquidation } from '../src/training/broker'
import { initialConfig,begin,changePeriod,lock,step,finish,order,complete,exportRow,summarize,net,uniqueCompletion } from '../src/training/session'

export function run(){
  let first!:Tape
  let checked=0
  for(const pack of catalog){
    const bytes=readFileSync('public/history/'+pack.symbol+'.bin.gz')
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pack.sha256)
    const gz=gunzipSync(bytes)
    const raw=new Float64Array(gz.buffer,gz.byteOffset,gz.byteLength/8)
    assert.equal(raw.length/6,pack.count)
    const monday=Date.UTC(2024,4,6,0,0)
    const spec={symbol:pack.symbol,start:(monday-pack.start)/barMs-1,fingerprint:pack.sha256}
    const tape=createTape(raw,spec)
    if(!first)first=tape
    assert.equal(tape.bar(spec.start-1).close,100)
    assert.equal(periodOpen(monday,'1w'),monday)
    assert.equal(periodOpen(monday-1,'1w'),monday-604800000)
    for(let offset=0;offset<=674;offset++){
      const cursor=spec.start+offset
      for(const p of periods){
        const {bars,elapsed,partial}=tape.candles(p,cursor,4)
        const last=bars.at(-1)!
        const want=periodOpen(tape.clock(cursor)-1,p)
        const visible=Array.from({length:(tape.clock(cursor)-want)/barMs},(_,idx)=>tape.bar((want-pack.start)/barMs+idx))
        assert.equal(last.timestamp,want)
        assert.equal(last.open,visible[0].open)
        assert.equal(last.close,visible.at(-1)?.close)
        assert.equal(last.high,Math.max(...visible.map(b=>b.high)))
        assert.equal(last.low,Math.min(...visible.map(b=>b.low)))
        assert.equal(last.volume,visible.reduce((a,b)=>a+b.volume,0))
        assert.equal(elapsed,visible.length)
        assert.equal(partial,visible.length*barMs!==TF_MS[p])
        assert.ok(bars.every(b=>b.timestamp<tape.clock(cursor)))
        checked++
      }
    }
    // Even after viewing a full week, rewinding to an earlier partial must not leak data.
    const week=tape.candles('1w',spec.start+2).bars.at(-1)!
    assert.equal(week.close,tape.bar(spec.start+1).close)
    assert.equal(week.volume,tape.bar(spec.start+1).volume)
    const corrupt=raw.slice()
    corrupt[6]+=900000
    assert.throws(()=>createTape(corrupt,spec),/不连续/)
  }
  console.log('Verified offline feed',catalog.length,'symbols,',checked,'cursor x timeframe combinations, full OHLCV, UTC rollover, rewind and gap rejection')
  const seed=begin('free',initialConfig,first.spec)
  const buy={side:1 as const,notional:900,leverage:3,marginMode:'isolated' as const}
  const k=(open:number,high:number,low:number,close:number)=>({open,high,low,close,volume:30,timestamp:0})
  const book=freshBook()
  const a=enter(book,buy,100,0)
  assert.ok(a.position&&a.position.avg>100)
  assert.equal(a.wallet,10000-.45)
  assert.equal(a.position.margin,300)
  assert.throws(()=>enter(a,{...buy,side:-1},100,0),/单向持仓/)
  assert.throws(()=>enter(book,{...buy,notional:30000},100,0),/保证金/)
  assert.throws(()=>enter(book,{...buy,stop:101},100,0),/止损/)
  assert.throws(()=>enter(book,{...buy,limit:NaN},100,0),/限价/)
  const withRisk=amend(a,{stop:98,target:105},100,0)
  const dual=processCandle(withRisk,k(100,106,97,103),1)
  assert.equal(dual.fills.at(-1)?.tag,'止损·平多')
  assert.ok(!dual.position&&dual.wallet<10000)
  const gap=processCandle(withRisk,k(95,97,92,93),1)
  assert.ok(gap.fills.at(-1)!.price<95)
  const short=enter(book,{...buy,side:-1,target:97,stop:104},100,0)
  const win=processCandle(short,k(100,102,96,97),1)
  assert.ok(win.wallet>10000&&win.fills.at(-1)?.tag==='止盈·平空')
  const lim=enter(book,{...buy,limit:98,stop:96,target:103},100,0)
  assert.ok(lim.pending&&!lim.position)
  assert.ok(!cancel(lim,1).pending)
  assert.ok(processCandle(lim,k(100,103,99,101),1).pending)
  const newBuy=processCandle(lim,k(100,104,97,102),1)
  assert.ok(newBuy.position&&!newBuy.pending)
  assert.equal(newBuy.position.avg,98)
  const added=enter(newBuy,{...buy,notional:450},99,1)
  assert.ok(added.position!.avg>98&&added.position!.avg<99)
  const part=reduce(added,.5,101,2)
  assert.equal(part.position!.qty,added.position!.qty/2)
  const done=reduce(part,1,102,2)
  assert.ok(!done.position&&done.wallet>10000)
  assert.ok(Math.abs(done.wallet-done.initial-done.fills.reduce((s,f)=>s+f.pnl-f.fee,0))<1e-8)
  assert.ok(liquidation(a)>60&&liquidation(a)<70)
  assert.equal(liquidation(enter(book,{...buy,marginMode:'cross'},100,0)),0)
  const forced=processCandle(a,k(100,100,55,60),1)
  assert.equal(forced.liqs,1)
  assert.ok(forced.wallet>=book.wallet-300-.45-1e-6)
  const liquidationGap=processCandle(a,k(5,6,3,5),1)
  assert.ok(liquidationGap.wallet>=book.wallet-300-.45-1e-6)
  const still=order(seed,a)
  const switched=periods.reduce((s,p)=>changePeriod(s,p),still)
  assert.equal(switched.cursor,still.cursor);assert.deepEqual(switched.book,still.book)
  const next=step(switched,first)
  assert.equal(next.cursor,seed.cursor+4)
  let fine={...still,step:'15m' as const} as typeof still
  for(let i=0;i<4;i++)fine=step(fine,first)
  assert.deepEqual(fine.book,next.book)
  const end=complete(finish(next,first),first)
  const empty=complete(finish(begin('free',initialConfig,first.spec),first),first)
  const unfilled=complete(finish(order(begin('free',initialConfig,first.spec),lim),first),first)
  const waiting=uniqueCompletion({...unfilled,ended:empty.ended},[empty,end])
  assert.equal(waiting.ended,empty.ended+1)
  assert.equal(uniqueCompletion(unfilled,[waiting,empty,end]).ended,waiting.ended)
  const stat=summarize([end,empty,waiting])
  assert.equal(stat.deals,1);assert.equal(stat.watched,1);assert.equal(stat.missed,1)
  assert.equal(stat.winRate,Number(net(end)>0))
  const row=exportRow(end)
  assert.equal(row.t1-row.t0,row.bars*barMs)
  assert.equal(row.list[0].price,a.fills[0].price*first.base/100)
  assert.equal(row.list.at(-1)!.i,4)
  assert.ok(!end.book.position&&!end.book.pending)
  const structured=begin('wyckoff',initialConfig,first.spec)
  assert.throws(()=>step(structured,first));assert.throws(()=>order(structured,a))
  structured.stage='plan'
  assert.throws(()=>lock(structured))
  const planned=changePeriod(structured,'1d')
  Object.assign(planned.thesis,{weekly:'震荡',daily:'区间',phase:'未确认',side:'做多',reasons:'测试',trigger:'测试',invalid:'跌破',risk:'100'})
  const locked=lock(planned)
  planned.thesis.risk='222'
  assert.equal(locked.frozen?.thesis.risk,'100')
  assert.throws(()=>lock(locked))
  const ready=finish(locked,first,true)
  assert.throws(()=>complete(ready,first))
  ready.evaluation={structure:'不确定',discipline:'遵守',note:'练习耐心',mistakes:[]}
  const assessed=complete(ready,first)
  assert.equal(assessed.peeked,true)
  const round2=begin('wyckoff',initialConfig,first.spec,assessed)
  assert.equal(round2.batchId,assessed.batchId);assert.equal(round2.round,2)
  const reset=begin('wyckoff',initialConfig,first.spec,{...assessed,round:20})
  assert.equal(reset.round,1);assert.notEqual(reset.batchId,assessed.batchId)
  console.log('OK · broker, margin, stops, gaps, leverage, guards, unit conversions, derived stats, advancing once, stage locks and sessions')
  return [row,exportRow(empty),exportRow(waiting)]
}
