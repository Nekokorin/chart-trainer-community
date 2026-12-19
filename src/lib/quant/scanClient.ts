import { runScanSync, runWalkForwardSync, ScanRequest, ScanResult, WfRequest, WfResult } from './scan'

/**
 * 扫描/WF 的调用入口：优先起 Web Worker（不卡UI），Worker 不可用时降级主线程同步跑。
 */

export interface RunProgress {
  msg: string
  done: number
  total: number
}

type Job =
  | { kind: 'scan'; req: ScanRequest }
  | { kind: 'wf'; req: WfRequest }

function runInWorker<T>(job: Job, onProgress?: (p: RunProgress) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./scan.worker.ts', import.meta.url), { type: 'module' })
    } catch (e) {
      reject(e)
      return
    }
    worker.onmessage = (e) => {
      const m = e.data
      if (m.type === 'progress') onProgress?.({ msg: m.msg, done: m.done, total: m.total })
      else if (m.type === 'done') {
        worker.terminate()
        resolve(m.result as T)
      } else if (m.type === 'error') {
        worker.terminate()
        reject(new Error(m.message))
      }
    }
    worker.onerror = (e) => {
      worker.terminate()
      reject(new Error(e.message || 'Worker 异常'))
    }
    worker.postMessage(job)
  })
}

export async function runScan(req: ScanRequest, onProgress?: (p: RunProgress) => void): Promise<ScanResult> {
  try {
    return await runInWorker<ScanResult>({ kind: 'scan', req }, onProgress)
  } catch {
    // Worker起不来（老环境/打包异常）：主线程降级，功能不丢只是会卡一下
    return runScanSync(req, (done, total) => onProgress?.({ msg: '扫描中(主线程)', done, total }))
  }
}

export async function runWalkForward(req: WfRequest, onProgress?: (p: RunProgress) => void): Promise<WfResult> {
  try {
    return await runInWorker<WfResult>({ kind: 'wf', req }, onProgress)
  } catch {
    return runWalkForwardSync(req, (msg, done, total) => onProgress?.({ msg: `${msg}(主线程)`, done, total }))
  }
}
