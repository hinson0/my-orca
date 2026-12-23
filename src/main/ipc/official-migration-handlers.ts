import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../shared/app-lifecycle/identity/product-identity'
import type { MigrationModule, MigrationStartResult } from '../../shared/official-migration'
import { officialMigration, OfficialOrcaRunningError } from '../official-migration'
import { mainProcessState } from '../startup/main-process-state'
import { quitForRegisteredRelaunch, relaunchApp } from '../startup/quit/app-relaunch'
import { quitAttemptCoordinator } from '../window/quit-attempt-coordinator'
import { isFullTrustUIRendererMainFrame } from './ui'

type Migration = ReturnType<typeof officialMigration>
let busy = false
let relaunchRegistered = false

function migrationFor(event: IpcMainInvokeEvent): Migration {
  if (!isFullTrustUIRendererMainFrame(event)) {
    throw new Error('Unauthorized migration request')
  }
  return officialMigration()
}

async function restartForMigration(): Promise<void> {
  // A quit veto leaves Electron's registered relaunch in place for the next attempt.
  if (!relaunchRegistered) {
    relaunchApp('official-migration')
    relaunchRegistered = true
  }
  await quitForRegisteredRelaunch()
  await new Promise<void>((resolve, reject) => {
    const unregister = quitAttemptCoordinator.registerParticipant({
      onQuitAttemptAborted() {
        unregister()
        app.off('will-quit', onQuit)
        reject(new Error('Restart canceled. Migration request withdrawn.'))
      }
    })
    function onQuit(): void {
      unregister()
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
    throw new Error('Open MyOrca in desktop mode to migrate data.')
  }
  if (busy || mainProcessState.isQuitting) {
    throw new Error('A restart is already in progress.')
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
    if (error instanceof OfficialOrcaRunningError) {
      return 'running'
    }
    throw error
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
  ipcMain.handle('officialMigration:restore', (event) =>
    queueAndRestart(event, (migration) => migration.queueRestore())
  )
  ipcMain.handle('officialMigration:clearReceipt', (event) => migrationFor(event).clearReceipt())
}
