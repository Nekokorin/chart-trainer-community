/** 学习系统预置大纲：威科夫 / SMC / PA 三棵知识树。
 *  首次打开时自动种入（仅当目录树为空且从未种过）；也可用「＋ 预置大纲」按钮手动补齐缺失体系。
 *  讲义正文不预置——由知识点详情页的「AI生成讲义」按需生成后编辑。 */

import { LearnStatus, LearnSystem, newLearnId } from './learn'

interface PresetSystem {
  name: string
  chapters: { name: string; points: string[] }[]
}

const PRESETS: PresetSystem[] = [
  {
    name: '威科夫',
    chapters: [
      {
        name: '市场逻辑与三大定律',
        points: ['供求定律', '因果定律', '努力与结果定律', '复合人假说'],
      },
      {
        name: '四大周期与阶段分析',
        points: ['吸筹-上涨-派发-下跌循环', '交易区间与Phase A-E', '背景与时机：区间内外的操作差异'],
      },
      {
        name: '吸筹阶段事件',
        points: [
          'PS 初步支撑',
          'SC 恐慌抛售',
          'AR 自动反弹',
          'ST 二次测试',
          'Spring 弹簧与Test',
          'SOS 强势信号',
          'LPS 最后支撑点',
          'JAC 跳过小溪（Creek）',
        ],
      },
      {
        name: '派发阶段事件',
        points: [
          'PSY 初步供应',
          'BC 抢购高潮',
          'AR 自动回落',
          'ST 二次测试（派发）',
          'UT 上冲回落',
          'UTAD 派发末端上冲',
          'SOW 弱势信号',
          'LPSY 最后供应点',
        ],
      },
      {
        name: '量价分析',
        points: ['努力与结果背离', '缩量测试', '高潮量与停止行为', '关键K线的量价解读', '上涨不需要成交量'],
      },
      {
        name: '趋势分析与特性改变',
        points: ['趋势通道与高低点结构', '50%回撤原则', '特性改变（CHoCH）的识别', '区间破位定强弱', 'BU回踩确认与时长'],
      },
      {
        name: '实战应用',
        points: ['点数图与目标测算', '相对强弱选标的', '多周期背景嵌套', '止损与仓位安排'],
      },
    ],
  },
  {
    name: 'SMC',
    chapters: [
      {
        name: '核心理念',
        points: ['聪明钱逻辑与散户陷阱', '机构订单流', 'SMC与威科夫的对应关系'],
      },
      {
        name: '市场结构',
        points: ['HH-HL-LH-LL 结构', 'BOS 结构突破', 'CHoCH 结构转变', '内部结构与摆动结构', '多周期结构嵌套'],
      },
      {
        name: '流动性',
        points: [
          '流动性的本质（止损簇）',
          'BSL 买方流动性 / SSL 卖方流动性',
          '等高等低（EQH / EQL）',
          '流动性猎取（Sweep / Grab）',
          '诱导（Inducement）',
        ],
      },
      {
        name: 'POI 兴趣区',
        points: [
          '订单块 OB',
          '失衡 FVG',
          '断裂块 Breaker',
          '缓解块 Mitigation',
          '溢价与折价区（Premium / Discount）',
          'OTE 最优入场区',
        ],
      },
      {
        name: '入场模型',
        points: ['结构确认入场', '流动性猎取后反转', 'FVG 回补入场', '多周期自上而下流程'],
      },
      {
        name: '风险管理与执行',
        points: ['止损位设定逻辑', '部分止盈与移动止损', '什么行情不交易'],
      },
    ],
  },
  {
    name: 'PA 裸K',
    chapters: [
      {
        name: '市场结构基础',
        points: ['趋势与震荡识别', '摆动高点与摆动低点', '趋势线与通道', '支撑阻力位画法'],
      },
      {
        name: '关键K线形态',
        points: ['Pin Bar', '吞没形态', '内包K线（Inside Bar）', 'K线收盘位置解读'],
      },
      {
        name: '经典形态',
        points: ['双顶双底', '头肩形态', '三角形收敛', '旗形与中继形态', '区间震荡形态'],
      },
      {
        name: '关键价位交易',
        points: ['支撑阻力互换（SR Flip）', '整数关口与前高前低', '假突破', '突破回踩'],
      },
      {
        name: '趋势交易',
        points: ['顺势回调入场', '趋势衰竭信号', '均线辅助判断', '多周期共振'],
      },
      {
        name: '交易执行',
        points: ['盈亏比与止损摆放', '入场触发条件', '观望条件与过滤'],
      },
    ],
  },
]

export const PRESET_NAMES = PRESETS.map((p) => p.name)

/** 生成一套预置体系（每次调用生成新id） */
export function buildPresetSystems(names?: string[]): LearnSystem[] {
  return PRESETS.filter((p) => !names || names.includes(p.name)).map((p) => ({
    id: newLearnId(),
    name: p.name,
    chapters: p.chapters.map((c) => ({
      id: newLearnId(),
      name: c.name,
      points: c.points.map((name) => ({ id: newLearnId(), name, status: 'todo' as LearnStatus, note: '' })),
    })),
  }))
}
