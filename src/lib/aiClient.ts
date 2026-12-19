import { AiProfile } from './aiConfig'
import { Kline } from './binance'

/** OpenAI 兼容协议客户端：请求经 Electron 主进程发出（绕CORS）。
 *  window.trainerNative 类型声明在 stocks.ts */

interface ChatResponse {
  choices?: { message?: { content?: string; reasoning_content?: string }; finish_reason?: string }[]
  error?: { message?: string }
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

/** 兼容不识别 system 消息的模型。 */
function foldSystemIntoUser(messages: ChatMessage[]): ChatMessage[] {
  const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
  if (!sys) return messages
  const i = messages.findIndex((m) => m.role === 'user')
  if (i === -1) return messages
  const out = [...messages]
  out[i] = {
    role: 'user',
    content: `【任务指令，严格遵守，优先级高于你的默认行为】\n${sys}\n\n【待处理内容】\n${out[i].content}`,
  }
  return out
}

export async function chatCompletion(profile: AiProfile, messages: ChatMessage[]): Promise<string> {
  if (!profile.apiKey.trim()) throw new Error('未填写 API Key，请到 ⚙ AI设置 里配置')
  const url = `${profile.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const body: Record<string, unknown> = {
    model: profile.model,
    messages: foldSystemIntoUser(messages),
    temperature: 0.3,
    // 思考型模型（kimi-k3等）的推理token也计入这个额度，给小了推理吃光额度正文为空
    max_tokens: 16384,
    stream: false,
  }
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${profile.apiKey.trim()}`,
  }
  const post = window.trainerNative?.postJson
  const send = async (): Promise<ChatResponse> => {
    if (post) return (await post(url, headers, body)) as ChatResponse
    throw new Error('请在桌面版使用 AI 服务。')
  }
  let data = await send()
  // 部分模型（如 kimi-k3）只接受默认 temperature —— 报错时去掉该参数重发
  if (data.error?.message && /temperature/i.test(data.error.message)) {
    delete body.temperature
    data = await send()
  }
  // 个别模型输出上限低于16384 —— 报错时降回4096重发
  if (data.error?.message && /max.?tokens/i.test(data.error.message)) {
    body.max_tokens = 4096
    data = await send()
  }
  if (data.error?.message) throw new Error('模型请求失败，请检查服务地址、模型名和授权状态。')
  const choice = data.choices?.[0]
  const reasoning = choice?.message?.reasoning_content
  let content = choice?.message?.content
  // 个别思考模型正常结束但正文放在reasoning_content里
  if (!content && reasoning && choice?.finish_reason !== 'length') content = reasoning
  if (!content) {
    throw new Error(
      reasoning
        ? '思考型模型把输出额度全部用于推理，正文被截断。请重试，或减少发送的数据量/换非思考模型'
        : '模型没有返回内容',
    )
  }
  return choice?.finish_reason === 'length' ? `${content}\n\n…（输出达到长度上限被截断）` : content
}

export async function testConnection(profile: AiProfile): Promise<string> {
  const t0 = Date.now()
  const reply = await chatCompletion(profile, [
    { role: 'user', content: '回复"OK"两个字母即可' },
  ])
  return `连通 ✓ ${Date.now() - t0}ms · 模型回复：${reply.slice(0, 40)}`
}

// ---- 行情分析的提示词组装与标注解析 ----

/** AI 标注指令（模型输出的JSON元素） */
export interface AiAnnotationItem {
  type: 'hline' | 'trendline' | 'rect' | 'mark'
  price?: number
  label?: string
  text?: string
  i?: number
  p1?: { i: number; price: number }
  p2?: { i: number; price: number }
}

export const ANNOTATION_FORMAT = `
第二部分：输出一个\`\`\`json代码块，内容是标注指令数组（数量上限见任务说明），元素格式：
{"type":"hline","price":价格,"label":"名称"} 水平线
{"type":"trendline","p1":{"i":K线序号,"price":价格},"p2":{"i":序号,"price":价格},"label":"名称"} 趋势线
{"type":"rect","p1":{"i":序号,"price":价格},"p2":{"i":序号,"price":价格},"label":"区域名"} 矩形区域
{"type":"mark","i":K线序号,"price":价格,"text":"标记文字"} 单点标记
K线序号 i 使用数据中的行号（0是最早一根）。`

/** 用户已画标注的精简形态（作为上下文发给AI） */
export interface UserAnnLite {
  label: string
  pts?: { ts: number; value?: number }[]
}

function fmtTs(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 结构摘要：摆动点/异常量/区间统计，给模型可靠的锚点（LLM读长数字序列容易迷失） */
export function buildSummary(bars: Kline[], hidden: boolean): string {
  const n = bars.length
  const pos = (i: number) => (hidden ? `行${i}` : `${fmtTs(bars[i].timestamp)}(行${i})`)
  // 摆动高低点（分形法，前后各5根）
  const pivots: { i: number; kind: string; price: number }[] = []
  const depth = 5
  for (let i = depth; i < n - depth; i++) {
    let isH = true
    let isL = true
    for (let j = i - depth; j <= i + depth; j++) {
      if (bars[j].high > bars[i].high) isH = false
      if (bars[j].low < bars[i].low) isL = false
    }
    if (isH) pivots.push({ i, kind: '高', price: bars[i].high })
    else if (isL) pivots.push({ i, kind: '低', price: bars[i].low })
  }
  const pivotTxt = pivots
    .slice(-14)
    .map((p) => `${p.kind}${p.price.toPrecision(6)}@${pos(p.i)}`)
    .join('、')
  // 区间统计
  let hiI = 0
  let loI = 0
  let volSum = 0
  for (let i = 0; i < n; i++) {
    if (bars[i].high > bars[hiI].high) hiI = i
    if (bars[i].low < bars[loI].low) loI = i
    volSum += bars[i].volume
  }
  const avgVol = volSum / n
  // 异常放量（>2.5倍均量，最近8个）
  const volSpikes: string[] = []
  for (let i = 0; i < n; i++) {
    if (bars[i].volume > avgVol * 2.5) {
      volSpikes.push(
        `${pos(i)} ${(bars[i].volume / avgVol).toFixed(1)}倍均量 收${bars[i].close >= bars[i].open ? '阳' : '阴'}`,
      )
    }
  }
  const last = bars[n - 1]
  return `数据摘要（先看这里建立框架，再对照下方明细核实）：
- 范围最高 ${bars[hiI].high.toPrecision(6)} @${pos(hiI)}；最低 ${bars[loI].low.toPrecision(6)} @${pos(loI)}
- 最新收盘 ${last.close.toPrecision(6)}（距最高${(((last.close - bars[hiI].high) / bars[hiI].high) * 100).toFixed(1)}%，距最低+${(((last.close - bars[loI].low) / bars[loI].low) * 100).toFixed(1)}%）
- 摆动点序列（旧→新）：${pivotTxt || '无明显摆动点'}
- 异常放量K线：${volSpikes.slice(-8).join('；') || '无'}`
}

export function buildAnalysisMessages(
  lensPrompt: string,
  bars: Kline[],
  meta: {
    market: string
    symbol: string
    timeframe: string
    hidden: boolean
    fullRange?: boolean
    userAnnotations?: UserAnnLite[]
  },
): { role: 'system' | 'user'; content: string }[] {
  const dateRule = meta.hidden
    ? 'K线日期已被隐藏（盲测训练），引用某根K线时请用行号或"距最新第N根"表述。'
    : 'K线数据每行带真实日期时间，回复中引用K线时请直接用日期表述。'
  const taskScope = meta.fullRange
    ? `任务范围：用户明确指定了这段时间范围，要求【全程完整结构标注】——从数据起点到终点连续划分结构，每个区间/趋势段/阶段的关键事件都要标出，禁止只标最近一段而忽略前面的结构。标注上限16个。`
    : `任务范围：以判断当前结构和后市为主，标注聚焦对现在最有意义的关键位与事件。标注上限8个。`
  const sys = `${lensPrompt}

${dateRule}
${taskScope}
分析步骤要求：先用数据摘要里的摆动点建立结构框架，再对照K线明细验证；输出标注前逐个核对价位和行号与明细数据一致（价格必须落在该K线的高低范围附近）。
输出分两部分：
第一部分：中文分析正文（${meta.fullRange ? '按时间顺序分段讲解整个范围的结构演化，再落到当前' : '结构判读→关键价位→多空情景与概率→触发/作废条件'}）。
${ANNOTATION_FORMAT}`
  const rows = bars
    .map((b, i) => {
      const px = `${b.open.toPrecision(6)},${b.high.toPrecision(6)},${b.low.toPrecision(6)},${b.close.toPrecision(6)},${Math.round(b.volume)}`
      return meta.hidden ? `${i},${px}` : `${i},${fmtTs(b.timestamp)},${px}`
    })
    .join('\n')
  const header = meta.hidden ? '行号,开,高,低,收,量' : '行号,时间,开,高,低,收,量'
  // 用户已画标注 → 上下文（时间映射到最近的行号，方便AI标注时引用）
  const idxOf = (ts: number) => {
    let best = 0
    let diff = Infinity
    for (let i = 0; i < bars.length; i++) {
      const d = Math.abs(bars[i].timestamp - ts)
      if (d < diff) {
        diff = d
        best = i
      }
    }
    return best
  }
  let annBlock = ''
  const anns = (meta.userAnnotations ?? []).filter((a) => a.pts && a.pts.length > 0)
  if (anns.length > 0) {
    const lines = anns.map((a) => {
      const ptTexts = a.pts!.map((p) => {
        const pos = meta.hidden ? `行号${idxOf(p.ts)}` : `${fmtTs(p.ts)}(行号${idxOf(p.ts)})`
        return p.value != null ? `${pos} 价格${p.value.toPrecision(6)}` : pos
      })
      return `- ${a.label}：${ptTexts.join(' → ')}`
    })
    annBlock = `\n\n用户当前在图上画的标注（讨论他的判断时以此为准）：\n${lines.join('\n')}`
  }
  const user = `市场:${meta.market} 品种:${meta.symbol} 周期:${meta.timeframe}

${buildSummary(bars, meta.hidden)}

以下${bars.length}根K线明细（${header}），最后一行是最新一根：
${rows}${annBlock}
请按要求分析并输出标注指令。`
  return [
    { role: 'system', content: sys },
    { role: 'user', content: user },
  ]
}

/** 转成图表可直接创建的overlay规格（序号→时间戳在这里完成） */
export interface AiOverlaySpec {
  tool: string
  points: { timestamp: number; value?: number }[]
  extendData?: unknown
  label: string
  color?: string // 不填=默认AI青色
}

export function itemsToSpecs(items: AiAnnotationItem[], bars: Kline[]): AiOverlaySpec[] {
  const AI_COLOR = '#4dd0e1'
  const tsOf = (i: number) => bars[Math.max(0, Math.min(bars.length - 1, i))].timestamp
  const lastTs = bars[bars.length - 1].timestamp
  const specs: AiOverlaySpec[] = []
  for (const x of items) {
    if (x.type === 'hline' && x.price != null) {
      specs.push({
        tool: 'horizontalStraightLine',
        points: [{ timestamp: lastTs, value: x.price }],
        label: `AI·${x.label ?? '水平线'} ${x.price}`,
      })
    } else if (x.type === 'trendline' && x.p1 && x.p2) {
      specs.push({
        tool: 'segment',
        points: [
          { timestamp: tsOf(x.p1.i), value: x.p1.price },
          { timestamp: tsOf(x.p2.i), value: x.p2.price },
        ],
        label: `AI·${x.label ?? '趋势线'}`,
      })
    } else if (x.type === 'rect' && x.p1 && x.p2) {
      specs.push({
        tool: 'rect',
        points: [
          { timestamp: tsOf(x.p1.i), value: x.p1.price },
          { timestamp: tsOf(x.p2.i), value: x.p2.price },
        ],
        label: `AI·${x.label ?? '区域'}`,
      })
    } else if (x.type === 'mark' && x.i != null && x.price != null) {
      specs.push({
        tool: 'textMark',
        points: [{ timestamp: tsOf(x.i), value: x.price }],
        extendData: { text: x.text ?? '标记', color: AI_COLOR },
        label: `AI·${x.text ?? '标记'}`,
      })
    }
  }
  return specs
}

/** 从模型回复中拆出 分析正文 与 标注数组（JSON坏了就只返回正文） */
export function parseAnalysisReply(
  reply: string,
  bars: Kline[],
): { text: string; items: AiAnnotationItem[] } {
  const m = reply.match(/```json\s*([\s\S]*?)```/)
  let items: AiAnnotationItem[] = []
  if (m) {
    try {
      const arr = JSON.parse(m[1])
      if (Array.isArray(arr)) {
        const n = bars.length
        let lo = Infinity
        let hi = -Infinity
        for (const b of bars) {
          if (b.low < lo) lo = b.low
          if (b.high > hi) hi = b.high
        }
        const priceOk = (p: unknown): p is number =>
          typeof p === 'number' && isFinite(p) && p > lo * 0.3 && p < hi * 3
        const clampI = (i: unknown) =>
          Math.max(0, Math.min(n - 1, Math.round(typeof i === 'number' ? i : 0)))
        items = (arr as AiAnnotationItem[])
          .filter((x) => x && typeof x === 'object')
          .map((x) => ({
            ...x,
            i: x.i != null ? clampI(x.i) : undefined,
            p1: x.p1 ? { i: clampI(x.p1.i), price: x.p1.price } : undefined,
            p2: x.p2 ? { i: clampI(x.p2.i), price: x.p2.price } : undefined,
          }))
          .filter((x) => {
            if (x.type === 'hline') return priceOk(x.price)
            if (x.type === 'mark') return x.i != null && priceOk(x.price)
            if (x.type === 'trendline' || x.type === 'rect')
              return x.p1 != null && x.p2 != null && priceOk(x.p1.price) && priceOk(x.p2.price)
            return false
          })
          .slice(0, 20)
      }
    } catch {
      // JSON坏了 → 只保留正文
    }
  }
  const text = reply.replace(/```json[\s\S]*?```/g, '').trim()
  return { text, items }
}
