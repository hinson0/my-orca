import { OfficialMigrationNotice } from '@/app-shell/OfficialMigrationNotice'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { useTranslate } from '@/i18n/use-translate'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type {
  MigrationStatus,
  MigrationReceipt,
  OfficialMigrationApi
} from '../../../../../shared/official-migration'
import { SettingsSection } from '../section-layout/SettingsSection'
import { SettingsSidebar } from '../navigation/SettingsSidebar'
import { GeneralHomeIcon } from '../page/general-home-icon'
import { buildSettingsSearchResults } from '../navigation/settings-search-results'
import { GeneralPane } from './GeneralPane'
import { getGeneralPaneSearchEntries } from './general-search'

const base: MigrationStatus = {
  sourcePath: '/Users/fixture/Library/Application Support/Orca',
  detected: true,
  running: false,
  latestBackup: { createdAt: Date.UTC(2026, 11, 22, 7, 35), modules: ['bots', 'sessions'] },
  receipt: null
}

function fixtureApi(value: MigrationStatus): OfficialMigrationApi {
  function status(): Promise<MigrationStatus>
  function status(mode: 'receipt'): Promise<MigrationReceipt | null>
  async function status(mode?: 'receipt') {
    return mode ? value.receipt : value
  }
  return {
    status,
    migrate: async () => (value.running ? 'running' : 'restarting'),
    restore: async () => 'restarting',
    clearReceipt: async () => {}
  }
}

const settings = { ...getDefaultSettings('/home/fixture'), uiLanguage: 'zh' as const }
const query = '迁移'

function Preview({ sidebar }: { sidebar: boolean }) {
  const t = useTranslate()
  const section = {
    id: 'general',
    title: t('auto.components.settings.Settings.7807c11c4d', 'General'),
    description: '',
    icon: GeneralHomeIcon,
    group: 'setup',
    searchEntries: getGeneralPaneSearchEntries()
  }
  return (
    <ConfirmationDialogProvider>
      <OfficialMigrationNotice />
      <div className="settings-view-shell flex gap-8">
        {sidebar && (
          <SettingsSidebar
            activeSectionId="general"
            settings={settings}
            pageGroups={[]}
            pageRows={[]}
            repoSections={[]}
            projectTree={[]}
            searchCandidates={buildSettingsSearchResults([section], () => undefined)}
            onBack={() => {}}
            onSelectSection={() => {}}
            onOpenSearchResult={({ targetId }) =>
              document.getElementById(targetId)?.scrollIntoView()
            }
          />
        )}
        <SettingsSection
          id="general"
          className="min-w-0 flex-1"
          title={section.title}
          isActive
          searchEntries={section.searchEntries}
        >
          <GeneralPane
            settings={settings}
            updateSettings={() => {}}
            onSelectSubPage={() => {}}
            fontSuggestions={[]}
          />
        </SettingsSection>
      </div>
    </ConfirmationDialogProvider>
  )
}

function example(overrides: Partial<MigrationStatus>, sidebar = false) {
  return defineFixture({
    width: sidebar ? 1040 : 752,
    store: { settings, settingsSearchQuery: query, settingsSearchInputQuery: query },
    setup() {
      window.api.officialMigration = fixtureApi({ ...base, ...overrides })
    },
    render: () => <Preview sidebar={sidebar} />,
    async interact(frame) {
      for (let i = 0; i < 120 && !frame.querySelector('[role=checkbox]:not(:disabled)'); i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    }
  })
}
export const search = example({}, true)
export const missing = example({ detected: false, latestBackup: null })

function dialogFixture(overrides: Partial<MigrationStatus>, button?: string) {
  const preview = example(overrides)
  return defineFixture({
    ...preview,
    async interact(frame) {
      await preview.interact?.(frame)
      if (button) {
        Array.from(frame.querySelectorAll('button'))
          .find((control) => control.textContent === button)
          ?.click()
      }
      for (let i = 0; i < 90 && !document.querySelector('[role=dialog]'); i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
    }
  })
}

export const running = dialogFixture({ running: true }, '开始迁移并重启')
export const restore = dialogFixture({}, '恢复最近一次备份')
export const receipt = dialogFixture({
  receipt: {
    action: 'migrate',
    success: true,
    modules: ['bots', 'sessions'],
    signInRequired: ['Orca Cloud', 'Browser cookies and passwords', 'Keychain credentials']
  }
})

export const failed = dialogFixture({
  receipt: {
    action: 'migrate',
    success: false,
    modules: ['bots'],
    signInRequired: [],
    error: 'Official Orca is running. Quit Orca and try again.'
  }
})
const ready = example({})
export const unselected = defineFixture({
  ...ready,
  async interact(frame) {
    await ready.interact?.(frame)
    frame.querySelectorAll<HTMLButtonElement>('[role=checkbox]').forEach((box) => box.click())
  }
})
