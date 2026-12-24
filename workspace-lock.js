/**
 * Cross-process workspace lock shared by the Host RPC and CLI processes.
 *
 * Atomic mkdir is the mutual-exclusion primitive. A lock is only reclaimed
 * automatically when its owner process is provably gone (or when the owner
 * metadata was never written and the creation grace period expired). A live
 * but stalled process is never preempted, because it could resume and write.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { hostname as osHostname } from 'node:os'
import { join } from 'node:path'
import { sleep, writeJsonAtomic } from './atomic-write.js'
import { LibraryError } from './core.js'

const CONTROL_REL = '.dsh/novel-materials/.control'

export function controlDirectory(workspace) {
  return join(workspace, ...CONTROL_REL.split('/'))
}

export function lockDirectory(workspace) {
  return join(controlDirectory(workspace), 'lock')
}

function ownerFile(lockDir) {
  return join(lockDir, 'owner.json')
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

async function readOwner(lockDir) {
  try {
    const raw = await readFile(ownerFile(lockDir), 'utf8')
    const value = JSON.parse(raw)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

async function tryReclaim(workspace, lockDir, owner, options) {
  const host = options.hostname || osHostname()
  let reclaimable = false
  if (owner === null) {
    try {
      const info = await stat(lockDir)
      reclaimable = Date.now() - info.mtimeMs > options.ownerGraceMs
    } catch (error) {
      if (error?.code === 'ENOENT') return true
      throw error
    }
  } else if (owner.hostname === host) {
    reclaimable = !isProcessAlive(Number(owner.pid))
  }
  if (!reclaimable) return false
  const quarantine = join(controlDirectory(workspace), `stale-${randomUUID()}`)
  try {
    await rename(lockDir, quarantine)
  } catch (error) {
    if (error?.code === 'ENOENT') return true
    if (['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) return false
    throw error
  }
  await rm(quarantine, { recursive: true, force: true }).catch(() => undefined)
  return true
}

export async function acquireWorkspaceLock(workspace, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 20000
  const pollMs = Number.isFinite(options.pollMs) ? Math.max(5, options.pollMs) : 18
  const heartbeatMs = Number.isFinite(options.heartbeatMs) ? Math.max(100, options.heartbeatMs) : 1500
  const ownerGraceMs = Number.isFinite(options.ownerGraceMs) ? Math.max(50, options.ownerGraceMs) : 5000
  const host = options.hostname || osHostname()
  const control = controlDirectory(workspace)
  const lockDir = lockDirectory(workspace)
  const token = randomUUID()
  const started = Date.now()
  let waitedForLiveOwner = null
  await mkdir(control, { recursive: true })

  while (true) {
    try {
      await mkdir(lockDir)
      const owner = {
        token,
        pid: process.pid,
        hostname: host,
        acquiredAt: new Date().toISOString(),
        heartbeatAt: new Date().toISOString(),
        purpose: String(options.purpose || 'workspace transaction').slice(0, 160),
      }
      await writeJsonAtomic(ownerFile(lockDir), owner)
      let released = false
      let lastHeartbeatError = null
      let heartbeatBusy = false
      const heartbeat = setInterval(() => {
        if (released || heartbeatBusy) return
        heartbeatBusy = true
        readOwner(lockDir).then(current => {
          if (released || !current || current.token !== token) return
          return writeJsonAtomic(ownerFile(lockDir), { ...current, heartbeatAt: new Date().toISOString() })
        }).catch(error => {
          lastHeartbeatError = error
        }).finally(() => {
          heartbeatBusy = false
        })
      }, heartbeatMs)
      heartbeat.unref?.()
      return {
        token,
        owner,
        lockDir,
        get heartbeatError() { return lastHeartbeatError },
        async assertHeld() {
          const current = await readOwner(lockDir)
          if (!current || current.token !== token) {
            throw new LibraryError('lock-lost', '工作区写入锁已丢失，本次操作已停止；请重新尝试。')
          }
          if (lastHeartbeatError) throw new LibraryError('lock-heartbeat-failed', `写入锁心跳失败：${lastHeartbeatError.message || lastHeartbeatError}`)
        },
        async release() {
          if (released) return
          released = true
          clearInterval(heartbeat)
          try {
            const current = await readOwner(lockDir)
            if (current && current.token === token) await rm(lockDir, { recursive: true, force: true })
          } catch {
            // A lock whose owner metadata cannot be read is recovered later.
          }
        },
      }
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }

    const owner = await readOwner(lockDir)
    if (await tryReclaim(workspace, lockDir, owner, { ...options, hostname: host, ownerGraceMs })) continue
    if (owner && owner.hostname === host && isProcessAlive(Number(owner.pid))) waitedForLiveOwner = owner
    if (Date.now() - started >= timeoutMs) {
      const detail = waitedForLiveOwner
        ? `进程 ${waitedForLiveOwner.pid} 正持有锁（${waitedForLiveOwner.purpose || '写入'}）`
        : '另一个进程正持有锁'
      throw new LibraryError('workspace-busy', `工作区暂时被占用：${detail}。本次未写入，请稍后重试。`)
    }
    await sleep(pollMs + Math.floor(Math.random() * pollMs))
  }
}

export async function withWorkspaceLock(workspace, options, operation) {
  const lock = await acquireWorkspaceLock(workspace, options)
  try {
    return await operation(lock)
  } finally {
    await lock.release()
  }
}

export async function inspectWorkspaceLock(workspace) {
  const lockDir = lockDirectory(workspace)
  const owner = await readOwner(lockDir)
  if (!owner) return null
  return { ...owner, alive: owner.hostname === osHostname() ? isProcessAlive(Number(owner.pid)) : null }
}

/** Explicit operator-only recovery for a live but abandoned lock. */
export async function forceReleaseWorkspaceLock(workspace) {
  const lockDir = lockDirectory(workspace)
  const quarantine = join(controlDirectory(workspace), `forced-stale-${randomUUID()}`)
  try {
    await rename(lockDir, quarantine)
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
  await rm(quarantine, { recursive: true, force: true })
  return true
}
