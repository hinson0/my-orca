import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../shared/app-lifecycle/identity/product-identity'
import type {
  MigrationMode,
  MigrationModule,
  MigrationStartResult
} from '../../shared/official-migration'
import { officialMigration, migrationProblem, MigrationError } from '../official-migration'
import { mainProcessState } from '../startup/main-process-state'
import { quitForRegisteredRelaunch, relaunchApp } from '../startup/quit/app-relaunch'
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
      try {
        relaunchApp('official-migration')
        resolve()
      } catch (error) {
        reject(error)
      }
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
      // Hold a re-fired will-quit until the worker has withdrawn the request.
      let deferred = false
      const holdQuit = (event: Electron.Event) => {
        event.preventDefault()
        deferred = true
      }
      app.on('will-quit', holdQuit)
      try {
        await migration.cancelPending()
      } catch (cleanupError) {
        console.error('[migration] Could not withdraw request', error, cleanupError)
        return { problem: { reason: 'withdraw' } }
      } finally {
        app.off('will-quit', holdQuit)
        if (deferred) {
          app.quit()
        }
      }
      throw error
    }
  } catch (error) {
    console.warn('[migration] Request failed', error)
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
  ipcMain.handle(
    'officialMigration:migrate',
    (event, modules: MigrationModule[], mode?: MigrationMode) =>
      queueAndRestart(event, (migration) => migration.queueMigration(modules, mode))
  )
  ipcMain.handle('officialMigration:restore', (event, backupId: string) =>
    queueAndRestart(event, (migration) => migration.queueRestore(backupId))
  )
  ipcMain.handle('officialMigration:clearReceipt', (event) => migrationFor(event).clearReceipt())
}
