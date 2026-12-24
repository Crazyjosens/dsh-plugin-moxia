/**
 * Persisted, cooperative deconstruction task state.
 *
 * The model still performs reading in the existing DSH session; this module
 * records stages, checkpoints, cancellation and honest reading coverage in
 * sources.json so work can resume after a failure instead of relying on an
 * in-memory queue that disappears with the process.
 */
import { LibraryError, isRecord, text } from './core.js'
import { withStoreTransaction } from './transaction-store.js'

const PHASES = new Set(['queued', 'preparing', 'analyzing', 'reading', 'generating', 'saving', 'cancelling', 'cancelled', 'failed', 'completed'])

function cleanCoverage(value) {
  if (typeof value === 'string') return { summary: value.trim().slice(0, 4000) }
  if (!isRecord(value)) return { summary: '' }
  return {
    summary: text(value.summary, 4000),
    closely: Array.isArray(value.closely) ? value.closely.map(item => text(String(item), 120)).filter(Boolean).slice(0, 200) : [],
    skimmed: Array.isArray(value.skimmed) ? value.skimmed.map(item => text(String(item), 120)).filter(Boolean).slice(0, 200) : [],
    notesPath: text(value.notesPath, 500),
    recordedAt: new Date().toISOString(),
  }
}

export function initialTaskState() {
  return {
    phase: 'queued',
    percent: 0,
    attempts: 0,
    cancelRequested: false,
    checkpoint: '',
    error: '',
    history: [],
  }
}

function pushHistory(task, action, detail = '') {
  if (!Array.isArray(task.history)) task.history = []
  task.history.push({ at: new Date().toISOString(), action, detail: String(detail).slice(0, 300) })
  if (task.history.length > 30) task.history = task.history.slice(-30)
}

/**
 * Update a source task atomically. `action` is start/progress/cancel/finish/fail.
 */
export async function updateTask(workspace, sourceId, action, options = {}) {
  const outcome = await withStoreTransaction(workspace, ({ sources }) => {
    const source = sources.sources.find(item => item.id === sourceId)
    if (!source) throw new LibraryError('not-found', `找不到来源记录：${sourceId}`)
    if (!isRecord(source.task)) source.task = initialTaskState()
    const task = source.task
    if (!Array.isArray(task.history)) task.history = []
    const now = new Date().toISOString()
    const setPhase = phase => {
      if (!PHASES.has(phase)) throw new LibraryError('invalid-task', `无效任务阶段：${phase}`)
      task.phase = phase
    }
    task.updatedAt = now
    if (action === 'start') {
      if (source.status === 'processing' && ['preparing', 'analyzing', 'reading', 'generating', 'saving'].includes(task.phase)) {
        throw new LibraryError('task-running', '这个来源已有拆解任务正在进行，不能同时重复启动。')
      }
      source.status = 'processing'
      source.error = ''
      task.attempts = (Number.isInteger(task.attempts) ? task.attempts : 0) + 1
      task.cancelRequested = false
      task.startedAt = now
      task.finishedAt = ''
      task.error = ''
      if (options.fresh) {
        task.percent = 0
        task.checkpoint = ''
        task.coverage = cleanCoverage('')
      }
      task.percent = Math.max(0, Math.min(99, Number.isFinite(options.percent) ? options.percent : (task.percent || 0)))
      setPhase(options.fresh ? 'preparing' : (task.phase === 'failed' || task.phase === 'cancelled' || task.phase === 'queued' ? 'preparing' : task.phase))
      pushHistory(task, 'start', `attempt ${task.attempts}`)
    } else if (action === 'progress') {
      if (source.status !== 'processing') throw new LibraryError('task-not-running', '拆解任务当前未在运行。')
      if (task.cancelRequested || task.phase === 'cancelling') {
        task.cancelRequested = true
        setPhase('cancelled')
        source.status = 'pending'
        task.finishedAt = now
        pushHistory(task, 'cancelled-before-progress', '')
        return { cancelled: true, task, source }
      }
      if (Number.isFinite(options.percent)) task.percent = Math.max(task.percent || 0, Math.min(99, options.percent))
      if (options.phase) setPhase(options.phase)
      if (typeof options.checkpoint === 'string' && options.checkpoint.trim() !== '') task.checkpoint = text(options.checkpoint, 2000)
      if (options.coverage !== undefined) task.coverage = cleanCoverage(options.coverage)
      pushHistory(task, 'progress', `${task.phase} ${task.percent}%`)
    } else if (action === 'cancel') {
      task.cancelRequested = true
      task.finishedAt = now
      if (source.status === 'processing') {
        source.status = 'pending'
        setPhase('cancelled')
        pushHistory(task, 'cancel', '')
      } else {
        setPhase('cancelled')
        pushHistory(task, 'cancel-idle', '')
      }
    } else if (action === 'finish') {
      if (task.cancelRequested && source.status !== 'processing') throw new LibraryError('task-cancelled', '任务已取消，不能标记完成。')
      if (source.status !== 'processing') throw new LibraryError('task-not-running', '只有运行中的任务可以完成。')
      source.status = 'done'
      source.processedAt = now
      source.error = ''
      task.cancelRequested = false
      task.percent = 100
      task.finishedAt = now
      task.error = ''
      setPhase('completed')
      if (options.coverage !== undefined) task.coverage = cleanCoverage(options.coverage)
      if (options.summary) task.summary = text(options.summary, 4000)
      source.readingCoverage = task.coverage || cleanCoverage('')
      pushHistory(task, 'finish', '')
    } else if (action === 'fail') {
      source.status = 'failed'
      source.error = text(options.error, 2000) || '拆解失败'
      task.error = source.error
      task.finishedAt = now
      setPhase('failed')
      pushHistory(task, 'fail', source.error)
    } else if (action === 'reset') {
      source.status = 'pending'
      source.error = ''
      task.error = ''
      task.cancelRequested = false
      task.finishedAt = ''
      task.percent = 0
      setPhase('queued')
      pushHistory(task, 'reset', '保留检查点，等待重新开始')
    } else {
      throw new LibraryError('invalid-task', '未知任务操作。')
    }
    // Keep top-level source updatedAt for existing UI list sorting.
    source.updatedAt = now
    return { cancelled: false, task, source }
  }, { kind: 'analysis-task', autoBackup: false, purpose: `analysis task ${action}` })
  return { ...outcome.result, library: outcome.library, sources: outcome.sources, revision: outcome.revision }
}
