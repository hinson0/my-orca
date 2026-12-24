import { useEffect } from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { isMainWindow } from '@/lib/workspace/ownership/window-ownership-identity'
import {
  getOfficialMigrationApi,
  migrationModuleNames,
  migrationProblemText
} from './official-migration'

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
      const mode =
        receipt.mode === 'merge'
          ? t('migration.merge', 'Merge into MyOrca')
          : t('migration.overwrite', 'Overwrite MyOrca')
      const modules = receipt.modules.map((key) => names[key])
      const description = (restore ? modules : [mode, ...modules]).join(' · ')
      if (restore && receipt.success && !receipt.signInHints.length) {
        toast.success(t('migration.restored', 'Backup restored'), { description })
        await api.clearReceipt()
        return
      }
      const credentials = {
        cloud: 'Orca Cloud',
        browser: t('migration.cookies', 'Browser cookies and passwords'),
        keychain: t('migration.keychain', 'Keychain credentials')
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
        description,
        details: receipt.success ? (
          receipt.signInHints.length > 0 && (
            <div className="space-y-1 text-sm">
              <p>
                {t(
                  'migration.signInAgain',
                  'If you use these services, you may need to sign in again or re-enter credentials.'
                )}
              </p>
              <ul className="list-disc pl-5">
                {receipt.signInHints.map((key) => (
                  <li key={key}>{credentials[key]}</li>
                ))}
              </ul>
            </div>
          )
        ) : (
          <p className="text-sm select-text wrap-anywhere text-destructive">
            {migrationProblemText(t, receipt.problem)}
          </p>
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
