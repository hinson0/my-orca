import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import {
  MIGRATION_CREDENTIALS,
  type MigrationModule,
  type MigrationReceipt,
  type MigrationStatus
} from '../../shared/official-migration'
import { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
import { syncDirectoryDurablySync } from '../filesystem/durable-file-write'
import {
  MigrationError,
  migrationProblem,
  OfficialOrcaRunningError,
  RECEIPT_FILE
} from './protocol'
import { stageFiles } from './files'
import {
  directory,
  intentSchema,
  newBackupId,
  readJson,
  receiptSchema,
  save,
  transactions,
  type Intent
} from './transaction'

export type MigrationRoots = { source: string; target: string; shared: string }

export { OfficialOrcaRunningError } from './protocol'

export function createMigration(roots: MigrationRoots & { running: () => boolean }) {
  const { target, source, shared, running } = roots
  const tx = transactions(target)
  const receipt = join(target, RECEIPT_FILE)
  function checkRoots() {
    const destination = realpathSync(target).toLowerCase() + sep
    for (const root of [source, shared]) {
      const origin = (existsSync(root) ? realpathSync(root) : root).toLowerCase() + sep
      if (destination.startsWith(origin) || origin.startsWith(destination)) {
        throw new Error('Migration requires isolated data folders')
      }
    }
  }
  function checkSource() {
    if (!directory(source)) {
      throw new MigrationError({ reason: 'source' }, 'Official Orca data folder not found')
    }
    directory(shared)
    if (running()) {
      throw new OfficialOrcaRunningError()
    }
  }
  function queue(modules: MigrationModule[], backup?: string) {
    checkRoots()
    if (existsSync(tx.pending)) {
      throw new MigrationError({ reason: 'queued' }, 'Migration already queued')
    }
    const intent = intentSchema.parse({
      action: backup ? 'restore' : 'migrate',
      id: newBackupId(),
      modules,
      backup
    })
    if (!backup) {
      checkSource()
    }
    if (lstatSync(receipt, { throwIfNoEntry: false })?.isFile()) {
      rmSync(receipt)
    }
    save(tx.pending, intent)
  }
  function cancelPending() {
    rmSync(tx.pending, { force: true })
    syncDirectoryDurablySync(target)
  }
  function apply(intent: Intent) {
    const { action, modules, id, backup } = intent
    const { root, stage, old } = tx.paths(id)
    let owned = intent.applying
    const result: MigrationReceipt = { action, modules, success: false, signInHints: [] }
    try {
      if (intent.applying || directory(root)) {
        throw new MigrationError(
          { reason: 'interrupted' },
          'Migration interrupted. Original data restored.'
        )
      }
      if (action === 'migrate') {
        checkSource()
      } else if (!backup || backup === id) {
        throw new MigrationError({ reason: 'backup' }, 'Invalid migration backup')
      }
      const manifest = backup ? tx.load(backup, 'restore') : null
      if (manifest && manifest.modules.join() !== modules.join()) {
        throw new MigrationError({ reason: 'backup' }, 'Backup modules have changed')
      }
      mkdirSync(dirname(root), { recursive: true, mode: 0o700 })
      mkdirSync(root, { mode: 0o700 })
      owned = true
      mkdirSync(stage, { mode: 0o700 })
      mkdirSync(old, { mode: 0o700 })
      const from = backup ? { ...roots, source: tx.paths(backup).old } : roots
      const names = stageFiles(
        from,
        stage,
        modules,
        manifest?.files.map((file) => file.name)
      )
      if (!backup) {
        if (!names.some((name) => existsSync(join(stage, name)))) {
          throw new MigrationError({ reason: 'source' }, 'No matching Orca data found')
        }
        result.signInHints = [...MIGRATION_CREDENTIALS]
      }
      tx.publish(intent, names, backup ? undefined : checkSource)
      if (!backup) {
        checkSource()
      }
      result.success = true
      save(receipt, result)
      cancelPending()
    } catch (error) {
      // Staging is disposable even after an interrupted launch. Keep the rollback journal until pending is cleared.
      try {
        rmSync(stage, { recursive: true, force: true })
      } catch (cleanupError) {
        console.warn('[migration] Could not free staging space', cleanupError)
      }
      if (intent.applying) {
        tx.rollback(intent)
      }
      result.success = false
      result.signInHints = []
      result.problem = migrationProblem(error, backup && !owned ? 'backup' : 'storage')
      result.error = error instanceof Error ? error.message : String(error)
      try {
        save(receipt, result)
      } catch (receiptError) {
        console.error('[migration] Could not record failure after rollback', error, receiptError)
      }
      cancelPending()
      if (owned) {
        try {
          rmSync(root, { recursive: true, force: true })
        } catch (cleanupError) {
          console.warn('[migration] Could not remove failed transaction', cleanupError)
        }
      }
      return
    }
    try {
      rmSync(backup ? root : stage, { recursive: true, force: true })
      tx.prune()
    } catch (error) {
      console.warn('[migration] Could not prune previous backups', error)
    }
  }
  function readReceipt(): MigrationReceipt | null {
    return lstatSync(receipt, { throwIfNoEntry: false })?.isFile()
      ? receiptSchema.parse(readJson(receipt))
      : null
  }
  return {
    readReceipt,
    status(): MigrationStatus {
      const detected = directory(source)
      const latest = tx.latest()
      return {
        sourcePath: source,
        detected,
        running: detected && running(),
        latestBackup: latest,
        receipt: readReceipt()
      }
    },
    queueMigration(modules: MigrationModule[]) {
      queue(modules)
    },
    queueRestore(backupId: string) {
      const latest = tx.latest()
      if (!latest || latest.id !== backupId) {
        throw new MigrationError(
          { reason: 'backup' },
          'Backup changed. Refresh and confirm the latest backup.'
        )
      }
      queue(latest.modules, latest.id)
    },
    clearReceipt() {
      checkRoots()
      rmSync(receipt, { force: true })
    },
    cancelPending,
    applyPending() {
      if (!existsSync(tx.pending)) {
        return
      }
      checkRoots()
      const intent = intentSchema.parse(readJson(tx.pending))
      const owner = acquireProfileStateMaintenance(target)
      try {
        apply(intent)
      } finally {
        owner.release()
      }
    }
  }
}
