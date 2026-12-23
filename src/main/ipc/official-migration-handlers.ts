import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../shared/app-lifecycle/identity/product-identity'
import type { MigrationModule, MigrationStartResult } from '../../shared/official-migration'
import { officialMigration, migrationProblem, MigrationError } from '../official-migration'
import { mainProcessState } from '../startup/main-process-state'
import { quitForRegisteredRelaunch, relaunchAppIfPossible } from '../startup/quit/app-relaunch'
import { quitAttemptCoordinator } from '../window/quit-attempt-coordinator'
import { isFullTrustUIRendererMainFrame } from './ui'

type Migration = ReturnType<typeof officialMigration>
let busy = false

function migrationFor(event: IpcMainInvokeEvent): Migration {
  if (!isFullTrustUIRendererMainFrame(event)) {
    throw new Error('Unauthorized migration request')
  }
  return officialMigration()
}

async function restartForMigration(): Promise<void> {
  await quitForRegisteredRelaunch()
  await new Promise<void>((resolve, reject) => {
    const unregister = quitAttemptCoordinator.registerParticipant({
      onQuitAttemptAborted() {
        unregister()
        app.off('will-quit', onQuit)
        reject(
          new MigrationError(
            { reason: 'canceled' },
            'Restart canceled. Migration request withdrawn.'
          )
        )
      }
    })
    function onQuit(): void {
      unregister()
      // All windows accepted the quit. Earlier registration survives an Electron quit veto.
      relaunchAppIfPossible('official-migration')
      resolve()
    }
    app.once('will-quit', onQuit)
  })
}

async function queueAndRestart(
  event: IpcMainInvokeEvent,
  queue: (migration: Migration) => Promise<void>
): Promise<MigrationStartResult> {
  const migration = migrationFor(event)
  if (mainProcessState.isServeMode) {
    return { problem: { reason: 'restart' } }
  }
  if (busy || mainProcessState.isQuitting) {
    return { problem: { reason: 'queued' } }
  }
  busy = true
  try {
    await queue(migration)
    try {
      await restartForMigration()
      return 'restarting'
    } catch (error) {
      await migration.cancelPending()
      throw error
    }
  } catch (error) {
    const problem = migrationProblem(error, 'restart')
    return problem.reason === 'running' ? 'running' : { problem }
  } finally {
    busy = false
  }
}

export function registerOfficialMigrationHandlers(): void {
  if (IS_OFFICIAL_ORCA_DISTRIBUTION) {
    return
  }
  ipcMain.handle('officialMigration:status', (event, mode: unknown) => {
    const migration = migrationFor(event)
    return mode === 'receipt' ? migration.readReceipt() : migration.status()
  })
  ipcMain.handle('officialMigration:migrate', (event, modules: MigrationModule[]) =>
    queueAndRestart(event, (migration) => migration.queueMigration(modules))
  )
  ipcMain.handle('officialMigration:restore', (event, backupId: string) =>
    queueAndRestart(event, (migration) => migration.queueRestore(backupId))
  )
  ipcMain.handle('officialMigration:clearReceipt', (event) => migrationFor(event).clearReceipt())
}
