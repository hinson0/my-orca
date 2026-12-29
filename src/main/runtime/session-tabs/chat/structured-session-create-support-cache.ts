import { BoundedMap } from '../../../../shared/collections/bounded-map'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  structuredAgentLaunchSettingsFingerprint,
  type LaunchEnvironmentSettings
} from '../../agent-session/launch/structured-agent-launch-support'
import { onAgentCliUpdateFinished } from '../../../agent-cli-update/agent-cli-update-events'
import { onAgentsRefreshedOnHost } from '../../../preflight/agents-refreshed-on-host'
import { hostShellEnvironmentRevision } from '../../agent-session/environment/structured-agent-shell-environment'
import { structuredAgentCreateSupportAt } from '../../agent-session/launch/structured-agent-create-support-at'
import type { StructuredAgentCreateSupportOptions } from '../../agent-session/launch/structured-agent-create-support-at'

const CREATE_SUPPORT_REUSE_TTL_MS = 1_500
let createSupportCacheEpoch = 0
let invalidationBound = false

function bindInvalidation(): void {
  if (invalidationBound) {
    return
  }
  invalidationBound = true
  onAgentCliUpdateFinished(() => {
    createSupportCacheEpoch += 1
  })
  onAgentsRefreshedOnHost(() => {
    createSupportCacheEpoch += 1
  })
}

type CreateSupportResult = Awaited<ReturnType<typeof structuredAgentCreateSupportAt>>

type CreateSupportCacheKeyInput = {
  placeKey: string
  location: AgentSessionExecutionLocation
  agent: StructuredAgentId
  options?: StructuredAgentCreateSupportOptions
  accountHome?: AgentSessionAccountHome | null
  readSettings: () => LaunchEnvironmentSettings
}

function buildCreateSupportCacheKey(input: CreateSupportCacheKeyInput): string | null {
  try {
    const { agent, options } = input
    return JSON.stringify([
      createSupportCacheEpoch,
      hostShellEnvironmentRevision(),
      input.placeKey,
      input.location,
      agent,
      Boolean(options?.requireInstalledChatProgram),
      Boolean(options?.requireChatToolIdentity),
      Boolean(options?.resumesConversation),
      input.accountHome ?? null,
      structuredAgentLaunchSettingsFingerprint(agent, input.readSettings())
    ])
  } catch (error) {
    console.warn('[create-support-cache] could not build cache key', error)
    return null
  }
}

export class StructuredCreateSupportCache {
  private readonly cache = new BoundedMap<
    string,
    { value: CreateSupportResult; expiresAt: number }
  >({ maxEntries: 64 })
  private readonly inFlight = new Map<string, Promise<CreateSupportResult>>()

  async run(
    input: CreateSupportCacheKeyInput,
    compute: () => Promise<CreateSupportResult>
  ): Promise<CreateSupportResult> {
    bindInvalidation()
    const cacheKey = buildCreateSupportCacheKey(input)
    if (cacheKey) {
      const cached = this.cache.get(cacheKey)
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value
      }
      const existing = this.inFlight.get(cacheKey)
      if (existing) {
        return existing
      }
    }
    const epochAtStart = createSupportCacheEpoch
    const promise = compute()
    if (cacheKey) {
      this.inFlight.set(cacheKey, promise)
    }
    try {
      const value = await promise
      if (cacheKey && value.supported && createSupportCacheEpoch === epochAtStart) {
        this.cache.set(cacheKey, { value, expiresAt: Date.now() + CREATE_SUPPORT_REUSE_TTL_MS })
      }
      return value
    } finally {
      if (cacheKey && this.inFlight.get(cacheKey) === promise) {
        this.inFlight.delete(cacheKey)
      }
    }
  }
}

type CreateSupportCacheDeps = {
  runtime: Parameters<typeof structuredAgentCreateSupportAt>[0]['runtime']
  accountHome: Parameters<typeof structuredAgentCreateSupportAt>[0]['accountHome']
  readSettings: () => LaunchEnvironmentSettings
  resolveWorktreeLocation: (selector: string) => Promise<AgentSessionExecutionLocation>
  resolveWorktreePath: (selector: string) => Promise<string>
  resolveRepoLocation: (repoSelector: string) => Promise<{
    placeKey: string
    location: AgentSessionExecutionLocation
    path: string
  }>
}

async function resolveCreateSupportPlace(
  place: string | { repo: string },
  deps: Pick<
    CreateSupportCacheDeps,
    'resolveWorktreeLocation' | 'resolveWorktreePath' | 'resolveRepoLocation'
  >
) {
  if (typeof place === 'string') {
    return {
      placeKey: `w:${place}`,
      location: await deps.resolveWorktreeLocation(place),
      workspacePath: () => deps.resolveWorktreePath(place)
    }
  }
  const repo = await deps.resolveRepoLocation(place.repo)
  return {
    placeKey: repo.placeKey,
    location: repo.location,
    workspacePath: async () => repo.path
  }
}

export async function runCachedStructuredCreateSupport(
  cache: StructuredCreateSupportCache,
  place: string | { repo: string },
  agent: StructuredAgentId,
  options: StructuredAgentCreateSupportOptions | undefined,
  deps: CreateSupportCacheDeps
): Promise<CreateSupportResult> {
  const [resolved, resolvedHome] = await Promise.all([
    resolveCreateSupportPlace(place, deps),
    options?.requireChatToolIdentity ? deps.accountHome() : Promise.resolve(undefined)
  ])
  return cache.run(
    {
      placeKey: resolved.placeKey,
      location: resolved.location,
      agent,
      options,
      accountHome: resolvedHome ?? null,
      readSettings: deps.readSettings
    },
    () =>
      structuredAgentCreateSupportAt({
        ...options,
        agent,
        runtime: deps.runtime,
        accountHome: resolvedHome ? async () => resolvedHome : deps.accountHome,
        location: resolved.location,
        workspacePath: resolved.workspacePath
      })
  )
}
