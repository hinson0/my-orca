import { ipcRenderer } from 'electron'
import type { MigrationStartResult, OfficialMigrationApi } from '../../shared/official-migration'
import { awaitBeforeUnloadCheckpoint } from '../renderer/renderer-runtime'
import { prepareAndInvokeAppRestart } from '../renderer/restart/renderer-restart-wiring'

function restart(invoke: () => Promise<MigrationStartResult>): Promise<MigrationStartResult> {
  return prepareAndInvokeAppRestart(
    window,
    invoke,
    awaitBeforeUnloadCheckpoint,
    (result) => result === 'restarting'
  )
}

export const officialMigrationApi: OfficialMigrationApi = {
  status: (mode?: 'receipt') => ipcRenderer.invoke('officialMigration:status', mode),
  migrate: (modules, mode) =>
    restart(() => ipcRenderer.invoke('officialMigration:migrate', modules, mode)),
  restore: (backupId) => restart(() => ipcRenderer.invoke('officialMigration:restore', backupId)),
  clearReceipt: () => ipcRenderer.invoke('officialMigration:clearReceipt')
}
