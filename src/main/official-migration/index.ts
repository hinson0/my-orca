import { homedir } from 'node:os'
import { join } from 'node:path'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../shared/app-lifecycle/identity/product-identity'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { createMigration } from './engine'
import { isOfficialOrcaRunning } from './official-orca-running'

export { OfficialOrcaRunningError } from './engine'

export function officialMigration(): ReturnType<typeof createMigration> {
  if (IS_OFFICIAL_ORCA_DISTRIBUTION) {
    throw new Error('Migration is available only in MyOrca')
  }
  const source = join(getAppEnvironment().getPath('appData'), 'Orca')
  return createMigration({
    source,
    target: getCanonicalUserDataPath(),
    shared: join(homedir(), '.orca'),
    running: () => isOfficialOrcaRunning(source)
  })
}

export function applyPendingOfficialMigration(isServeMode: boolean): void {
  if (!IS_OFFICIAL_ORCA_DISTRIBUTION && !isServeMode) {
    officialMigration().applyPending()
  }
}
