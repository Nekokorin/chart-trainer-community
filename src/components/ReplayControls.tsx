import type { AppMode } from '../App'

interface Props {
  mode: AppMode
  playing: boolean
  speed: number
  current: number
  total: number
  atEnd: boolean
  blind: boolean
  revealed: boolean
  lastBarTime: number | null
  onStart: () => void
  onCancelSelect: () => void
  onExit: () => void
  onRestart: () => void
  onTogglePlay: () => void
  onNext: () => void
  onCycleSpeed: () => void
  onReveal: () => void
  onNextBlind: () => void
}

const barTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export default function ReplayControls(props: Props) {
  if (props.mode === 'browse') {
    return (
      <footer className="workspace-chart-footer workspace-chart-footer-browse" aria-label="图表操作">
        <button type="button" className="workspace-chart-btn" onClick={props.onStart}>进入回放</button>
      </footer>
    )
  }

  if (props.mode === 'selecting') {
    return (
      <footer className="workspace-chart-footer" aria-label="选择回放起点">
        <span className="workspace-chart-replay-status">点选起始K线</span>
        <button type="button" className="workspace-chart-btn" onClick={props.onCancelSelect}>取消 <kbd>Esc</kbd></button>
      </footer>
    )
  }

  const status = props.atEnd ? '样本结束' : props.playing ? '播放中' : '已暂停'
  const barTime = (!props.blind || props.revealed) && props.lastBarTime !== null && Number.isFinite(props.lastBarTime)
    ? barTimeFormat.format(props.lastBarTime)
    : null

  return (
    <footer className="workspace-chart-footer" aria-label="回放控制">
      <div className="workspace-chart-replay-main">
        <span className="workspace-chart-replay-status" data-playing={props.playing && !props.atEnd}>{status}</span>
        <button type="button" className="workspace-chart-btn" onClick={props.onTogglePlay} disabled={props.atEnd}>
          {props.playing ? '暂停' : '播放'}
        </button>
        <button type="button" className="workspace-chart-btn" onClick={props.onNext} disabled={props.atEnd}
          title="按空格前进一根K线" aria-keyshortcuts="Space">
          下一根
        </button>
        <button type="button" className="workspace-chart-btn" onClick={props.onCycleSpeed}
          aria-label={'切换播放倍速，当前 ' + props.speed + ' 倍'}>
          倍速 ×{props.speed}
        </button>
        <button type="button" className="workspace-chart-btn" onClick={props.onRestart}>回到起点</button>
      </div>

      <div className="workspace-chart-progress">
        {props.total > 0 && <progress aria-label="K线回放进度" max={props.total} value={props.current} />}
        <span>{props.current} / {props.total} 根</span>
        {barTime && <span>{barTime}</span>}
      </div>

      <div className="workspace-chart-replay-more">
        {props.blind && !props.revealed && (
          <button type="button" className="workspace-chart-btn workspace-chart-primary" onClick={props.onReveal}>揭晓样本</button>
        )}
        {props.blind && (
          <button type="button" className="workspace-chart-btn" onClick={props.onNextBlind}>更换样本</button>
        )}
        <button type="button" className="workspace-chart-btn" onClick={props.onExit}>
          {props.blind ? '退出盲测' : '退出回放'}
        </button>
      </div>
    </footer>
  )
}
