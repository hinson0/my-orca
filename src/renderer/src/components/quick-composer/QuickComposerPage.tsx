import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { useShallow } from '@/store/shallow'
import { parseRoutableExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { PaneCard } from '@/components/tab-group/panel/PaneCard'
import { useRepoMap } from '@/store/repos/use-repository-catalog'
import { NativeChatComposer } from '@/components/native-chat/composer/NativeChatComposer'
import type { NativeChatComposerHandle } from '@/components/native-chat/composer/native-chat-composer-types'
import type { NativeChatStructuredComposerTransport } from '@/components/native-chat/composer/submit/native-chat-structured-composer-transport'
import { usePreLaunchComposerCommandDispatch } from '@/components/native-chat/composer/submit/use-pre-launch-composer-command-dispatch'
import { useNativeChatComposerError } from '@/components/native-chat/composer/controls/use-native-chat-composer-notice'
import type { NativeChatComposerNotice } from '@/components/native-chat/composer/controls/native-chat-composer-notice'
import { NativeChatPaneFileDropSurface } from '@/components/native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import { NATIVE_CHAT_APPEARANCE_ROOT_CLASS } from '@/components/native-chat/appearance/native-chat-appearance-style'
import { useNativeChatStoreAppearanceStyle } from '@/components/native-chat/appearance/use-native-chat-store-appearance-style'
import {
  normalizeSyntaxColorScheme,
  SyntaxColorSchemeContext
} from '@/lib/syntax-highlighting/syntax-color-scheme'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  QUICK_COMPOSER_DRAFT_SCOPE_KEY,
  resolveQuickComposerDiscoveryScope
} from './quick-composer-context'
import {
  buildHostOptions,
  buildProjectOptions,
  listExistingWorkspacesForTarget
} from './quick-composer-catalog'
import { useQuickComposerStore } from './quick-composer-store'
import { useQuickComposerOptions } from './use-quick-composer-options'
import { submitQuickComposerMessage } from './quick-composer-submit'
import { QuickComposerTargetBar } from './QuickComposerTargetBar'

const NO_COMMAND_CAUSES = {
  working: false,
  prompt: false,
  background: false,
  sending: false,
  retry: false
} as const

async function runGuardedQuickComposerSend(args: {
  sendingRef: { current: boolean }
  setSending: (sending: boolean) => void
  reportComposerError: (error: null) => void
  text: string
  attachments: Parameters<NativeChatStructuredComposerTransport['send']>[1]
  request: Parameters<NativeChatStructuredComposerTransport['send']>[2]
}): Promise<boolean> {
  if (args.sendingRef.current) {
    return false
  }
  args.sendingRef.current = true
  args.setSending(true)
  args.reportComposerError(null)
  try {
    return await submitQuickComposerMessage({
      text: args.text,
      attachments: args.attachments,
      request: args.request
    })
  } finally {
    args.sendingRef.current = false
    args.setSending(false)
  }
}

export default function QuickComposerPage(): React.JSX.Element {
  const t = useTranslate()
  const appearanceStyle = useNativeChatStoreAppearanceStyle()
  const syntaxColorScheme = normalizeSyntaxColorScheme(appearanceStyle.colorScheme)
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const sendingRef = useRef(false)
  const { composerError, reportComposerError } = useNativeChatComposerError(NO_COMMAND_CAUSES)
  const [sending, setSending] = useState(false)

  const target = useQuickComposerStore((s) => s.target)
  const agent = useQuickComposerStore((s) => s.agent)
  const sessionOptions = useQuickComposerStore((s) => s.sessionOptions)
  const notice = useQuickComposerStore((s) => s.notice)
  const focusNonce = useQuickComposerStore((s) => s.focusNonce)
  const selectHost = useQuickComposerStore((s) => s.selectHost)
  const setTarget = useQuickComposerStore((s) => s.setTarget)

  const repoMap = useRepoMap()
  const { repos, projectGroups, folderWorkspaces, worktreesByRepo, environments, sshLabels } =
    useAppStoreFields(
      [
        'repos',
        'projectGroups',
        'folderWorkspaces',
        'worktreesByRepo',
        'runtimeEnvironments',
        'sshTargetLabels'
      ],
      useShallow((s) => ({
        repos: s.repos,
        projectGroups: s.projectGroups,
        folderWorkspaces: selectFolderWorkspaces(s),
        worktreesByRepo: selectWorktreesByRepo(s),
        environments: s.runtimeEnvironments,
        sshLabels: s.sshTargetLabels
      }))
    )

  const localHostLabel = t('quickComposer.localHost', 'Local')
  const hostOptions = useMemo(
    () => buildHostOptions(localHostLabel, environments, sshLabels),
    [environments, localHostLabel, sshLabels]
  )
  const projectOptions = useMemo(
    () => buildProjectOptions(repos, projectGroups, folderWorkspaces, worktreesByRepo),
    [folderWorkspaces, projectGroups, repos, worktreesByRepo]
  )
  const existingWorkspaces = useMemo(
    () => listExistingWorkspacesForTarget(target, worktreesByRepo, folderWorkspaces),
    [folderWorkspaces, target, worktreesByRepo]
  )

  const options = useQuickComposerOptions(agent, sessionOptions, target.hostId)
  const { dispatchCommand, optionPickerRequest } = usePreLaunchComposerCommandDispatch({
    agent,
    optionsSurface: options.surface,
    optionSnapshot: options.snapshot
  })
  const discoveryScope = useMemo(
    () => resolveQuickComposerDiscoveryScope(target, repos, worktreesByRepo),
    [repos, target, worktreesByRepo]
  )
  const commandDiscoveryTarget = useMemo(
    () => structuredAgentSessionTargetForHost(target.hostId),
    [target.hostId]
  )

  const handleSend = useCallback(
    async (
      text: string,
      attachments: Parameters<NativeChatStructuredComposerTransport['send']>[1],
      request: Parameters<NativeChatStructuredComposerTransport['send']>[2]
    ) =>
      runGuardedQuickComposerSend({
        sendingRef,
        setSending,
        reportComposerError,
        text,
        attachments,
        request
      }),
    [reportComposerError]
  )

  const parsedHost = parseRoutableExecutionHostId(target.hostId)
  const supportsDirectAttachments = target.kind === 'git' && target.mode === 'new'
  const transport = useMemo<NativeChatStructuredComposerTransport>(
    () => ({
      capturePresentation: () => () => true,
      dispatchCommand,
      send: handleSend,
      sendOut: sending,
      acceptsImages: supportsDirectAttachments,
      optionsSurface: options.surface,
      optionSnapshot: options.snapshot,
      optionPickerRequest,
      harnessSwitch: options.harnessSwitch,
      ...(discoveryScope.worktreeId ? { worktreeId: discoveryScope.worktreeId } : {}),
      launchExecutionHostId: discoveryScope.executionHostId,
      commandDiscoveryTarget,
      onError: reportComposerError,
      runtime: parsedHost?.kind === 'runtime' ? 'remote' : 'local',
      sessionId: QUICK_COMPOSER_DRAFT_SCOPE_KEY,
      attachmentStagingScope: QUICK_COMPOSER_DRAFT_SCOPE_KEY,
      runtimeEnvironmentId: parsedHost?.kind === 'runtime' ? parsedHost.environmentId : null
    }),
    [
      commandDiscoveryTarget,
      discoveryScope.executionHostId,
      discoveryScope.worktreeId,
      dispatchCommand,
      handleSend,
      optionPickerRequest,
      options.harnessSwitch,
      options.snapshot,
      options.surface,
      parsedHost,
      reportComposerError,
      sending,
      supportsDirectAttachments
    ]
  )

  const notices = useMemo<NativeChatComposerNotice[]>(
    () => (composerError ? [{ key: 'composer-error', kind: 'error', ...composerError }] : []),
    [composerError]
  )

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      composerRef.current?.focus({ caretAtEnd: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusNonce])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-background">
      <PaneCard>
        <NativeChatPaneFileDropSurface className="relative flex min-h-0 w-full flex-1 flex-col">
          <div
            data-native-chat-root="true"
            className={cn(
              NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
              appearanceStyle.colorScheme === 'dark'
                ? 'nc-d'
                : appearanceStyle.colorScheme === 'light'
                  ? 'nc-l'
                  : undefined,
              'flex min-h-0 w-full flex-1 flex-col [container-type:size]'
            )}
            style={appearanceStyle}
            data-native-chat-scheme={appearanceStyle.colorScheme}
          >
            <SyntaxColorSchemeContext.Provider value={syntaxColorScheme}>
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-chat-canvas px-6 pb-16 pt-8">
                <div className="flex w-full max-w-[720px] flex-col gap-2.5">
                  <QuickComposerTargetBar
                    target={target}
                    notice={notice}
                    hostOptions={hostOptions}
                    projectOptions={projectOptions}
                    existingWorkspaces={existingWorkspaces}
                    repoMap={repoMap}
                    worktreesByRepo={worktreesByRepo}
                    onSelectHost={selectHost}
                    onSelectTarget={setTarget}
                  />
                  <div className="overflow-hidden rounded-xl border border-chat-composer-border bg-chat-composer-surface">
                    <NativeChatComposer
                      ref={composerRef}
                      terminalTabId={QUICK_COMPOSER_DRAFT_SCOPE_KEY}
                      paneKey={`${QUICK_COMPOSER_DRAFT_SCOPE_KEY}:composer`}
                      draftScopeKey={QUICK_COMPOSER_DRAFT_SCOPE_KEY}
                      targetPtyId={null}
                      agent={agent}
                      structuredTransport={transport}
                      notices={notices}
                      workspacePending
                    />
                  </div>
                </div>
              </div>
            </SyntaxColorSchemeContext.Provider>
          </div>
        </NativeChatPaneFileDropSurface>
      </PaneCard>
    </div>
  )
}
