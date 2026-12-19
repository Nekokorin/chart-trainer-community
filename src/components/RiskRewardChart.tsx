import { useEffect, useRef } from 'react'
import { Chart, dispose, init } from 'klinecharts'
import { Kline, guessPricePrecision } from '../lib/binance'
import { registerCustomOverlays } from '../lib/overlays'
import { cssVar } from '../lib/theme'

registerCustomOverlays()

interface Props {
  klines: Kline[]
  entry: number | null
  takeProfit: number | null
  stopLoss: number | null
  profit: number | null
  loss: number | null
}

const buildStyles = () => {
  const up = cssVar('--up')
  const down = cssVar('--down')
  const text1 = cssVar('--text-1')
  const text2 = cssVar('--text-2')
  const grid = cssVar('--chart-grid')
  const axis = cssVar('--bg-3')
  return {
    grid: {
      horizontal: { color: grid },
      vertical: { color: grid },
    },
    candle: {
      bar: {
        upColor: up,
        downColor: down,
        upBorderColor: up,
        downBorderColor: down,
        upWickColor: up,
        downWickColor: down,
      },
      priceMark: {
        high: { color: text2 },
        low: { color: text2 },
      },
      tooltip: { text: { color: text1 } },
    },
    xAxis: {
      axisLine: { color: axis },
      tickText: { color: text2 },
      tickLine: { color: axis },
    },
    yAxis: {
      axisLine: { color: axis },
      tickText: { color: text2 },
      tickLine: { color: axis },
    },
    crosshair: {
      horizontal: {
        line: { color: cssVar('--border-hi') },
        text: { backgroundColor: cssVar('--chart-label') },
      },
      vertical: {
        line: { color: cssVar('--border-hi') },
        text: { backgroundColor: cssVar('--chart-label') },
      },
    },
  }
}

const shortAmount = (value: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** 盈亏比计算器专用迷你K线：复用当前标的数据，输入价格变化时实时重画三条计划线。 */
export default function RiskRewardChart({ klines, entry, takeProfit, stopLoss, profit, loss }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<Chart | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = init(el)
    if (!chart) return
    chartRef.current = chart
    chart.setStyles(buildStyles())

    const onThemeChange = () => chartRef.current?.setStyles(buildStyles())
    window.addEventListener('ct-theme', onThemeChange)
    const resize = new ResizeObserver(() => chart.resize())
    resize.observe(el)
    return () => {
      resize.disconnect()
      window.removeEventListener('ct-theme', onThemeChange)
      dispose(el)
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const data = klines.slice(-180)
    chart.clearData()
    if (data.length > 0) {
      chart.setPriceVolumePrecision(guessPricePrecision(data[data.length - 1].close), 0)
      chart.applyNewData(data)
      chart.scrollToRealTime()
    }
  }, [klines])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.removeOverlay({ groupId: 'riskRewardCalc' } as never)
    const lines = [
      entry != null ? { price: entry, text: '开仓', color: '#d0d6e0' } : null,
      takeProfit != null
        ? { price: takeProfit, text: profit != null ? `止盈 +${shortAmount(profit)}` : '止盈', color: '#26a69a' }
        : null,
      stopLoss != null
        ? { price: stopLoss, text: loss != null ? `止损 -${shortAmount(loss)}` : '止损', color: '#ef5350' }
        : null,
    ].filter((line): line is { price: number; text: string; color: string } => line != null)

    for (const line of lines) {
      chart.createOverlay({
        name: 'planLine',
        groupId: 'riskRewardCalc',
        points: [{ value: line.price }],
        lock: true,
        extendData: {
          text: line.text,
          color: line.color,
          alpha: line.text === '开仓' ? 0.8 : 0.95,
          soft: true,
        },
      } as never)
    }
  }, [entry, takeProfit, stopLoss, profit, loss, klines])

  return <div className="rrc-chart-canvas" ref={containerRef} />
}
