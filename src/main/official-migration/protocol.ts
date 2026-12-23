import type { MigrationModule } from '../../shared/official-migration'
import type { createMigration, MigrationRoots } from './engine'

export const PENDING_FILE = 'migration-pending.json'
export const RECEIPT_FILE = 'migration-receipt.json'

export class OfficialOrcaRunningError extends Error {
  constructor() {
    super('Official Orca is running. Quit Orca and try again.')
  }
}

export type MigrationRequest =
  | { method: 'queueMigration'; modules: MigrationModule[] }
  | { method: Exclude<keyof ReturnType<typeof createMigration>, 'queueMigration'> }

export type MigrationJob = { roots: MigrationRoots; request: MigrationRequest }

export type MigrationReply<T> =
  | { ok: true; value: T }
  | { ok: false; running: boolean; message: string }
