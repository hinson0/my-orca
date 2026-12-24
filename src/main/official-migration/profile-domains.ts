import type { MigrationModule } from '../../shared/official-migration'
import { isRecord } from '../persistence/profile-state/documents/profile-state-document-validation'
import { isRemote, location, mergeMounts, records } from './mounts'
import type { ProfileMigration } from './profiles'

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

function profileRewriter(source: State, target: State, options: ProfileMigration) {
  const aliases = new Map<string, string>()
  if (!options.restore && options.mode === 'merge') {
    const local = new Map(records(target.repos).map((repo) => [location(repo, repo.path), repo.id]))
    for (const repo of records(source.repos)) {
      if (typeof repo.path !== 'string' || typeof repo.id !== 'string') {
        continue
      }
      const path = isRemote(repo) ? repo.path : options.rewrite(repo.path)
      const id = local.get(location(repo, path))
      if (typeof id === 'string') {
        aliases.set(repo.id, id)
      }
    }
  }
  function rewritePaths(value: unknown, field = '', remote = false): unknown {
    if (typeof value === 'string') {
      if (field === 'repoId' || field === 'sourceRepoIds' || field === 'repoIds') {
        return aliases.get(value) ?? value
      }
      const index = value.indexOf('::')
      const id = index > 0 ? aliases.get(value.slice(0, index)) : undefined
      const mapped = id ? id + value.slice(index) : value
      return remote ? mapped : options.rewrite(mapped)
    }
    if (Array.isArray(value)) {
      return value.map((v) => rewritePaths(v, field, remote))
    }
    if (!isRecord(value)) {
      return value
    }
    const hosted = remote || isRemote(value)
    const keyedByRepo = field === 'sparsePresetsByRepo' || field === 'retiredWorktreeNamesByRepo'
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        const mapped = keyedByRepo ? (aliases.get(key) ?? key) : rewritePaths(key, '', hosted)
        return [mapped, rewritePaths(item, key, hosted)]
      })
    )
  }
  return rewritePaths
}

const lists = new Set(['disabledPlugins', 'devPluginPaths', 'botOrder'])
const maps = new Set([
  'pluginConsents',
  'worktreeMetaByIdentity',
  'worktreeLineageById',
  'workspaceLineageByChildKey',
  'crossStoreLineageByChildKey',
  'pairedPortForwards',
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
        keys.push(location(value, path))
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

export function mergeProfileState(
  source: State,
  target: State,
  options: ProfileMigration
): State | null {
  const { modules, restore, mode } = options
  const merging = !restore && mode === 'merge'
  const includeBots = modules.includes('bots')
  const includeWorkspaces = modules.includes('workspacesAndSettings')
  const rewritePaths = profileRewriter(source, target, options)
  if (mode === 'merge' && (includeBots || includeWorkspaces)) {
    target = { ...target }
    source = mergeMounts(source, target, options)
  }
  let matched = false
  function merge(domain: string, from: State, to: State): State {
    const selected = (key: string) => {
      const module = owner(domain, key, from, to)
      if (
        !domain &&
        merging &&
        includeBots &&
        ['folderWorkspaces', 'projectGroups'].includes(key)
      ) {
        return true
      }
      return module !== null && modules.includes(module)
    }
    if (merging) {
      const result = { ...to }
      for (const [key, value] of Object.entries(from)) {
        const mergeable = domain || Array.isArray(value) || maps.has(key) || botDomains.has(key)
        if (!selected(key) || !mergeable) {
          continue
        }
        matched = true
        const next = rewritePaths(value, key)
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
      .map(([key, value]) => [key, rewritePaths(value, key)])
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
    const base = restore || includeWorkspaces ? source : target
    if (Object.keys(values).length || Object.hasOwn(base, domain)) {
      result[domain] = values
    }
  }
  return merging && !matched ? null : result
}
