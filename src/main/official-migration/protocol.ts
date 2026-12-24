import type {
  MigrationMode,
  MigrationModule,
  MigrationProblem
} from '../../shared/official-migration'
import type { createMigration, MigrationRoots } from './engine'

export const PENDING_FILE = 'migration-pending.json'
export const RECEIPT_FILE = 'migration-receipt.json'

export class MigrationError extends Error {
  constructor(
    readonly problem: MigrationProblem,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options)
  }
}

export function migrationProblem(
  error: unknown,
  reason: MigrationProblem['reason']
): MigrationProblem {
  if (error instanceof MigrationError) {
    return error.problem
  }
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  if (typeof code === 'string' && /^[A-Z_0-9]+$/.test(code)) {
    return { reason: 'storage', detail: code }
  }
  return { reason }
}

export class OfficialOrcaRunningError extends MigrationError {
  constructor() {
    super({ reason: 'running' }, 'Official Orca is running. Quit Orca and try again.')
  }
}

export type MigrationRequest =
  | { method: 'queueMigration'; mode?: MigrationMode; modules: MigrationModule[] }
  | { method: 'queueRestore'; backupId: string }
  | { method: Exclude<keyof ReturnType<typeof createMigration>, 'queueMigration' | 'queueRestore'> }

export type MigrationJob = { roots: MigrationRoots; request: MigrationRequest }

export type MigrationReply<T> =
  | { ok: true; value: T }
  | { ok: false; problem: MigrationProblem; message: string }
