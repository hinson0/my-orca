export const MIGRATION_MODULES = [
  'workspacesAndSettings',
  'pluginsAndMcp',
  'bots',
  'sessions'
] as const
export type MigrationModule = (typeof MIGRATION_MODULES)[number]
export type MigrationBackup = { createdAt: number; modules: MigrationModule[] }
export type MigrationReceipt = {
  action: 'migrate' | 'restore'
  success: boolean
  modules: MigrationModule[]
  error?: string
  signInRequired: string[]
}
export type MigrationStatus = {
  sourcePath: string
  detected: boolean
  running: boolean
  latestBackup: MigrationBackup | null
  receipt: MigrationReceipt | null
}

export type MigrationStartResult = 'running' | 'restarting'
export type OfficialMigrationApi = {
  status(): Promise<MigrationStatus>
  status(mode: 'receipt'): Promise<MigrationReceipt | null>
  migrate(modules: MigrationModule[]): Promise<MigrationStartResult>
  restore(): Promise<MigrationStartResult>
  clearReceipt(): Promise<void>
}
