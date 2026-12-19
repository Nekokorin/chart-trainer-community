import { ReactNode } from 'react'

/** 轻量Markdown渲染（AI回复/本地观点用）：支持 #标题 / **加粗** / `代码` / -与1.列表 /
 *  > 引用块 / | 表格 / --- 分隔线 / 段落。不引第三方库；未识别的语法原样显示。 */

function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = []
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let last = 0
  let m: RegExpExecArray | null
  let k = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    if (m[1] != null) parts.push(<b key={k++}>{m[1]}</b>)
    else parts.push(<code key={k++}>{m[2]}</code>)
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}

const isTableSep = (cells: string[]) => cells.every((c) => /^:?-+:?$/.test(c))

const splitCells = (line: string) =>
  line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((c) => c.trim())

export default function Md({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let quote: string[] | null = null
  let table: string[][] | null = null
  let key = 0

  const flushList = () => {
    if (!list) return
    const items = list.items.map((it, i) => <li key={i}>{renderInline(it)}</li>)
    blocks.push(list.ordered ? <ol key={key++}>{items}</ol> : <ul key={key++}>{items}</ul>)
    list = null
  }

  const flushQuote = () => {
    if (!quote) return
    blocks.push(
      <div key={key++} className="md-quote">
        {quote.map((q, i) => (
          <p key={i} className="md-p">
            {renderInline(q)}
          </p>
        ))}
      </div>,
    )
    quote = null
  }

  const flushTable = () => {
    if (!table || table.length === 0) {
      table = null
      return
    }
    const [head, ...rest] = table
    blocks.push(
      <table key={key++} className="md-table">
        <thead>
          <tr>
            {head.map((c, i) => (
              <th key={i}>{renderInline(c)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rest.map((row, ri) => (
            <tr key={ri}>
              {row.map((c, ci) => (
                <td key={ci}>{renderInline(c)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>,
    )
    table = null
  }

  const flushAll = () => {
    flushList()
    flushQuote()
    flushTable()
  }

  for (const raw of lines) {
    const trimmed = raw.trim()
    // 表格行
    if (trimmed.startsWith('|')) {
      flushList()
      flushQuote()
      const cells = splitCells(trimmed)
      if (!isTableSep(cells)) {
        if (!table) table = []
        table.push(cells)
      }
      continue
    }
    if (table) flushTable()

    if (trimmed === '') {
      flushAll()
      continue
    }
    // 分隔线
    if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed)) {
      flushAll()
      blocks.push(<hr key={key++} className="md-hr" />)
      continue
    }
    // 引用块
    const q = trimmed.match(/^>\s?(.*)$/)
    if (q) {
      flushList()
      if (!quote) quote = []
      if (q[1] !== '') quote.push(q[1])
      continue
    }
    if (quote) flushQuote()

    const h = trimmed.match(/^(#{1,4})\s+(.*)$/)
    if (h) {
      flushAll()
      const level = Math.min(4, h[1].length)
      blocks.push(
        <div key={key++} className={`md-h md-h${level}`}>
          {renderInline(h[2])}
        </div>,
      )
      continue
    }
    const ul = trimmed.match(/^[-*•]\s+(.*)$/)
    if (ul) {
      flushQuote()
      if (!list || list.ordered) {
        flushList()
        list = { ordered: false, items: [] }
      }
      list.items.push(ul[1])
      continue
    }
    const ol = trimmed.match(/^\d+[.、)]\s+(.*)$/)
    if (ol) {
      flushQuote()
      if (!list || !list.ordered) {
        flushList()
        list = { ordered: true, items: [] }
      }
      list.items.push(ol[1])
      continue
    }
    flushAll()
    blocks.push(
      <p key={key++} className="md-p">
        {renderInline(trimmed)}
      </p>,
    )
  }
  flushAll()
  return <div className="md-body">{blocks}</div>
}
