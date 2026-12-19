import { useEffect, useState } from 'react'
import type {JournalEntry} from '../lib/journal'
import StatsView from './StatsView'
import { REVIEW_EXCLUSION_NOTE } from '../lib/realReviewPolicy'
import RealReviewDashboard from './RealReviewDashboard'
import ReviewPositionsView from './ReviewPositionsView'
import './RealReview.css'

interface Props {
  /** 跳K线复盘（标注开/加/减/平成交链） */
  onViewTrade: (entry: JournalEntry, filtered?: JournalEntry[]) => void
  initialTradeId?: string
  /** 笔记联动（与统计页一致：🔗跳笔记 / 📝写复盘） */
  noteLinks: Record<string, string>
  onWriteNote: (entry: JournalEntry) => void
  onOpenNote: (noteId: string) => void
  onClose: () => void
}

export default function RealReviewView({
  onViewTrade,
  noteLinks,
  onWriteNote,
  onOpenNote,
  onClose,
  initialTradeId,
}: Props) {
  // 已有记录时先打开概况，从图表返回时回到逐笔交易。
  const [tab, setTab] = useState<'overview' | 'positions' | 'review' | 'import'>(() =>
    initialTradeId ? 'review' : 'overview',
  )

  useEffect(() => {
    if (initialTradeId) setTab('review')
  }, [initialTradeId])

  const revision = 0
  return (
    <div className="stats-view ws-review">
      <div className="sv-head ws-records-heading">
        <h2 className="sv-title">实盘复盘</h2>
        <div className="sv-actions">
          <button className="sv-close" onClick={onClose}>
            返回看盘
          </button>
        </div>
      </div>

      <nav className="sv-source ws-review-tabs" aria-label="实盘复盘视图">
        {([
          ['overview', '账户概况'],
          ['positions', '当前持仓'],
          ['review', '交易明细'],
          ['import', '导入持仓'],
        ] as const).map(([value, label]) => (
          <button key={value} className={tab === value ? 'chip active' : 'chip'} aria-pressed={tab === value} onClick={() => setTab(value)}>
            {label}
          </button>
        ))}
      </nav>

      <div className="rr-exclusion-note">{REVIEW_EXCLUSION_NOTE}</div>
      {tab === 'overview' && <RealReviewDashboard revision={revision} />}
      {tab === 'positions' && <ReviewPositionsView revision={revision} onOpenSync={()=>setTab('import')} />}

      {tab === 'review' && (
        <StatsView
          revision={revision}
          source="real"
          embedded
          entries={[]}
          onEntriesChange={() => {}}
          onViewTrade={onViewTrade}
          initialTradeId={initialTradeId}
          noteLinks={noteLinks}
          onWriteNote={onWriteNote}
          onOpenNote={onOpenNote}
          onClose={() => {}}
        />
      )}

      {tab === 'import' && (
        <div className="rr-body">
          <p>在此处导入持仓快照。已平仓交易请在「复盘 → 计划核对」中导入 CSV 或 JSON 文件。</p>
          <ReviewPositionsView importOnly revision={revision}/>
        </div>
      )}
    </div>
  )
}
