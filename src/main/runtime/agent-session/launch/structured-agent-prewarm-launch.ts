import { withSupportedCodexCli } from '../../../codex/structured/launch/codex-cli-installation-error'
import { CODEX_STRUCTURED_AGENT } from '../../../codex/structured/launch/codex-structured-agent-definition'
import type { CodexStructuredLaunch } from '../../../codex/structured/session-lifecycle/codex-structured-session-state'
import type { StructuredAgentDefinition } from '../../../native-chat/agent-session-wire/providers/structured-agent-definition'
import * as visuals from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { sealStructuredLaunchChildAsync } from '../environment/structured-session-child-env'
import type { StructuredAgentAdapterContext } from '../installation/structured-agent-runtime-registration-types'
import { admittedRecord } from './structured-agent-launch-record-admission'
import {
  composeStructuredLaunch,
  composedPart,
  structuredAgentLaunchSources,
  type StructuredAgentLaunchPartResolver,
  type StructuredAgentLaunchResolver,
  type StructuredAgentLaunchSources
} from './structured-agent-launch-composition'

/** Resolves the sealed shared-server launch shape for an at-rest prewarm without mutating store pins, relay fronts, or scratch folders. */
export function composeStructuredLaunchPrewarm<L>(
  definition: StructuredAgentDefinition,
  base: StructuredAgentLaunchSources,
  part: StructuredAgentLaunchPartResolver<L>
): StructuredAgentLaunchResolver<L> {
  return async (input) => {
    const { identity, spawnToken, permissionMode } = input
    const resolved = await composedPart(definition, base, part, {
      identity,
      ...(permissionMode ? { permissionMode } : {})
    })
    try {
      const record = admittedRecord(definition, base.store, identity.sessionId)
      const sessionEnv = base.resolveSessionEnv ? await base.resolveSessionEnv(record) : null
      const child = await sealStructuredLaunchChildAsync({
        agent: definition.agent,
        sessionId: identity.sessionId,
        spawnToken,
        env: resolved.env,
        inheritedEnvToDelete: resolved.inheritedEnvToDelete,
        explicitLaunchEnv: resolved.explicitLaunchEnv,
        sessionEnv,
        cliRuntimeCommand: resolved.cliRuntimeCommand,
        logger: base.logger
      })
      return {
        ...resolved.launch,
        cwd: resolved.cwd,
        env: child.env,
        envToDelete: child.envToDelete,
        commandEnv: { ...resolved.commandEnv, ...child.commandEnv }
      }
    } finally {
      await resolved.launch.release?.().catch(() => undefined)
    }
  }
}

export function structuredAgentPrewarmLaunchSources(
  context: Pick<StructuredAgentAdapterContext, 'deps' | 'store' | 'environment'>
): StructuredAgentLaunchSources {
  const base = structuredAgentLaunchSources(context)
  const { deps } = context
  return {
    ...base,
    store: {
      selectWritableRecord: (id) => context.store.selectWritableRecord(id),
      requireWritableRecord: (id) => context.store.requireWritableRecord(id),
      pinLaunchDirectory: async (id) => context.store.requireWritableRecord(id)
    },
    prepareLaunch: undefined,
    prepareSelectedCodexHomeForChat: undefined,
    prepareVisuals: deps.nativeChatVisuals
      ? visuals.createDryRunNativeChatVisualsDelivery({
          stateDirectory: deps.stateDirectory,
          isEnabled: deps.nativeChatVisuals.isEnabled
        })
      : undefined
  }
}

export function createCodexLaunchResolvers(
  context: StructuredAgentAdapterContext,
  part: StructuredAgentLaunchPartResolver<CodexStructuredLaunch>
): {
  resolveLaunch: StructuredAgentLaunchResolver<CodexStructuredLaunch>
  resolvePrewarmLaunch: StructuredAgentLaunchResolver<CodexStructuredLaunch>
} {
  const { readCodexInstallation } = context.deps
  return {
    resolveLaunch: withSupportedCodexCli(
      composeStructuredLaunch(CODEX_STRUCTURED_AGENT, structuredAgentLaunchSources(context), part),
      readCodexInstallation
    ),
    resolvePrewarmLaunch: withSupportedCodexCli(
      composeStructuredLaunchPrewarm(
        CODEX_STRUCTURED_AGENT,
        structuredAgentPrewarmLaunchSources(context),
        part
      ),
      readCodexInstallation
    )
  }
}
