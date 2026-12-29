import { access, constants } from 'node:fs/promises'
import { assertStructuredAgentResolutionCurrent } from '../../native-chat/agent-launch/structured-agent-command-resolution'
import type { parseCliVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { onAgentCliUpdateFinished } from '../../agent-cli-update/agent-cli-update-events'
import { onAgentsRefreshedOnHost } from '../../preflight/agents-refreshed-on-host'
import { isPermissionError } from '../../filesystem/permission-errors'
import type { AgentCliVersionInput, AgentCliVersionProbeOutcome } from './agent-cli-version-probe'
import {
  resolveBareWindowsDiscoveryProgram,
  resolveVersionCacheDescriptor,
  resolveVersionProbeSpawn,
  statVersionCacheTarget,
  type ReadyVersionProbeSpawn,
  type ResolvedVersionProbeSpawn
} from './agent-cli-version-target'

export { resolveBareWindowsDiscoveryProgram, resolveVersionProbeSpawn }
export type { ReadyVersionProbeSpawn, ResolvedVersionProbeSpawn }

const DYNAMIC_SHIM_TTL_MS = 2_000

type CachedCliVersionEntry = {
  version: string
  generation: number
  expiresAt: number
}

const versionCache = new BoundedMap<string, CachedCliVersionEntry>({ maxEntries: 256 })
const inFlightVersionReads = new Map<string, Promise<AgentCliVersionProbeOutcome>>()
const parserIds = new WeakMap<typeof parseCliVersion, number>()
let nextParserId = 1
let versionCacheGeneration = 0
let invalidationListenersBound = false

function parserCacheId(parseVersion: typeof parseCliVersion): number {
  let id = parserIds.get(parseVersion)
  if (id === undefined) {
    id = nextParserId++
    parserIds.set(parseVersion, id)
  }
  return id
}

function clearVersionCache(): void {
  versionCacheGeneration += 1
  versionCache.clear()
  inFlightVersionReads.clear()
}

function bindVersionCacheInvalidation(): void {
  if (invalidationListenersBound) {
    return
  }
  invalidationListenersBound = true
  onAgentCliUpdateFinished(clearVersionCache)
  onAgentsRefreshedOnHost(clearVersionCache)
}

export async function readCachedVersionWithProbe(
  input: AgentCliVersionInput,
  parseVersion: typeof parseCliVersion,
  rawProbe: (
    input: AgentCliVersionInput,
    parseVersion: typeof parseCliVersion,
    preResolved?: ReadyVersionProbeSpawn
  ) => Promise<AgentCliVersionProbeOutcome>,
  warnCwdDenied: (program: string, error: unknown) => void,
  shouldCache?: (version: string) => boolean
): Promise<AgentCliVersionProbeOutcome> {
  bindVersionCacheInvalidation()
  assertStructuredAgentResolutionCurrent(input.operation)
  const descriptor = await resolveVersionCacheDescriptor(input)
  assertStructuredAgentResolutionCurrent(input.operation)
  if (descriptor.kind === 'absent') {
    return { version: null, started: false }
  }
  if (descriptor.kind === 'unreadable') {
    return rawProbe(input, parseVersion, descriptor.resolved)
  }
  const verifyCwd = async (version: string): Promise<AgentCliVersionProbeOutcome> => {
    if (!input.cwd) {
      return { version }
    }
    const cwdError = await access(input.cwd, constants.X_OK).then(
      () => null,
      (error: unknown) => error
    )
    assertStructuredAgentResolutionCurrent(input.operation)
    if (!cwdError) {
      return { version }
    }
    if (isPermissionError(cwdError)) {
      warnCwdDenied(input.program, cwdError)
      return { version: null, started: false, cwdAccessDenied: true }
    }
    return rawProbe(input, parseVersion, descriptor.resolved)
  }
  const cacheKey = JSON.stringify([parserCacheId(parseVersion), descriptor.key])
  const cached = versionCache.get(cacheKey)
  if (cached && cached.generation === versionCacheGeneration && Date.now() < cached.expiresAt) {
    if (shouldCache?.(cached.version) !== false) {
      return verifyCwd(cached.version)
    }
    versionCache.delete(cacheKey)
  }
  const inFlightKey = !input.operation ? JSON.stringify([cacheKey, input.timeoutMs ?? 5_000]) : null
  const existing = inFlightKey ? inFlightVersionReads.get(inFlightKey) : undefined
  if (existing) {
    const shared = await existing
    // Failures may stem from the first caller's unreadable or missing cwd, so re-probe on our own input.
    return shared.version !== null
      ? verifyCwd(shared.version)
      : rawProbe(input, parseVersion, descriptor.resolved)
  }
  const generationAtStart = versionCacheGeneration
  const run = (async () => {
    const probed = await rawProbe(input, parseVersion, descriptor.resolved)
    if (
      probed.version !== null &&
      shouldCache?.(probed.version) !== false &&
      versionCacheGeneration === generationAtStart
    ) {
      const after = await statVersionCacheTarget(
        descriptor.resolved,
        input.prefixArgs ?? [],
        input.cwd ?? process.cwd()
      )
      if (after.kind === 'resolved' && after.key === descriptor.key) {
        versionCache.set(cacheKey, {
          version: probed.version,
          generation: generationAtStart,
          expiresAt: descriptor.dynamicShim
            ? Date.now() + DYNAMIC_SHIM_TTL_MS
            : Number.POSITIVE_INFINITY
        })
      }
    }
    return probed
  })()
  if (inFlightKey) {
    inFlightVersionReads.set(inFlightKey, run)
  }
  try {
    return await run
  } finally {
    if (inFlightKey && inFlightVersionReads.get(inFlightKey) === run) {
      inFlightVersionReads.delete(inFlightKey)
    }
  }
}
