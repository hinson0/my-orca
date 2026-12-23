import { existsSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import type {
  MigrationModule,
  MigrationReceipt,
  MigrationStatus
} from '../../shared/official-migration'
import { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
import { syncDirectoryDurablySync } from '../filesystem/durable-file-write'
import { OfficialOrcaRunningError, RECEIPT_FILE } from './protocol'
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
      throw new Error('Official Orca data folder not found')
    }
    directory(shared)
    if (running()) {
      throw new OfficialOrcaRunningError()
    }
  }
  function queue(modules: MigrationModule[], backup?: string) {
    checkRoots()
    if (existsSync(tx.pending)) {
      throw new Error('Migration already queued')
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
    const result: MigrationReceipt = { action, modules, success: false, signInRequired: [] }
    try {
      if (intent.applying) {
        throw new Error('Migration interrupted. Original data restored.')
      }
      if (action === 'migrate') {
        checkSource()
      } else if (!backup || backup === id) {
        throw new Error('Invalid migration backup')
      }
      const manifest = backup ? tx.load(backup, 'restore') : null
      if (manifest && manifest.modules.join() !== modules.join()) {
        throw new Error('Backup modules have changed')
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
          throw new Error('No matching Orca data found')
        }
        result.signInRequired = [
          'Orca Cloud',
          'Browser cookies and passwords',
          'Keychain credentials'
        ]
      }
      tx.publish(intent, names, backup ? undefined : checkSource)
      if (!backup) {
        checkSource()
      }
      result.success = true
      save(receipt, result)
      cancelPending()
    } catch (error) {
      if (intent.applying) {
        tx.rollback(intent)
      }
      result.success = false
      result.signInRequired = []
      result.error = error instanceof Error ? error.message : String(error)
      save(receipt, result)
      cancelPending()
      if (owned) {
        rmSync(root, { recursive: true, force: true })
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
    return existsSync(receipt) ? receiptSchema.parse(readJson(receipt)) : null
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
        latestBackup: latest ? { createdAt: latest.createdAt, modules: latest.modules } : null,
        receipt: readReceipt()
      }
    },
    queueMigration(modules: MigrationModule[]) {
      queue(modules)
    },
    queueRestore() {
      const latest = tx.latest()
      if (!latest) {
        throw new Error('No complete migration backup available')
      }
      tx.load(latest.id, 'restore')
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
