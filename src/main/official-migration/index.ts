import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../shared/app-lifecycle/identity/product-identity'
import type {
  MigrationMode,
  MigrationModule,
  MigrationReceipt
} from '../../shared/official-migration'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../worker-threads/worker-thread-entry-path'
import { spawnWorkerThread } from '../worker-threads/worker-thread-spawn'
import type { createMigration } from './engine'
import {
  MigrationError,
  PENDING_FILE,
  RECEIPT_FILE,
  type MigrationJob,
  type MigrationReply,
  type MigrationRequest
} from './protocol'

export { migrationProblem, MigrationError } from './protocol'

async function hasFile(name: string): Promise<boolean> {
  try {
    await lstat(join(getCanonicalUserDataPath(), name))
    return true
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

function run<Request extends MigrationRequest>(request: Request) {
  type Value = ReturnType<ReturnType<typeof createMigration>[Request['method']]>
  return new Promise<Value>((resolve, reject) => {
    const entry = resolveWorkerThreadEntryPath(
      currentWorkerEntryLayout(__dirname),
      'official-migration-worker-entry.js'
    )
    const worker = spawnWorkerThread(entry, {
      name: 'orca-official-migration',
      execArgv: [],
      workerData: {
        roots: {
          source: join(getAppEnvironment().getPath('appData'), 'Orca'),
          target: getCanonicalUserDataPath(),
          shared: join(homedir(), '.orca')
        },
        request
      } satisfies MigrationJob
    })
    let reply: MigrationReply<Value> | undefined
    worker.once('message', (message: MigrationReply<Value>) => {
      reply = message
    })
    worker.once('error', reject)
    // Do not admit the profile or relaunch while the worker can still hold file handles.
    worker.once('exit', (code) => {
      if (code !== 0 || !reply) {
        reject(new Error(`Official migration worker exited without completion (${code})`))
      } else if (!reply.ok) {
        reject(new MigrationError(reply.problem, reply.message))
      } else {
        resolve(reply.value)
      }
    })
  })
}

let unsavedReceipt: MigrationReceipt | undefined

export function officialMigration() {
  if (IS_OFFICIAL_ORCA_DISTRIBUTION) {
    throw new Error('Migration is available only in MyOrca')
  }
  return {
    status: () => run({ method: 'status' }),
    readReceipt: async () =>
      unsavedReceipt ?? ((await hasFile(RECEIPT_FILE)) ? run({ method: 'readReceipt' }) : null),
    queueMigration: (modules: MigrationModule[], mode?: MigrationMode) =>
      run({ method: 'queueMigration', modules, mode }),
    queueRestore: (backupId: string) => run({ method: 'queueRestore', backupId }),
    cancelPending: () => run({ method: 'cancelPending' }),
    clearReceipt: async () => {
      if (unsavedReceipt) {
        unsavedReceipt = undefined
        return
      }
      await run({ method: 'clearReceipt' })
    }
  }
}

export async function applyPendingOfficialMigration(
  releaseAdmission: () => void
): Promise<boolean> {
  if (IS_OFFICIAL_ORCA_DISTRIBUTION || !(await hasFile(PENDING_FILE))) {
    return false
  }
  releaseAdmission()
  unsavedReceipt = await run({ method: 'applyPending' })
  return true
}
