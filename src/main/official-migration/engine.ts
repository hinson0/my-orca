import { removeTreeKeepingLinkTargetsSync } from '#shared/file-write/windows-transient-lock-removal'
import { errorMessage } from '#shared/errors/error-message'
import { lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import {
  MIGRATION_CREDENTIALS,
  type MigrationMode,
  type MigrationModule,
  type MigrationReceipt,
  type MigrationStatus
} from '#shared/official-migration'
import { readPendingProfileProjectMoveIntents } from '../orca-profiles/project-transfer/profile-project-move-record'
import { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
import { syncDirectoryDurablySync } from '../filesystem/durable-file-write'
import {
  MigrationError,
  migrationProblem,
  OfficialOrcaRunningError,
  RECEIPT_FILE
} from './protocol'
import { intentSchema, receiptSchema, type Intent } from './schemas'
import { stageFiles } from './files'
import { directoryExists as directory } from './path-relocation'
import { newBackupId, readJson, save, transactions } from './transaction'

export type MigrationRoots = { source: string; target: string; shared: string }

export { OfficialOrcaRunningError } from './protocol'

export function createMigration(roots: MigrationRoots & { running: () => boolean }) {
  const { target, source, shared, running } = roots
  const tx = transactions(target)
  const receipt = join(target, RECEIPT_FILE)
  function checkRoots() {
    const destination = realpathSync(target).toLowerCase() + sep
    for (const root of [source, shared]) {
      const origin =
        (lstatSync(root, { throwIfNoEntry: false }) ? realpathSync(root) : root).toLowerCase() + sep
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
  function queue(modules: MigrationModule[], mode: MigrationMode, backup?: string) {
    checkRoots()
    if (lstatSync(tx.pending, { throwIfNoEntry: false })) {
      throw new MigrationError({ reason: 'queued' }, 'Migration already queued')
    }
    const intent = intentSchema.parse({
      action: backup ? 'restore' : 'migrate',
      id: newBackupId(),
      mode,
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
  function apply(intent: Intent): MigrationReceipt | undefined {
    const { mode, action, modules, id, backup } = intent
    const { root, stage, old } = tx.paths(id)
    let owned = intent.applying
    try {
      if (intent.applying || directory(root)) {
        throw new MigrationError(
          { reason: 'interrupted' },
          'Migration interrupted. Original data restored.'
        )
      }
      if (
        modules.some((module) => module !== 'sessions') &&
        readPendingProfileProjectMoveIntents(target).length
      ) {
        throw new MigrationError(
          { reason: 'profile', detail: 'profile-move-intents' },
          'Pending cross-profile move'
        )
      }
      if (action === 'migrate') {
        checkSource()
      }
      const manifest = backup ? tx.load(backup, 'restore') : null
      if (manifest && (manifest.mode !== mode || manifest.modules.join() !== modules.join())) {
        throw new MigrationError({ reason: 'backup' }, 'Backup modules have changed')
      }
      mkdirSync(dirname(root), { recursive: true, mode: 0o700 })
      mkdirSync(root, { mode: 0o700 })
      owned = true
      mkdirSync(stage, { mode: 0o700 })
      mkdirSync(old, { mode: 0o700 })
      const from = backup ? { ...roots, source: tx.paths(backup).old } : roots
      const { names, addedProfiles, foundSource } = stageFiles(
        from,
        stage,
        modules,
        mode,
        manifest?.files.map((file) => file.name),
        manifest?.addedProfiles
      )
      if (
        !backup &&
        (!foundSource ||
          !names.some((name) => lstatSync(join(stage, name), { throwIfNoEntry: false })))
      ) {
        throw new MigrationError({ reason: 'source' }, 'No matching Orca data found')
      }
      tx.publish(intent, names, addedProfiles, backup ? undefined : checkSource)
      if (!backup) {
        checkSource()
      }
      save(receipt, {
        action,
        mode,
        modules,
        success: true,
        signInHints: backup ? [] : [...MIGRATION_CREDENTIALS]
      } satisfies MigrationReceipt)
      cancelPending()
    } catch (error) {
      // Staging is disposable even after an interrupted launch. Keep the rollback journal until pending is cleared.
      try {
        removeTreeKeepingLinkTargetsSync(stage)
      } catch (cleanupError) {
        console.warn('[migration] Could not free staging space', cleanupError)
      }
      if (intent.applying) {
        tx.rollback(intent)
      }
      const result: MigrationReceipt = {
        action,
        mode,
        modules,
        success: false,
        signInHints: [],
        problem: migrationProblem(error, backup && !owned ? 'backup' : 'storage'),
        error: errorMessage(error)
      }
      console.error('[migration] Transaction failed', id, error)
      let unsavedReceipt: MigrationReceipt | undefined
      try {
        save(receipt, result)
      } catch (receiptError) {
        unsavedReceipt = result
        console.error('[migration] Could not record failure after rollback', error, receiptError)
      }
      cancelPending()
      if (owned) {
        try {
          removeTreeKeepingLinkTargetsSync(root)
        } catch (cleanupError) {
          console.warn('[migration] Could not remove failed transaction', cleanupError)
        }
      }
      return unsavedReceipt
    }
    try {
      removeTreeKeepingLinkTargetsSync(backup ? root : stage)
      tx.prune()
    } catch (error) {
      console.warn('[migration] Could not prune previous backups', error)
    }
    return undefined
  }
  function readReceipt(): MigrationReceipt | null {
    return lstatSync(receipt, { throwIfNoEntry: false })?.isFile()
      ? receiptSchema.parse(readJson(receipt))
      : null
  }
  return {
    readReceipt,
    status(): MigrationStatus {
      const status: MigrationStatus = {
        sourcePath: source,
        detected: false,
        running: false,
        latestBackup: tx.latest(),
        receipt: null
      }
      try {
        status.detected = directory(source)
        status.running = status.detected && running()
      } catch (error) {
        console.warn('[migration] Source probe failed', error)
        status.sourceProblem = migrationProblem(error, 'status')
      }
      try {
        status.receipt = readReceipt()
      } catch (error) {
        console.warn('[migration] Receipt unreadable', error)
      }
      return status
    },
    queueMigration(modules: MigrationModule[], mode: MigrationMode = 'merge') {
      queue(modules, mode)
    },
    queueRestore(backupId: string) {
      const latest = tx.latest()
      if (!latest || latest.id !== backupId) {
        throw new MigrationError(
          { reason: 'backup' },
          'Backup changed. Refresh and confirm the latest backup.'
        )
      }
      queue(latest.modules, latest.mode, latest.id)
    },
    clearReceipt() {
      checkRoots()
      rmSync(receipt, { force: true })
    },
    cancelPending,
    applyPending() {
      if (!lstatSync(tx.pending, { throwIfNoEntry: false })) {
        return
      }
      checkRoots()
      const intent = intentSchema.parse(readJson(tx.pending))
      const owner = acquireProfileStateMaintenance(target)
      try {
        return apply(intent)
      } finally {
        owner.release()
      }
    }
  }
}
