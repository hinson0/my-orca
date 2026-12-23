import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../../shared/app-lifecycle/identity/product-identity'
import type { MigrationModule } from '../../../shared/official-migration'
import type { Translate } from '@/i18n/use-translate'
import { isWebClientLocation } from './platform/web-client-location'

export function getOfficialMigrationApi() {
  if (IS_OFFICIAL_ORCA_DISTRIBUTION || typeof window === 'undefined' || isWebClientLocation()) {
    return undefined
  }
  return window.api?.officialMigration
}

export function migrationModuleNames(t: Translate): Record<MigrationModule, string> {
  return {
    workspacesAndSettings: t('migration.workspaces', 'Workspaces and settings'),
    pluginsAndMcp: t('migration.plugins', 'Plugins and MCP'),
    bots: t('migration.bots', 'Bots'),
    sessions: t('migration.sessions', 'Session history')
  }
}
