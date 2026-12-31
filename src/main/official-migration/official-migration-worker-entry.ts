import { errorMessage } from '#shared/errors/error-message'
import { parentPort, workerData } from 'node:worker_threads'
import { runProcessSync } from '@orca/process-host'
import { installWorkerSendLedger } from '../worker-threads/worker-send-ledger'
import { createMigration } from './engine'
import { hasOfficialOrcaLock } from './official-orca-running'
import {
  MigrationError,
  migrationProblem,
  type MigrationJob,
  type MigrationReply
} from './protocol'

installWorkerSendLedger('orca-official-migration')

function isOfficialOrcaRunning(source: string): boolean {
  if (hasOfficialOrcaLock(source)) {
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
    throw new MigrationError(
      { reason: 'status', detail: 'lsappinfo' },
      'Could not check whether official Orca is running'
    )
  }
  return result.stdout.trim().length > 0
}

function execute({ roots, request }: MigrationJob) {
  const migration = createMigration({
    ...roots,
    running: () => isOfficialOrcaRunning(roots.source)
  })
  switch (request.method) {
    case 'queueMigration':
      return migration.queueMigration(request.modules, request.mode)
    case 'queueRestore':
      return migration.queueRestore(request.backupId)
    case 'applyPending':
    case 'cancelPending':
    case 'clearReceipt':
    case 'readReceipt':
    case 'status':
      return migration[request.method]()
  }
}

if (!parentPort) {
  throw new Error('Official migration requires a worker thread')
}
try {
  parentPort.postMessage({ ok: true, value: execute(workerData) } satisfies MigrationReply<
    ReturnType<typeof execute>
  >)
} catch (error) {
  parentPort.postMessage({
    ok: false,
    problem: migrationProblem(error, 'storage'),
    message: errorMessage(error)
  } satisfies MigrationReply<never>)
}
