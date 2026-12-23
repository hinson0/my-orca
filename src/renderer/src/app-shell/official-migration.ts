import { IS_OFFICIAL_ORCA_DISTRIBUTION } from '../../../shared/app-lifecycle/identity/product-identity'
import type { MigrationModule, MigrationProblem } from '../../../shared/official-migration'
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

export function migrationProblemText(t: Translate, problem: MigrationProblem | undefined): string {
  const messages = {
    running: t(
      'migration.error.running',
      'Official Orca is running. Quit it completely and try again.'
    ),
    schema: t(
      'migration.error.schema',
      'The database is newer than MyOrca supports. Run pnpm update:my-orca before migrating.'
    ),
    source: t(
      'migration.error.source',
      'No matching Orca data found. Check the source folder and selected modules, then refresh.'
    ),
    backup: t(
      'migration.error.backup',
      'The backup changed or is incomplete. Refresh the status and confirm the latest backup again.'
    ),
    profile: t(
      'migration.error.profile',
      'Could not load profile data. Check orca-profile-index.json and profile-state.db before retrying.'
    ),
    interrupted: t(
      'migration.error.interrupted',
      'The previous migration was interrupted. Review your data in MyOrca before retrying.'
    ),
    storage: t(
      'migration.error.storage',
      'Could not read, verify or write the migration files. Check disk space and folder permissions, then retry.'
    ),
    restart: t(
      'migration.error.restart',
      'Could not prepare the restart. Save your work and retry in the MyOrca desktop app.'
    ),
    canceled: t(
      'migration.error.canceled',
      'Restart canceled. Save your work and retry when ready.'
    ),
    withdraw: t(
      'migration.error.withdraw',
      'Could not withdraw the request. Migration or restore may still run on the next launch.'
    ),
    invalid: t(
      'migration.error.invalid',
      'Migration data is damaged or unsafe. Check the indicated file or folder and retry.'
    ),
    queued: t(
      'migration.error.queued',
      'A restart is already pending. Reopen MyOrca and check the migration status.'
    ),
    status: t(
      'migration.error.status',
      'Could not check the source or backups. Check folder access and refresh the status.'
    )
  }
  const message = messages[problem?.reason ?? 'status']
  return problem?.detail ? `${problem.detail} — ${message}` : message
}
