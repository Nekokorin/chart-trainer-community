/// <reference lib="webworker" />
import { runScanSync, runWalkForwardSync, ScanRequest, WfRequest } from './scan'

/**
 * 参数扫描/walk-forward 的 Web Worker：纯计算在此线程跑，主线程UI不卡。
 * 消息协议：{ kind:'scan', req } | { kind:'wf', req } →
 *   进度 { type:'progress', msg, done, total } → 结果 { type:'done', result } | { type:'error', message }
 */

type InMsg = { kind: 'scan'; req: ScanRequest } | { kind: 'wf'; req: WfRequest }

self.onmessage = (e: MessageEvent<InMsg>) => {
  const msg = e.data
  try {
    if (msg.kind === 'scan') {
      const result = runScanSync(msg.req, (done, total) => {
        self.postMessage({ type: 'progress', msg: '扫描中', done, total })
      })
      self.postMessage({ type: 'done', result })
    } else {
      const result = runWalkForwardSync(msg.req, (m, done, total) => {
        self.postMessage({ type: 'progress', msg: m, done, total })
      })
      self.postMessage({ type: 'done', result })
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
