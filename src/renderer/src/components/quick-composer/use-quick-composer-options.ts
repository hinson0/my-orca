import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { firstFrameOptionState } from '@/components/native-chat/session/options/structured/structured-agent-session-option-first-frame'
import { structuredAgentSessionFirstFrameOptionState } from '../../../../shared/agent-session/options/view/structured-agent-session-first-frame'
import { structuredAgentSessionSeedCatalog } from '../../../../shared/agent-session/options/model-catalog/structured-agent-session-seed-catalog'
import {
  applyStructuredAgentSessionModelCatalog,
  settleStructuredAgentSessionBuiltinCatalog,
  type StructuredAgentSessionOptionState
} from '../../../../shared/agent-session/options/structured-agent-session-options'
import { structuredLaunchSeedOptions } from '../../../../shared/native-chat/input/session-options/native-chat-session-option-defaults'
import { joinHostModelListingWait } from '../../../../shared/agent-session/options/model-catalog/host-model-listing-waits'
import {
  structuredAgentSessionHostKey,
  useStructuredAgentSessionHostCapabilityState
} from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { AGENT_SESSION_MODEL_EFFORT_DISCOVERY_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { usesModelSpecificAcpEfforts } from '../../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import {
  structuredAgentSessionOptionView,
  structuredAgentSessionShownSnapshot
} from '../../../../shared/agent-session/options/view/structured-agent-session-option-view'
import { canSetStructuredAgentSessionOption } from '../../../../shared/agent-session/options/view/structured-agent-session-option-snapshot'
import { encodeStructuredAgentSessionOptionValue } from '../../../../shared/agent-session/options/selection/structured-agent-session-option-codec'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { SessionOptionsSurface } from '../../../../shared/native-chat/input/native-chat-session-options'
import { useHarnessSwitchAvailability } from '@/components/native-chat/session/options/structured/use-harness-switch-availability'
import type { NativeChatHarnessSwitchControl } from '@/components/native-chat/session/options/structured/use-native-chat-harness-switch'
import { useQuickComposerStore } from './quick-composer-store'

export function useQuickComposerOptions(
  agent: TuiAgent,
  sessionOptions: Readonly<Record<string, string>>,
  executionHostId: ExecutionHostId
) {
  const target = useMemo(
    () => structuredAgentSessionTargetForHost(executionHostId),
    [executionHostId]
  )
  const key = JSON.stringify([executionHostId, agent])
  const [catalog, setCatalog] = useState<{
    key: string
    state: StructuredAgentSessionOptionState
  } | null>(null)
  const [demand, setDemand] = useState(0)
  const settings = useAppStoreKey('settings')
  const launchSeed = useMemo(
    () =>
      target?.kind === 'local' ? structuredLaunchSeedOptions(settings, agent, 'chat') : undefined,
    [agent, settings, target?.kind]
  )
  const seedsModel = launchSeed?.model !== undefined
  const seed = useMemo(
    () =>
      target
        ? firstFrameOptionState(agent, target, { newLaunch: true, seedsModel })
        : settleStructuredAgentSessionBuiltinCatalog(
            structuredAgentSessionFirstFrameOptionState(
              agent,
              structuredAgentSessionSeedCatalog(agent),
              undefined,
              { newLaunch: true }
            ),
            false
          ),
    [agent, seedsModel, target]
  )
  const canDiscoverEfforts =
    useStructuredAgentSessionHostCapabilityState(
      usesModelSpecificAcpEfforts(agent) ? target : null,
      AGENT_SESSION_MODEL_EFFORT_DISCOVERY_CAPABILITY
    ) === 'supported'
  const selectedModel = canDiscoverEfforts ? (sessionOptions.model ?? launchSeed?.model) : undefined
  const selectedModelRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    selectedModelRef.current = selectedModel
  }, [selectedModel])
  const baseStateRef = useRef<{ loading: boolean; attempted: Set<string> }>({
    loading: false,
    attempted: new Set()
  })

  useEffect(() => {
    if (!target || !seed) {
      return
    }
    const baseState = { loading: true, attempted: new Set<string>() }
    baseStateRef.current = baseState
    const initialModel = selectedModelRef.current
    let sentInitialModel = false
    return joinHostModelListingWait(
      `quick-composer\u0000${structuredAgentSessionHostKey(target)}\u0000${agent}`,
      () => {
        sentInitialModel = true
        return callStructuredAgentSession<AgentSessionModelCatalogResult>(
          target,
          'agentSession.modelCatalog',
          {
            agent,
            ...(initialModel ? { selectedModel: initialModel } : {}),
            waitForListing: true
          }
        )
      },
      (answer) => {
        if (!answer || !answer.listingInProgress) {
          baseState.loading = false
          if (sentInitialModel && initialModel && answer && !answer.listingInProgress) {
            baseState.attempted.add(initialModel)
          }
        }
        if (!answer) {
          console.warn('[quick-composer] model catalog load failed', { target, agent })
        }
        setCatalog((previous) => ({
          key,
          state: answer
            ? applyStructuredAgentSessionModelCatalog(
                seed,
                structuredAgentSessionSeedCatalog(agent),
                answer,
                { newLaunch: true }
              )
            : settleStructuredAgentSessionBuiltinCatalog(
                previous?.key === key ? previous.state : seed,
                false
              )
        }))
      }
    )
  }, [agent, demand, key, seed, target])

  const currentCatalog = catalog?.key === key ? catalog.state : null
  const demandedModel =
    canDiscoverEfforts &&
    selectedModel &&
    currentCatalog &&
    currentCatalog.catalogSource === 'host' &&
    !currentCatalog.listingInProgress &&
    currentCatalog.catalog?.models.some(
      (row) => row.id === selectedModel && row.effortsKnown === false
    )
      ? selectedModel
      : undefined

  useEffect(() => {
    if (!target || !seed || !demandedModel || !currentCatalog) {
      return
    }
    const baseState = baseStateRef.current
    if (baseState.loading || baseState.attempted.has(demandedModel)) {
      return
    }
    return joinHostModelListingWait(
      `quick-composer\u0000${structuredAgentSessionHostKey(target)}\u0000${agent}\u0000${demandedModel}`,
      () =>
        callStructuredAgentSession<AgentSessionModelCatalogResult>(
          target,
          'agentSession.modelCatalog',
          { agent, selectedModel: demandedModel, waitForListing: true }
        ),
      (answer) => {
        if (!answer) {
          console.warn('[quick-composer] effort discovery failed', { target, agent, demandedModel })
          baseState.attempted.add(demandedModel)
          return
        }
        if (answer.listingInProgress) {
          return
        }
        baseState.attempted.add(demandedModel)
        if (answer.origin === 'unknown') {
          console.warn('[quick-composer] effort discovery returned unknown', {
            target,
            agent,
            demandedModel
          })
          return
        }
        setCatalog({
          key,
          state: applyStructuredAgentSessionModelCatalog(
            seed,
            structuredAgentSessionSeedCatalog(agent),
            answer,
            { newLaunch: true }
          )
        })
      }
    )
  }, [agent, currentCatalog, demand, demandedModel, key, seed, target])

  const state = currentCatalog ?? seed
  const snapshot = useMemo(
    () =>
      state
        ? structuredAgentSessionShownSnapshot(
            structuredAgentSessionOptionView(state, launchSeed, sessionOptions)
          )
        : [],
    [launchSeed, sessionOptions, state]
  )

  const surface = useMemo<SessionOptionsSurface>(
    () => ({
      getSnapshot: () => snapshot,
      demandModelCatalog: () => setDemand((count) => count + 1),
      admits: (id, value) =>
        Boolean(state && canSetStructuredAgentSessionOption(state, id, value, snapshot)),
      setOption: async (id, value) => {
        const encoded = encodeStructuredAgentSessionOptionValue(id, value)
        if (
          encoded !== null &&
          state &&
          canSetStructuredAgentSessionOption(state, id, value, snapshot)
        ) {
          useQuickComposerStore.getState().setSessionOption(id, encoded)
        }
        return { snapshot }
      },
      invokeAction: async () => ({ snapshot }),
      subscribe: () => () => {}
    }),
    [snapshot, state]
  )

  const { released, supported, unavailable } = useHarnessSwitchAvailability(target)
  const switchTo = useCallback(
    async (nextAgent: string, nextOptions?: Readonly<Record<string, string>>): Promise<boolean> => {
      if (!released || !isTuiAgent(nextAgent)) {
        return false
      }
      if (unavailable) {
        return nextAgent === agent
      }
      if (!supported) {
        return false
      }
      useQuickComposerStore.getState().setAgent(nextAgent, nextOptions)
      return true
    },
    [agent, released, supported, unavailable]
  )

  const harnessSwitch = useMemo<NativeChatHarnessSwitchControl | null>(() => {
    if (!target || !released || !supported) {
      return null
    }
    return {
      activeAgent: agent,
      pendingSwitch: null,
      selectedAgent: agent,
      switching: false,
      target,
      ...(unavailable ? { unavailable } : {}),
      switchTo
    }
  }, [agent, released, supported, switchTo, target, unavailable])

  return { surface, snapshot, harnessSwitch }
}
