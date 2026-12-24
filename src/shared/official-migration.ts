export const MIGRATION_MODULES = [
  'workspacesAndSettings',
  'pluginsAndMcp',
  'bots',
  'sessions'
] as const
export type MigrationModule = (typeof MIGRATION_MODULES)[number]
export type MigrationMode = 'merge' | 'overwrite'
export type MigrationBackup = {
  mode: MigrationMode
  id: string
  createdAt: number
  modules: MigrationModule[]
}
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
  'withdraw',
  'invalid',
  'queued'
] as const
export type MigrationProblem = { reason: (typeof MIGRATION_FAILURES)[number]; detail?: string }
export type MigrationReceipt = {
  mode: MigrationMode
  action: 'migrate' | 'restore'
  modules: MigrationModule[]
  signInHints: (typeof MIGRATION_CREDENTIALS)[number][]
} & (
  | { success: true; problem?: never; error?: never }
  | { success: false; problem: MigrationProblem; error?: string }
)
export type MigrationStatus = {
  sourcePath: string
  sourceProblem?: MigrationProblem
  detected: boolean
  running: boolean
  latestBackup: MigrationBackup | null
  receipt: MigrationReceipt | null
}

export type MigrationStartResult = 'running' | 'restarting' | { problem: MigrationProblem }
export type OfficialMigrationApi = {
  status(): Promise<MigrationStatus>
  status(mode: 'receipt'): Promise<MigrationReceipt | null>
  migrate(modules: MigrationModule[], mode?: MigrationMode): Promise<MigrationStartResult>
  restore(backupId: string): Promise<MigrationStartResult>
  clearReceipt(): Promise<void>
}
