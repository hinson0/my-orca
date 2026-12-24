import { useCallback, useEffect, useId, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { migrationModuleNames, migrationProblemText } from '@/app-shell/official-migration'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Checkbox } from '@/components/ui/checkbox'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  MIGRATION_MODULES,
  type MigrationMode,
  type MigrationModule,
  type MigrationProblem,
  type MigrationStatus,
  type OfficialMigrationApi
} from '../../../../../shared/official-migration'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getMigrationSearchEntry } from './official-migration-search'

export function OfficialMigration({ api }: { api: OfficialMigrationApi }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const id = useId()
  const confirm = useConfirmationDialog()
  const [status, setStatus] = useState<MigrationStatus>()
  const [mode, setMode] = useState<MigrationMode>('merge')
  const [selected, setSelected] = useState<MigrationModule[]>([...MIGRATION_MODULES])
  const [error, setError] = useState<MigrationProblem>()
  const [busy, setBusy] = useState<'refresh' | 'migrate' | 'restore' | 'restarting' | null>(
    'refresh'
  )
  const [feedback, setFeedback] = useState<typeof busy>(null)
  useEffect(() => {
    if (!busy) {
      return
    }
    const timer = setTimeout(() => setFeedback(busy), 200)
    return () => {
      clearTimeout(timer)
      setFeedback(null)
    }
  }, [busy])
  const entry = getMigrationSearchEntry()
  const names = migrationModuleNames(t)
  const details = {
    workspacesAndSettings: t(
      'migration.workspaceDetails',
      'Repositories, folders, SSH, automations, preferences, themes and threads'
    ),
    pluginsAndMcp: t(
      'migration.pluginDetails',
      'Installed plugins, data, permissions, skills and MCP configuration'
    ),
    bots: t('migration.botDetails', 'Bot files, memory, rules, tasks and orchestration'),
    sessions: t(
      'migration.sessionDetails',
      'Chats, attachments, terminal history, drafts and search indexes'
    )
  }
  const backup = status?.latestBackup
  const backupSummary =
    backup &&
    [
      new Date(backup.createdAt).toLocaleString(locale),
      backup.modules.map((key) => names[key]).join(' · ')
    ].join(' — ')

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      setBusy('refresh')
      setError(undefined)
      try {
        const next = await api.status()
        if (!signal?.aborted) {
          setStatus(next)
          setError(next.sourceProblem)
        }
      } catch (err) {
        if (!signal?.aborted) {
          setStatus(undefined)
          console.warn('[migration] Could not refresh status', err)
          setError({ reason: 'status' })
        }
      }
      if (!signal?.aborted) {
        setBusy(null)
      }
    },
    [api]
  )

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  async function run(action: 'migrate' | 'restore'): Promise<void> {
    let start = () => api.migrate(selected, mode)
    if (action === 'restore') {
      const approved =
        backupSummary &&
        (await confirm({
          title: t('migration.confirmTitle', 'Restore the latest backup?'),
          description: t(
            'migration.confirmDescription',
            'MyOrca will restart and overwrite these modules. Changes made since the backup will be lost.'
          ),
          details: <p className="text-sm">{backupSummary}</p>,
          confirmLabel: t('migration.confirmRestore', 'Restore and restart'),
          confirmVariant: 'destructive',
          surface: 'security',
          ignoresOpeningGesture: true
        }))
      if (!approved || !backup) {
        return
      }
      start = () => api.restore(backup.id)
    }

    setBusy(action)
    setError(undefined)
    try {
      const result = await start()
      if (typeof result === 'object') {
        setError(result.problem)
        setBusy(null)
        return
      }
      if (result === 'restarting') {
        setBusy('restarting')
        return
      }
      setStatus((current) => current && { ...current, running: true })
      void confirm({
        title: t('migration.quitTitle', 'Official Orca is running'),
        description: t(
          'migration.quit',
          'Quit official Orca completely, then refresh the status or try again.'
        ),
        acknowledgeOnly: true,
        initialFocus: 'confirm',
        confirmLabel: t('migration.ok', 'Got it')
      })
    } catch (err) {
      console.warn('[migration] Could not prepare restart', err)
      setError({ reason: 'restart' })
    }
    setBusy(null)
  }

  return (
    <SettingsGroup id={entry.targetSectionId} title={entry.title} description={entry.description}>
      <SettingsRow
        label={t('migration.source', 'Local Orca data')}
        labelAccessory={
          status &&
          !status.sourceProblem && (
            <Badge variant={status.running ? 'warning' : 'secondary'}>
              {!status.detected
                ? t('migration.missing', 'No official Orca data found')
                : status.running
                  ? t('migration.running', 'Running · quit Orca first')
                  : t('migration.ready', 'Detected · Orca closed')}
            </Badge>
          )
        }
        description={status && <span className="font-mono wrap-anywhere">{status.sourcePath}</span>}
        control={
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void refresh()}>
            <RefreshCw
              className={feedback === 'refresh' ? 'motion-safe:animate-spin' : undefined}
            />
            {t('migration.refresh', 'Refresh status')}
          </Button>
        }
      />
      <SettingsRow
        label={t('migration.mode', 'Migration mode')}
        descriptionId={`${id}mode-help`}
        description={
          mode === 'merge'
            ? t(
                'migration.mergeDetails',
                'Keep existing data. MyOrca preferences and conflicting entries take priority.'
              )
            : t(
                'migration.overwriteDetails',
                'Replace selected modules with official Orca data after an automatic backup.'
              )
        }
        control={
          <RadioGroup
            layout="inline"
            value={mode}
            disabled={!!busy}
            aria-label={t('migration.mode', 'Migration mode')}
            aria-describedby={`${id}mode-help`}
            onValueChange={(value) => setMode(value === 'overwrite' ? 'overwrite' : 'merge')}
          >
            <RadioGroupItem variant="pill" value="merge">
              {t('migration.merge', 'Merge into MyOrca')}
            </RadioGroupItem>
            <RadioGroupItem variant="pill" value="overwrite">
              {t('migration.overwrite', 'Overwrite MyOrca')}
            </RadioGroupItem>
          </RadioGroup>
        }
      />
      {MIGRATION_MODULES.map((key) => (
        <SettingsRow
          key={key}
          label={names[key]}
          htmlFor={id + key}
          description={details[key]}
          descriptionId={`${id}${key}-help`}
          control={
            <Checkbox
              id={id + key}
              aria-describedby={`${id}${key}-help`}
              checked={selected.includes(key)}
              disabled={!!busy}
              onCheckedChange={(checked) =>
                setSelected((current) =>
                  checked ? [...current, key] : current.filter((item) => item !== key)
                )
              }
            />
          }
        />
      ))}
      {backupSummary && (
        <SettingsRow
          label={t('migration.backup', 'Latest backup')}
          description={backupSummary}
          control={
            <Button
              variant="outline"
              size="sm"
              disabled={!!busy}
              onClick={() => void run('restore')}
            >
              {t('migration.restore', 'Restore latest backup')}
            </Button>
          }
        />
      )}
      <SettingsRow
        label={t('migration.signIn', 'You may need to sign in again')}
        description={t(
          'migration.credentials',
          'Account sessions and system keychain credentials cannot be transferred.'
        )}
        control={
          <Button
            size="sm"
            disabled={!!busy || !status?.detected || !!status.sourceProblem || !selected.length}
            onClick={() => void run('migrate')}
          >
            {mode === 'overwrite'
              ? t('migration.overwriteStart', 'Overwrite and restart')
              : t('migration.start', 'Start migration and restart')}
          </Button>
        }
      />
      {feedback && (
        <p role="status" className="pb-3 text-xs text-muted-foreground">
          {feedback === 'restarting'
            ? t('migration.restarting', 'Restarting MyOrca…')
            : t('migration.checking', 'Checking migration data…')}
        </p>
      )}
      {!selected.length && (
        <p role="status" className="pb-3 text-xs text-muted-foreground">
          {t('migration.noModules', 'Select at least one module.')}
        </p>
      )}
      {error && (
        <p role="alert" className="pb-3 text-xs select-text wrap-anywhere text-destructive">
          {migrationProblemText(t, error)}
        </p>
      )}
    </SettingsGroup>
  )
}
