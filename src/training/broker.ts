import type { Kline } from '../lib/binance'

export type Side = 1|-1
export type MarginMode = 'isolated'|'cross'
export interface Costs {feeBps:number;slipBps:number;maintenanceBps:number}
export const defaults: Costs = { feeBps:5, slipBps:2, maintenanceBps:50 }
export type Risk = {stop?:number;target?:number}
export type Entry = Risk & {side:Side; notional:number; leverage:number; marginMode:MarginMode; limit?:number}
export type Position = Risk & {side:Side;qty:number;avg:number;margin:number;leverage:number;marginMode:MarginMode}
export type Fill = {
  i:number;side:Side;tag:string;type:'市价'|'限价'|'触发';price:number;n:number;qty:number;fee:number;pnl:number
}
export type Event = {i:number;action:string;detail:string}
export interface Book {
  initial:number;wallet:number;peak:number;maxDD:number;fees:number;liqs:number;costs:Costs
  position?:Position; pending?:Entry; fills:Fill[]; log:Event[]
}
const sign = (s:Side)=>s===1?'多':'空'
const opposite=(s:Side):Side=>s===1?-1:1
const positive=(n:number)=>Number.isFinite(n)&&n>0
const tick=(n:number)=>Number(n.toFixed(5))
const rate=(n:number)=>n/10000
export function freshBook(initial=10000,costs=defaults):Book {
  if(!positive(initial)||initial>1e9||!Number.isFinite(costs.feeBps+costs.slipBps+costs.maintenanceBps)||
    costs.feeBps<0||costs.slipBps<0||costs.maintenanceBps<=0||costs.feeBps>50||costs.slipBps>100||costs.maintenanceBps>300)throw Error('模拟资金或费率超出范围')
  return {initial,wallet:initial,peak:initial,maxDD:0,fees:0,liqs:0,costs:{...costs},log:[],fills:[]}
}
export function floating(p:Position|undefined,price:number){return p?(price-p.avg)*p.qty*p.side:0}
export function equity(book:Book,price:number){return book.wallet+floating(book.position,price)}
export function available(book:Book,price:number){
  const p=book.position
  return Math.max(0, book.wallet-(p?.margin??0)+(p?.marginMode==='cross'?Math.min(0,floating(p,price)):0))
}
export function liquidation(book:Book) {
  const p=book.position
  if(!p)return 0
  // Simplified training assumption: fixed maintenance rate. Reserve exit fee and slippage.
  const reserve=rate(book.costs.maintenanceBps+book.costs.feeBps+book.costs.slipBps)
  const backing=p.marginMode==='isolated'?p.margin:book.wallet
  return Math.max(0,(p.avg*p.side-backing/p.qty)/(p.side-reserve))
}
function mark(b:Book,px:number){
  const e=equity(b,px),peak=Math.max(b.peak,e)
  return {...b,peak,maxDD:Math.max(b.maxDD,(peak-e)/peak)}
}
function record(book:Book,i:number,action:string,detail=''):Book{
  return {...book,log:[...book.log,{i,action,detail}]}
}
function checkRisk(side:Side,ref:number,r:Risk){
  if(r.stop!==undefined && (!positive(r.stop) || (r.stop-ref)*side>=0))throw Error('止损须在亏损一侧。')
  if(r.target!==undefined && (!positive(r.target) || (r.target-ref)*side<=0))throw Error('止盈须在盈利一侧。')
}
function checkEntry(b:Book,e:Entry,px:number) {
  const p=b.position
  if(!positive(px)||!positive(e.notional)||e.notional<1||![1,-1].includes(e.side))throw Error('名义金额须至少为 1 U。')
  if(!['cross','isolated'].includes(e.marginMode)||!Number.isInteger(e.leverage)||e.leverage<1||e.leverage>50)throw Error('杠杆范围为 1 至 50 倍。')
  if(e.limit!==undefined&&!positive(e.limit))throw Error('请填写有效的限价。')
  if(p && p.side!==e.side)throw Error('模拟账户为单向持仓，反向开仓前请先平仓。')
  if(p && (p.leverage!==e.leverage||p.marginMode!==e.marginMode))throw Error('持仓期间不能更换保证金模式或杠杆。')
  if(e.notional/e.leverage+e.notional*rate(b.costs.feeBps)>available(b,px)+1e-8)throw Error('模拟可用保证金不足，请调低名义金额。')
}
function slip(b:Book,side:Side,price:number){return price*(1+side*rate(b.costs.slipBps))}
function open(b:Book,e:Entry,price:number,i:number):Book{
  checkEntry(b,e,price)
  const p=b.position
  const qty=e.notional/price
  const amount=(p?.qty??0)+qty
  const fee=e.notional*rate(b.costs.feeBps)
  const pos:Position={side:e.side,qty:amount,avg:p?(p.qty*p.avg+e.notional)/amount:price,
    margin:(p?.margin??0)+e.notional/e.leverage,leverage:e.leverage,marginMode:e.marginMode,stop:e.stop??p?.stop,target:e.target??p?.target}
  const tag=(p?'加':'开')+sign(e.side)
  const fill:Fill={i,side:e.side,tag,type:e.limit==null?'市价':'限价',price,n:e.notional,qty,fee,pnl:0}
  const next={...b,pending:undefined,position:pos,wallet:b.wallet-fee,fees:b.fees+fee,fills:[...b.fills,fill]}
  if((price-liquidation(next))*e.side<=0)throw Error('开仓后已触及模拟强平线，请降低杠杆或调整费率。')
  return record(mark(next,price),i,tag,fill.type+' '+tick(price)+' · '+tick(e.notional)+' U')
}

export function enter(b:Book,e:Entry,px:number,i:number):Book{
  if(b.pending)throw Error('已有未成交委托，请先撤单。')
  checkEntry(b,e,px)
  checkRisk(e.side,e.limit??px,{stop:e.stop??b.position?.stop,target:e.target??b.position?.target})
  if(e.limit!==undefined && (e.limit-px)*e.side<0)
    return record({...b,pending:{...e}},i,'挂单'+sign(e.side),tick(e.limit)+' · '+e.notional+' U')
  const exec=e.limit==null?slip(b,e.side,px):px
  checkRisk(e.side,exec,e)
  const result=open(b,e,exec,i)
  if((px-liquidation(result))*e.side<=0)throw Error('当前滑点和杠杆会导致立即强平。')
  return mark(result,px)
}
export function cancel(b:Book,i:number,reason='手动撤单'):Book{
  return b.pending ? record({...b,pending:undefined},i,reason) : b
}
export function amend(b:Book,r:Risk,px:number,i:number):Book{
  if(!b.position)throw Error('当前没有持仓。')
  if(b.pending)throw Error('请先撤销加仓委托再修改止盈止损。')
  checkRisk(b.position.side,px,r)
  return record({...b,position:{...b.position,stop:r.stop,target:r.target}},i,'修改保护价','止损 '+(r.stop??'未设')+' · 止盈 '+(r.target??'未设'))
}
export type ExitReason='手动'|'止损'|'止盈'|'强平'|'结束'
export function reduce(b:Book,fraction:number,px:number,i:number,why:ExitReason='手动'):Book{
  const p=b.position
  if(!p||!positive(px)||!positive(fraction)||fraction>1)throw Error('减仓比例或价格无效。')
  const side=opposite(p.side)
  const price=slip(b,side,px)
  const qty=p.qty*fraction
  const n=qty*price,fee=n*rate(b.costs.feeBps)
  const gross=(price-p.avg)*qty*p.side
  const pnl=why==='强平'?Math.max(gross,fee-(p.marginMode==='isolated'?p.margin:b.wallet)):gross
  const close=fraction>=1
  const tag=(why==='手动'?'':why+'·')+'平'+sign(p.side)
  const fill:Fill={i,side,price,n,qty,fee,pnl,type:['结束','手动'].includes(why)?'市价':'触发',tag}
  const next=cancel(b,i,'仓位变化，撤销关联委托')
  const result={...next,wallet:b.wallet+pnl-fee, fees:b.fees+fee, liqs:b.liqs+Number(why==='强平'),
    position:close?undefined:{...p,qty:p.qty-qty,margin:p.margin*(1-fraction)},fills:[...b.fills,fill]}
  return record(mark(result,px),i,close?tag:'减仓 '+Math.round(fraction*100)+'%',tick(price)+' · 净额 '+tick(pnl-fee)+' U')
}

function protect(b:Book,k:Kline,i:number,newFill=false):Book{
  const p=b.position
  if(!p)return b
  const liq=liquidation(b)
  const s=p.side
  const adverse=s===1?k.low:k.high
  const good=s===1?k.high:k.low
  const passed=(x:number,level:number)=>(x-level)*s<=0
  const opening=newFill?p.avg:k.open
  if(!newFill){
    if(passed(opening,liq)) return reduce(b,1,opening,i,'强平')
    if(p.stop!=null&&passed(opening,p.stop))return reduce(b,1,opening,i,'止损')
    if(p.target!=null&&passed(p.target,opening))return reduce(b,1,opening,i,'止盈')
  }
  const target=p.target!=null&&passed(p.target,good)
  const stop=p.stop!=null&&passed(adverse,p.stop)
  const liquidates=passed(adverse,liq)
  // Unknown order inside a 15m candle: take the adverse event first. A newly
  // resting entry cannot claim a target touched before entry without evidence.
  if(stop||liquidates){
    const first=stop&&(!liquidates||((p.stop!-liq)*s>0))?'止损':'强平'
    if(target)b=record(b,i,'同根双触发','按不利顺序结算')
    return reduce(b,1,first==='强平'?liq:p.stop!,i,first)
  }
  if(target && (!newFill || passed(p.target!,k.close)))return reduce(b,1,p.target!,i,'止盈')
  if(target&&newFill)return record(b,i,'同根限价和止盈','先后顺序未知，保留持仓')
  return b
}
export function processCandle(book:Book,k:Kline,i:number):Book{
  let b=book
  const e=b.pending
  let filled=false
  // Gap exits take precedence over any pending orders. An existing stop or
  // liquidation level between the open and an add price cancels that add.
  if(b.position){
    b=protect(b,{...k,high:k.open,low:k.open,close:k.open},i)
    if(!b.position) return mark(b,k.close)
  }
  if(e && e.limit!=null && (e.side===1?k.low<=e.limit:k.high>=e.limit)){
    const px=e.side===1?Math.min(k.open,e.limit):Math.max(k.open,e.limit)
    if(b.position){
      const early=protect(b,{...k,high:Math.max(k.open,px),low:Math.min(k.open,px),close:px},i)
      if(!early.position)return mark(early,k.close)
    }
    try{
      b=open(b,e,px,i)
      filled=true
      if(b.position?.stop!=null&&(px-b.position.stop)*e.side<=0)return reduce(b,1,px,i,'止损')
    }catch(err){b=cancel(b,i,'委托失效 · '+(err instanceof Error?err.message:'保证金不足'))}
  }
  return mark(protect(b,k,i,filled),k.close)
}
