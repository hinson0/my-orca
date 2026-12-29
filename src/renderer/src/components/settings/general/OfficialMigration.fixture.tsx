import { OfficialMigrationNotice } from '@/app-shell/OfficialMigrationNotice'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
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
  latestBackup: {
    mode: 'merge',
    id: 'fixture',
    createdAt: Date.UTC(2026, 11, 22, 7, 35),
    modules: ['bots', 'sessions']
  },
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

function Preview({ sidebar, language }: { sidebar: boolean; language: 'en' | 'zh' }) {
  const localizedSettings = { ...settings, uiLanguage: language }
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
            settings={localizedSettings}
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
            nestedSections={[]}
            onOpenSection={() => {}}
            settings={localizedSettings}
            updateSettings={() => {}}
            onSelectSubPage={() => {}}
            fontSuggestions={[]}
          />
        </SettingsSection>
      </div>
    </ConfirmationDialogProvider>
  )
}

function example(
  overrides: Partial<MigrationStatus>,
  sidebar = false,
  language: 'zh' | 'en' = 'zh',
  overwrite = false
) {
  const query = language === 'zh' ? '迁移' : 'migration'
  return defineFixture({
    width: sidebar ? 1040 : 752,
    store: {
      settings: { ...settings, uiLanguage: language },
      settingsSearchQuery: query,
      settingsSearchInputQuery: query
    },
    setup() {
      void setRendererUiLanguage(language)
      window.api.officialMigration = fixtureApi({ ...base, ...overrides })
    },
    render: () => <Preview sidebar={sidebar} language={language} />,
    async interact(frame) {
      for (let i = 0; i < 120 && !frame.querySelector('[role=checkbox]:not(:disabled)'); i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      if (overwrite) {
        frame.querySelector<HTMLButtonElement>('[role=radio][value=overwrite]')?.click()
      }
    }
  })
}
export const merge = example({})
export const overwrite = example({}, false, 'zh', true)
export const mergeEnglish = example({}, false, 'en')
export const overwriteEnglish = example({}, false, 'en', true)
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
    mode: 'merge',
    action: 'migrate',
    success: true,
    modules: ['bots', 'sessions'],
    signInHints: ['cloud', 'browser', 'keychain']
  }
})

export const failed = dialogFixture({
  receipt: {
    mode: 'merge',
    action: 'migrate',
    success: false,
    modules: ['bots'],
    signInHints: [],
    problem: { reason: 'running' }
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
