import { mergeMounts } from './mounts'
import type { ProfileMigration } from './profiles'
import { normalize } from 'node:path'
import type { MigrationModule } from '../../shared/official-migration'
import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'

type State = Record<string, unknown>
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

function rewritePaths(value: unknown, rewrite: ProfileMigration['rewrite']): unknown {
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

const viewDomains = new Set(['workspaceSession', 'workspaceSessionsByHostId', 'onboarding'])
const lists = new Set(['disabledPlugins', 'devPluginPaths', 'botOrder'])
const maps = new Set([
  'pluginConsents',
  'worktreeMetaByIdentity',
  'worktreeLineageById',
  'workspaceLineageByChildKey',
  'folderWorkspaceDiffComments',
  'botShares',
  'botOfferDrafts',
  'worktreeMeta',
  'worktreeIdentityAliases',
  'retiredWorktreeNamesByRepo',
  'retiredWorktreeNamesByNamespace',
  'sparsePresetsByRepo',
  'botOrder'
])

function appendMissing(key: string, current: unknown, incoming: unknown) {
  if (isRecord(incoming) && isRecord(current) && maps.has(key)) {
    return { ...incoming, ...current }
  }
  if (!Array.isArray(incoming) || !Array.isArray(current)) {
    return current
  }
  const seen = new Set<unknown>()
  function add(value: unknown) {
    const keys: unknown[] = []
    if (isRecord(value)) {
      if (value.id) {
        keys.push(value.id)
      }
      const path =
        key === 'repos' ? value.path : key === 'folderWorkspaces' ? value.folderPath : null
      if (typeof path === 'string') {
        keys.push(
          JSON.stringify([
            value.connectionId,
            value.executionHostId,
            normalize(path).replace(/[/\\]+$/, '')
          ])
        )
      }
    }
    if (!keys.length) {
      keys.push(JSON.stringify(value))
    }
    if (keys.some((k) => seen.has(k))) {
      return false
    }
    for (const k of keys) {
      seen.add(k)
    }
    return true
  }
  current.forEach(add)
  return [...current, ...incoming.filter(add)]
}

export function mergeProfileState(source: State, target: State, options: ProfileMigration): State {
  const { modules, rewrite, restore } = options
  if (
    options.mode === 'merge' &&
    (modules.includes('bots') || modules.includes('workspacesAndSettings'))
  ) {
    target = { ...target }
    source = mergeMounts(source, target, options)
  }
  function merge(domain: string, from: State, to: State): State {
    const selected = (key: string) => {
      const module = owner(domain, key, from, to)
      if (
        !domain &&
        !restore &&
        options.mode === 'merge' &&
        modules.includes('bots') &&
        ['folderWorkspaces', 'projectGroups'].includes(key)
      ) {
        return true
      }
      return module !== null && modules.includes(module)
    }
    if (!restore && options.mode === 'merge') {
      const result = { ...to }
      for (const [key, value] of Object.entries(from)) {
        if (!selected(key) || (!domain && viewDomains.has(key))) {
          continue
        }
        const next = rewritePaths(value, rewrite)
        if (!Object.hasOwn(to, key)) {
          Object.defineProperty(result, key, {
            value: next,
            enumerable: true,
            configurable: true,
            writable: true
          })
        } else if (!domain || lists.has(key) || maps.has(key)) {
          result[key] = appendMissing(key, to[key], next)
        }
      }
      return result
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
