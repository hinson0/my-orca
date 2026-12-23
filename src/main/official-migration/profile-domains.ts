import type { MigrationModule } from '../../shared/official-migration'
import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'

type State = Record<string, unknown>
type MergeOptions = {
  modules: MigrationModule[]
  rewrite: (value: string) => string
  restore: boolean
}

const botDomains = new Set([
  'bots',
  'botsNewerAgents',
  'botsUnreadable',
  'botOrder',
  'botShares',
  'botsPermissionDefaultMigrated',
  'botOfferDrafts'
])
const botSettings = new Set([
  'botsEnabled',
  'skipNewHomeChatConfirm',
  'skipBotAgentSwitchConfirm',
  'skipRemoveAccessConfirm',
  'botFollowUps',
  'avatarGenerationAgent',
  'generatedAvatarDescriptions'
])
const botUi = new Set([
  'activityBarBotOrder',
  'hideBotCreatedWorkspaces',
  'botSidebarView',
  'botSidebarFolders',
  'botsVisibleHostIds',
  'botChatFolds',
  'botItemActivityMarks',
  'sidebarBotsHeight',
  'botFollowUpsChangeNoticeSeen'
])
const pluginSettings = new Set([
  'pluginFileTypeSuggestions',
  'pluginDismissedFileTypes',
  'pluginUpdatePolicy',
  'experimentalPluginIsolatedFrames',
  'pluginSystemEnabled',
  'pluginSystemDefaultedOn',
  'disabledPlugins',
  'pluginConsents',
  'devPluginPaths',
  'pluginReplacementsOff',
  'pluginExternalHostGrants',
  'showPluginsButton',
  'pluginAppThemeLight',
  'pluginAppThemeDark',
  'pluginAppTheme',
  'themeBeforePlugin',
  'pluginIconTheme',
  'terminalPluginPalettes'
])
const themeSlots = new Set([
  'terminalThemeDark',
  'terminalThemeLight',
  'editorThemeDark',
  'editorThemeLight'
])
const protectedSettings = new Set(['opencodeSessionCookie', 'opencodeGoApiKey', 'httpProxyUrl'])

function owner(domain: string, key: string, from: State, to: State): MigrationModule | null {
  if (domain === 'settings') {
    if (protectedSettings.has(key)) {
      return null
    }
    const pluginTheme =
      themeSlots.has(key) &&
      [from[key], to[key]].some((value) => typeof value === 'string' && value.startsWith('plugin:'))
    if (pluginSettings.has(key) || pluginTheme) {
      return 'pluginsAndMcp'
    }
    if (botSettings.has(key)) {
      return 'bots'
    }
  } else if (domain === 'ui') {
    if (key === 'browserKagiSessionLink') {
      return null
    }
    if (key === 'pluginsAlphaNoticeDismissed') {
      return 'pluginsAndMcp'
    }
    if (botUi.has(key)) {
      return 'bots'
    }
  } else if (botDomains.has(key)) {
    return 'bots'
  }
  return 'workspacesAndSettings'
}

function rewritePaths(value: unknown, rewrite: MergeOptions['rewrite']): unknown {
  if (typeof value === 'string') {
    return rewrite(value)
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewritePaths(item, rewrite))
  }
  if (!isRecord(value)) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [rewrite(key), rewritePaths(item, rewrite)])
  )
}

export function mergeProfileState(source: State, target: State, options: MergeOptions): State {
  const { modules, rewrite, restore } = options
  function merge(domain: string, from: State, to: State): State {
    const selected = (key: string) => {
      const module = owner(domain, key, from, to)
      return module !== null && modules.includes(module)
    }
    const kept = Object.entries(to).filter(([key]) => !selected(key))
    const incoming = Object.entries(from)
      .filter(([key]) => selected(key))
      .map(([key, value]) => [key, rewritePaths(value, rewrite)])
    return Object.fromEntries([...kept, ...incoming])
  }
  const { settings: _settings, ui: _ui, ...domains } = source
  if (!restore) {
    delete domains.githubCache
    delete domains.sshPtyConsumerRecoveries
  }
  const result = merge('', domains, target)
  for (const domain of ['settings', 'ui']) {
    delete result[domain]
    const from = source[domain] ?? {}
    const to = target[domain] ?? {}
    if (!isRecord(from) || !isRecord(to)) {
      throw new Error(`Invalid profile domain: ${domain}`)
    }
    const values = merge(domain, from, to)
    const base = restore || modules.includes('workspacesAndSettings') ? source : target
    if (Object.keys(values).length || Object.hasOwn(base, domain)) {
      result[domain] = values
    }
  }
  return result
}
