export const MIGRATION_MODULES = [
  'workspacesAndSettings',
  'pluginsAndMcp',
  'bots',
  'sessions'
] as const
export type MigrationModule = (typeof MIGRATION_MODULES)[number]
export type MigrationBackup = { id: string; createdAt: number; modules: MigrationModule[] }
export const MIGRATION_CREDENTIALS = ['cloud', 'browser', 'keychain'] as const
export const MIGRATION_FAILURES = [
  'running',
  'schema',
  'source',
  'backup',
  'profile',
  'interrupted',
  'storage',
  'restart',
  'status',
  'canceled',
  'queued'
] as const
export type MigrationProblem = { reason: (typeof MIGRATION_FAILURES)[number]; detail?: string }
export type MigrationReceipt = {
  action: 'migrate' | 'restore'
  success: boolean
  modules: MigrationModule[]
  error?: string
  problem?: MigrationProblem
  signInHints: (typeof MIGRATION_CREDENTIALS)[number][]
}
export type MigrationStatus = {
  sourcePath: string
  detected: boolean
  running: boolean
  latestBackup: MigrationBackup | null
  receipt: MigrationReceipt | null
}

export type MigrationStartResult = 'running' | 'restarting' | { problem: MigrationProblem }
export type OfficialMigrationApi = {
  status(): Promise<MigrationStatus>
  status(mode: 'receipt'): Promise<MigrationReceipt | null>
  migrate(modules: MigrationModule[]): Promise<MigrationStartResult>
  restore(backupId: string): Promise<MigrationStartResult>
  clearReceipt(): Promise<void>
}
