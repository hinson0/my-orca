import { readFileSync, readlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcessSync } from '@orca/process-host'
import { getRuntimeMetadataPath } from '../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import {
  hasErrorCode,
  inspectProcessSignal
} from '../daemon/endpoint/identity/daemon-process-inspection'
import { START_TIME_TOLERANCE_MS } from '../daemon/endpoint/identity/daemon-process-start-time'
import { ORCAD_LOCK_FILE_NAME } from '../orcad/instance-lock/orcad-instance-lock'
import { readLockEntry } from '../orcad/instance-lock/orcad-instance-lock-reclaim'
import { parseOrcadInstanceLockRecord } from '../orcad/instance-lock/orcad-instance-lock-record'
import {
  compareOrcadProcessIdentity,
  readOrcadProcessStartedAtMs
} from '../orcad/instance-lock/orcad-process-start-time'

function livePid(pid: number): boolean {
  return (
    Number.isSafeInteger(pid) &&
    pid > 0 &&
    pid !== process.pid &&
    inspectProcessSignal(pid) !== 'missing'
  )
}

function hasLiveOwner(path: string): boolean {
  const entry = readLockEntry(path)
  if (entry.state !== 'present') {
    return entry.state === 'unreadable'
  }
  const lock = parseOrcadInstanceLockRecord(entry.record)
  if (lock) {
    return livePid(lock.pid) && compareOrcadProcessIdentity(lock.pid, lock) !== 'differs'
  }

  // Older desktop versions publish runtime metadata even without the shared profile lock.
  let record: { pid: number; startedAt?: number } | null
  try {
    record = JSON.parse(entry.record)
  } catch {
    return true
  }
  if (!record || !livePid(record.pid)) {
    return false
  }
  const started = readOrcadProcessStartedAtMs(record.pid)
  return (
    typeof record.startedAt !== 'number' ||
    started === null ||
    started <= record.startedAt + START_TIME_TOLERANCE_MS
  )
}

function readSingletonLink(path: string): string | null {
  try {
    return readlinkSync(path)
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT') || hasErrorCode(error, 'EINVAL')) {
      return null
    }
    throw error
  }
}

function hasLiveSingleton(source: string): boolean {
  const lock = readSingletonLink(join(source, 'SingletonLock'))
  if (lock && livePid(Number(/-(\d+)$/.exec(lock)?.[1]))) {
    return true
  }
  if (process.platform === 'linux') {
    const link = readSingletonLink(join(source, 'SingletonSocket'))
    if (link) {
      // A dead process can leave the socket file behind. Check the kernel without connecting.
      const socket = resolve(source, link)
      return readFileSync('/proc/net/unix', 'utf8')
        .split('\n')
        .some((line) => line.endsWith(` ${socket}`))
    }
  }
  return false
}

export function isOfficialOrcaRunning(source: string): boolean {
  if (
    hasLiveOwner(join(source, ORCAD_LOCK_FILE_NAME)) ||
    hasLiveOwner(getRuntimeMetadataPath(source))
  ) {
    return true
  }
  // Both distributions ship the same executable name on Windows and Linux.
  if (process.platform !== 'win32' && hasLiveSingleton(source)) {
    return true
  }
  if (process.platform !== 'darwin') {
    return false
  }
  const result = runProcessSync({
    program: '/usr/bin/lsappinfo',
    args: ['find', '-bundleid', 'com.stablyai.orca'],
    timeoutMs: 1_000
  })
  if (result.code !== 0) {
    throw new Error('Could not check whether official Orca is running')
  }
  return result.stdout.trim().length > 0
}
