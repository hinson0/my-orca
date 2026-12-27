import { useMemo, type Ref } from 'react'
import { useAppStore } from '@/store'
import { parseRoutableExecutionHostId } from '#shared/execution-host/execution-host'
import { formatNativeChatFileReference } from '../../../../shared/native-chat/input/composer/agent-image-paste'
import { useTranslate } from '@/i18n/use-translate'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { NativeChatComposer } from '../native-chat/composer/NativeChatComposer'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import type { NativeChatStructuredComposerTransport } from '../native-chat/composer/submit/native-chat-structured-composer-transport'
import type { NativeChatComposerNotice } from '../native-chat/composer/controls/native-chat-composer-notice'
import { useNativeChatComposerError } from '../native-chat/composer/controls/use-native-chat-composer-notice'
import { nativeChatLaunchPromptDraftScopeKey } from '@/store/native-chat/drafts/native-chat-launch-draft-source'
import {
  readNativeChatComposerDraft,
  clearNativeChatComposerDraftIfUnchanged
} from '@/store/native-chat/drafts/native-chat-composer-draft-store'
import { getNativeChatAgentProfile } from '../../../../shared/native-chat/input/commands/native-chat-agent-profiles'
import type { SessionOptionsSurface } from '../../../../shared/native-chat/input/native-chat-session-options'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

const NO_OPTIONS_SURFACE: SessionOptionsSurface = {
  getSnapshot: () => [],
  setOption: async () => ({ snapshot: [] }),
  invokeAction: async () => ({ snapshot: [] }),
  subscribe: () => () => {}
}
const NO_COMMAND_CAUSES = {
  working: false,
  prompt: false,
  background: false,
  sending: false,
  retry: false
} as const

function explicitEntryHostId(entry: AgentPickerEntry): string | undefined {
  return entry.draftTarget?.executionHostId ?? entry.rows[0]?.executionHostId
}

/** One prompt per agent and workspace owner, kept while the panel closes and reopens. */
export function agentLaunchPromptScopeKey(entry: AgentPickerEntry): string {
  return nativeChatLaunchPromptDraftScopeKey(
    entry.worktreeId ?? '',
    entry.agent,
    parseRoutableExecutionHostId(explicitEntryHostId(entry))?.id ?? 'local'
  )
}

/** The chat composer as a launch's first prompt: sending it is the launch, so nothing reaches a session. */
export function AgentLaunchPromptComposer({
  entry,
  composerRef,
  disabled,
  onLaunch
}: {
  entry: AgentPickerEntry
  composerRef: Ref<NativeChatComposerHandle>
  disabled?: boolean
  onLaunch: (prompt: string) => boolean | void | Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const { worktreeId } = entry
  const rawExplicitHostId = explicitEntryHostId(entry)
  const explicitHost = useMemo(
    () => parseRoutableExecutionHostId(rawExplicitHostId),
    [rawExplicitHostId]
  )
  const scopeKey = nativeChatLaunchPromptDraftScopeKey(
    worktreeId ?? '',
    entry.agent,
    explicitHost?.id ?? 'local'
  )
  const knownStoreHostId = useAppStore((state) =>
    explicitHost ? explicitHost.id : getKnownExecutionHostIdForWorktree(state, worktreeId)
  )
  const resolvedHost = useMemo(
    () => explicitHost ?? parseRoutableExecutionHostId(knownStoreHostId),
    [explicitHost, knownStoreHostId]
  )
  const runtimeEnvironmentId = resolvedHost?.kind === 'runtime' ? resolvedHost.environmentId : null
  const { composerError, reportComposerError } = useNativeChatComposerError(NO_COMMAND_CAUSES)
  const transport = useMemo(
    (): NativeChatStructuredComposerTransport => ({
      capturePresentation: () => () => true,
      // Commands go to the agent in its first prompt, as typed.
      dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
      send: (text, _attachments, request) => {
        // Launches carry text only; name the exact selected files instead of losing skill identity.
        const skills = request?.skills ?? []
        const prompt = skills.length
          ? `${text}\n\nUse these selected skill files:\n${skills
              .map(({ name, path }) => `${name}: ${formatNativeChatFileReference(path)}`)
              .join('\n')}`
          : text
        const result = onLaunch(prompt)
        return result instanceof Promise ? result : result !== false
      },
      optionsSurface: NO_OPTIONS_SURFACE,
      optionSnapshot: [],
      // A launch carries text: an attached image goes by its path, as for agents without image input.
      acceptsImages: false,
      ...(worktreeId ? { worktreeId } : {}),
      ...(resolvedHost ? { launchExecutionHostId: resolvedHost.id } : {}),
      onError: reportComposerError,
      runtime: runtimeEnvironmentId ? 'remote' : 'local',
      sessionId: scopeKey,
      runtimeEnvironmentId,
      // A paired server holds no session for this prompt to upload a file into yet.
      ...(runtimeEnvironmentId ? { sessionPending: true } : {})
    }),
    [onLaunch, reportComposerError, resolvedHost, runtimeEnvironmentId, scopeKey, worktreeId]
  )
  const notices = useMemo(
    (): NativeChatComposerNotice[] =>
      composerError ? [{ key: 'composer-error', kind: 'error', ...composerError }] : [],
    [composerError]
  )
  const launchPrompt = useMemo(
    () => ({
      onEmptySubmit: () => {
        const submitted = readNativeChatComposerDraft(scopeKey)
        if (onLaunch('') !== false) {
          clearNativeChatComposerDraftIfUnchanged(scopeKey, submitted)
        }
      },
      placeholder: getNativeChatAgentProfile(entry.agent)
        ? t(
            'agentPicker.launchPromptPlaceholder',
            'What should {{agent}} do? / for skills, @ for files',
            { agent: entry.label }
          )
        : t(
            'agentPicker.launchPromptPlaceholderFilesOnly',
            'What should {{agent}} do? @ for files',
            { agent: entry.label }
          )
    }),
    [entry.agent, entry.label, onLaunch, scopeKey, t]
  )
  return (
    <NativeChatComposer
      ref={composerRef}
      terminalTabId={scopeKey}
      paneKey={scopeKey}
      draftScopeKey={scopeKey}
      targetPtyId={null}
      agent={entry.agent}
      canSend={!disabled}
      structuredTransport={transport}
      notices={notices}
      launchPrompt={launchPrompt}
    />
  )
}
