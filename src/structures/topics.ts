import {loadPack} from '../training/market'
import {stepMs, stamp, trailing, type Candle, type Example, type Mark, type Series, type Topic} from './model'

// The same checked 15m history drives practice and the 4h case studies.
export function studySeries(symbol:string, data:Float64Array):Series {
  const first=data[0]
  const bars:Candle[]=[]
  if(data.length%96 || first%stepMs)throw Error('结构行情没有按 4 小时对齐。')
  for(let i=0;i<data.length;i+=96){
    const b={o:data[i+1],h:-Infinity,l:Infinity,c:data[i+94],v:0}
    for(let j=i;j<i+96;j+=6){
      if(data[j]!==first+j/6*900000)throw Error('结构行情有缺口。')
      b.h=Math.max(b.h,data[j+2])
      b.l=Math.min(b.l,data[j+3])
      b.v+=data[j+5]
    }
    bars.push(b)
  }
  return {bars,at:i=>first+i*stepMs,source:'Binance Vision · '+symbol+' 永续',unit:symbol.replace(/USDT$/,'')}
}

export function findExamples(feed:Series):Example[]{
  const {bars,at}=feed
  const examples:Example[]=[]
  // Select at the signal close. Checkpoints calculated afterwards stay hidden during replay.
  for(let sc=180;sc<bars.length-1;sc++){
    const prior=bars.slice(sc-180,sc)
    const floor=bars[sc].l
    if(prior.some(b=>b.l<=floor) || floor>0.88*Math.max(...prior.map(b=>b.h)))continue
    const peak=trailing(bars,sc)
    const mean=prior.slice(-120).reduce((sum,b)=>sum+b.v,0)/120
    if(bars[sc].v<2*mean)continue
    let ar=sc+1
    for(let st=sc+2;st<=sc+126&&st<bars.length;st++){
      if(bars[st-1].l<floor||bars[st].l<floor)break
      if(bars[st-1].h>bars[ar].h)ar=st-1
      const top=bars[ar].h, test=bars[st].l
      if(st<sc+6||top<floor*1.06||test>floor+(top-floor)/3||bars[st-1].l<=test)continue
      const q=trailing(bars,st)
      if(q.volume>peak.volume*.8||q.range>peak.range*.8)continue
      let signal=st+1
      while(signal<bars.length && signal<=st+6 && bars[signal].l>=test && bars[signal].c<=bars[st].h)signal++
      if(signal>=bars.length||signal>st+6||bars[signal].l<test||bars[signal].c>=top)continue
      const mark=(bar:number,name:string,label:string,high:boolean,tone:number):Mark=>({
        bar,known:signal,name,label,high,tone,line:true,price:high?bars[bar].h:bars[bar].l
      })
      const a=mark(sc,'SC?','抛售高潮候选',false,1)
      const b=mark(ar,'AR','反弹高点',true,2)
      const c=mark(st,'ST?','二次测试候选',false,3)
      function event(label:string,check:(k:Candle)=>boolean){
        for(let bar=signal+1;bar<bars.length;bar++)if(check(bars[bar]))return {label,bar}
        return {label,bar:null}
      }
      examples.push({
        id:stamp(at(sc)).slice(0,10),anchor:sc,focus:st,signal,tag:'缩量回测',
        question:'先比较两次低点的成交量和振幅，再逐根推进。价格先回到反弹高点，还是先跌破回测低点？',
        marks:[a,b,c],compare:[a,c],events:[
          event('跌破回测低点',k=>k.l<test),event('跌破 SC 低点',k=>k.l<floor),
          event('触及 AR',k=>k.h>=top),event('收在 AR 之上',k=>k.c>top),
        ]
      })
      sc=signal
      break
    }
  }
  return examples
}

export async function loadTopic(symbol:string):Promise<Topic> {
  const source=studySeries(symbol,await loadPack(symbol))
  const examples=findExamples(source)
  if(!examples.length)throw Error('当前行情包没有匹配的回测案例。')
  return {
    id:symbol+'-retest',title:source.unit+' 永续 · 抛售后的回测',source,examples,signalName:'回测反弹',
    method:[
      {title:'抛售与反弹',text:'4 小时线创 30 日新低，相对前 30 天最高价回撤至少 12%，成交量达到前 120 根均量的两倍，标为 SC 候选。反弹高点 AR 须比低点高至少 6%。'},
      {title:'二次测试',text:'在第 6 至 126 根后续 K 线中选回测，低点进入反弹区间下三分之一且未跌破原低点。两次低点各自截至收盘的 24 小时内，回测量和高低差均不超过首次的 80%。'},
      {title:'回放时点',text:'后续 6 根内守住测试低点，并首次收过测试 K 线最高价且收盘仍低于 AR。以此时为回放起点，再从下一根寻找新案例。筛选条件只用于练习，样本无法代表所有抛售事件。'},
      {title:'数据与时间',text:'Binance Vision 2022–2025 年 U 本位永续 15 分钟线，按 UTC 聚合，界面显示 UTC+8。首次触及以所在 4 小时线的开盘时间标记。若同一根触及多个价位，无法确定先后。'}
    ]
  }
}
