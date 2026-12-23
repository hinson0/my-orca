import { useEffect } from 'react'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import { getOfficialMigrationApi, migrationModuleNames } from './official-migration'

export function OfficialMigrationNotice(): null {
  const confirm = useConfirmationDialog()
  const t = useTranslate()

  useEffect(() => {
    const api = getOfficialMigrationApi()
    if (!api || !isMainWindow()) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const present = async (): Promise<void> => {
      const receipt = await api.status('receipt')
      if (!receipt || signal.aborted) {
        return
      }
      const restore = receipt.action === 'restore'
      const names = migrationModuleNames(t)
      const credentials: Record<string, string> = {
        'Browser cookies and passwords': t('migration.cookies', 'Browser cookies and passwords'),
        'Keychain credentials': t('migration.keychain', 'Keychain credentials')
      }
      await confirm({
        signal,
        title: receipt.success
          ? restore
            ? t('migration.restored', 'Backup restored')
            : t('migration.migrated', 'Migration complete')
          : restore
            ? t('migration.restoreFailed', 'Restore failed')
            : t('migration.failed', 'Migration failed'),
        description: receipt.modules.map((key) => names[key]).join(' · '),
        details: receipt.success ? (
          receipt.signInRequired.length > 0 && (
            <div className="space-y-1 text-sm">
              <p>{t('migration.signInAgain', 'Sign in again or re-enter these credentials')}</p>
              <ul className="list-disc pl-5">
                {receipt.signInRequired.map((key) => (
                  <li key={key}>{credentials[key] ?? key}</li>
                ))}
              </ul>
            </div>
          )
        ) : (
          <p className="text-sm select-text wrap-anywhere text-destructive">{receipt.error}</p>
        ),
        acknowledgeOnly: true,
        initialFocus: 'confirm',
        confirmLabel: t('migration.ok', 'Got it')
      })
      if (!signal.aborted) {
        await api.clearReceipt()
      }
    }
    void present().catch((error: unknown) =>
      console.warn('[migration] Could not process receipt', error)
    )
    return () => controller.abort()
  }, [confirm, t])
  return null
}
