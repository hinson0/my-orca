import { useMemo } from 'react'
import { Check, Folder, GitBranch, GitCommitHorizontal, Server } from 'lucide-react'
import { useShallow } from '@/store/shallow'
import { toast } from 'sonner'
import { useClipboardTextCopyFeedback } from '@/hooks/clipboard/use-clipboard-text-copy-feedback'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { getLocalFileManagerLabel } from '@/lib/files/os-open/local-file-manager-label'
import { useTranslate } from '@/i18n/use-translate'
import { usePublishedMachineName } from '@/components/machine-identity/use-published-machine-name'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { getWorktreeGitIdentityDisplay } from '../../../../../../shared/worktree/row-display/git-identity-display'
import { parseExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  createNativeChatComposerWorkspaceSelector,
  type NativeChatComposerWorkspaceTarget
} from './native-chat-composer-workspace'
import { getComposerWorkspaceDirectory } from './native-chat-composer-workspace-directory'
import { NativeChatComposerBranchPicker } from './NativeChatComposerBranchPicker'
import { NativeChatNewWorktreeToggle } from './NativeChatNewWorktreeToggle'
import type { NativeChatNewWorktreeToggleState } from '../submit/native-chat-structured-composer-transport'
import { NativeChatSlackMirrorItem } from '../../slack-mirror/NativeChatSlackMirrorItem'
import { NativeChatAntigravityAuthChip } from '../../antigravity-auth/NativeChatAntigravityAuthChip'

// Trim to cap height so flex centering aligns glyphs with icons; clip x only to keep descenders.
const FOOTER_TEXT =
  'min-w-0 overflow-x-clip text-ellipsis text-2xs whitespace-nowrap [text-box:trim-both_cap_alphabetic]'

export function NativeChatComposerWorkspace({
  terminalTabId,
  structuredTransport,
  pendingCreationId,
  isWorking = false,
  newWorktreeToggle
}: {
  terminalTabId: string
  pendingCreationId?: string
  structuredTransport?: NativeChatComposerWorkspaceTarget
  isWorking?: boolean
  newWorktreeToggle?: NativeChatNewWorktreeToggleState
}): React.JSX.Element {
  const t = useTranslate()
  const { worktreeId, runtimeEnvironmentId } = structuredTransport ?? {}
  const creationId = pendingCreationId ?? structuredTransport?.pendingCreationId
  const hasTransport = structuredTransport !== undefined
  const selector = useMemo(
    () =>
      createNativeChatComposerWorkspaceSelector(
        terminalTabId,
        hasTransport
          ? { worktreeId, runtimeEnvironmentId: runtimeEnvironmentId ?? null }
          : undefined,
        creationId,
        t
      ),
    [terminalTabId, worktreeId, runtimeEnvironmentId, hasTransport, creationId, t]
  )
  const {
    worktreeId: rowWorktreeId,
    repoId,
    hostId,
    machine,
    checkout,
    path,
    branch,
    head
  } = useAppStore(useShallow(selector))
  const parsedHost = hostId ? parseExecutionHostId(hostId) : null
  const probedMachineName = useRuntimeHostStatusSelector(
    parsedHost?.kind === 'runtime' ? parsedHost.environmentId : null,
    (entry) => entry?.status?.machineName?.trim() || null
  )
  const displayedMachine =
    parsedHost?.kind === 'runtime' && machine === parsedHost.environmentId
      ? (probedMachineName ?? machine)
      : machine

  const identity = getWorktreeGitIdentityDisplay({ branch, head })
  const label =
    identity?.kind === 'branch'
      ? identity.branchName
      : identity
        ? t(
            'components.native-chat.composerWorkspace.detachedCommit',
            'Commit {{head}} (not a branch)',
            {
              head: identity.shortHead
            }
          )
        : undefined
  const identityCopyValue = identity?.kind === 'branch' ? identity.branchName : head
  const onCopyError = () => {
    toast.error(t('components.native-chat.composerWorkspace.copyFailed', 'Failed to copy'))
  }
  const identityCopy = useClipboardTextCopyFeedback(identityCopyValue ?? '', { onCopyError })
  const copiedLabel = t('components.native-chat.copyMessage.copied', 'Copied')
  const copyIdentityButton =
    identity && label ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-5.5 min-w-0 max-w-full shrink justify-start"
            aria-label={t(
              'components.native-chat.composerWorkspace.copyIdentity',
              'Copy {{value0}}',
              { value0: label }
            )}
            onClick={() => void identityCopy.copyText()}
          >
            {identityCopy.status === 'copied' ? (
              <Check className="size-3 text-status-success" aria-hidden />
            ) : identity.kind === 'branch' ? (
              <GitBranch className="size-3" aria-hidden />
            ) : (
              <GitCommitHorizontal className="size-3" aria-hidden />
            )}
            <span className={`${FOOTER_TEXT} font-mono`}>{label}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {identity.kind === 'detached' ? identity.tooltip : label}
        </TooltipContent>
      </Tooltip>
    ) : null

  return (
    <div className="@container mt-1 flex h-5.5 shrink-0 min-w-0 items-center gap-1.5 px-3 text-2xs text-chat-foreground-faint">
      {hostId && (
        <span
          className={
            identity
              ? 'hidden min-w-0 max-w-40 shrink items-center gap-1 @lg:flex'
              : 'hidden min-w-0 max-w-40 shrink items-center gap-1 @sm:flex'
          }
        >
          <Server className="size-3 shrink-0" aria-hidden />
          {hostId === 'local' ? (
            <LocalMachineName name={displayedMachine ?? ''} />
          ) : (
            <span className={FOOTER_TEXT} title={displayedMachine}>
              {displayedMachine}
            </span>
          )}
        </span>
      )}
      <WorkspaceDirectory
        directory={getComposerWorkspaceDirectory(
          path,
          checkout,
          hostId,
          !isWebClientLocation() &&
            typeof window.api?.shell?.openDirectoryInFileManager === 'function'
        )}
        hasIdentity={Boolean(identity)}
      />
      <span role="status" className="sr-only">
        {identityCopy.status === 'copied' && copiedLabel}
      </span>
      <NativeChatSlackMirrorItem />
      {(identity || newWorktreeToggle) && (
        <div className="flex min-w-[min(100%,calc(var(--spacing)*18))] flex-1 items-center gap-1">
          {identity &&
            (identity.kind === 'branch' &&
            rowWorktreeId &&
            repoId &&
            hostId &&
            path &&
            // Direct SSH ids aren't served by the git switch route; those keep click-to-copy.
            parseExecutionHostId(hostId)?.kind !== 'ssh' ? (
              <NativeChatComposerBranchPicker
                worktreeId={rowWorktreeId}
                worktreePath={path}
                hostId={hostId}
                repoId={repoId}
                branch={identity.branchName}
                turnActive={isWorking}
                textClassName={FOOTER_TEXT}
                fallback={copyIdentityButton}
              />
            ) : (
              copyIdentityButton
            ))}
          {newWorktreeToggle && (
            <NativeChatNewWorktreeToggle
              armed={newWorktreeToggle.armed}
              onToggle={newWorktreeToggle.onToggle}
              textClassName={FOOTER_TEXT}
            />
          )}
        </div>
      )}
      <span className="ml-auto flex min-w-0 shrink items-center empty:hidden">
        <NativeChatAntigravityAuthChip textClassName={FOOTER_TEXT} />
      </span>
    </div>
  )
}

function WorkspaceDirectory({
  directory: { name, path, target },
  hasIdentity
}: {
  directory: ReturnType<typeof getComposerWorkspaceDirectory>
  hasIdentity: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!name) {
    return null
  }
  const className = hasIdentity
    ? 'hidden h-5.5 min-w-0 max-w-56 shrink justify-start @sm:flex'
    : 'inline-flex h-5.5 min-w-0 max-w-56 shrink justify-start'
  const content = (
    <>
      <Folder className="size-3 shrink-0" aria-hidden />
      <span className={FOOTER_TEXT}>{name}</span>
    </>
  )
  const item = target ? (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className={className}
      aria-label={t(
        'components.native-chat.composerWorkspace.openDirectory',
        'Open {{name}} in {{manager}}',
        { name, manager: getLocalFileManagerLabel() }
      )}
      onClick={async () => {
        try {
          const result = await window.api.shell.openDirectoryInFileManager(
            target.path,
            target.hostId
          )
          if (result.ok) {
            return
          }
          if (result.reason === 'launch-unconfirmed') {
            toast.info(
              t(
                'components.native-chat.composerWorkspace.openDirectoryUnconfirmed',
                'The folder may still be opening. Wait a moment.'
              )
            )
            return
          }
        } catch {
          console.warn('[shell:openDirectoryInFileManager] IPC request failed')
        }
        toast.error(
          t(
            'components.native-chat.composerWorkspace.openDirectoryFailed',
            'Could not open the workspace folder.'
          )
        )
      }}
    >
      {content}
    </Button>
  ) : (
    <span className={`${className} items-center gap-1 px-1.5 font-medium`}>{content}</span>
  )
  return path ? (
    <Tooltip>
      <TooltipTrigger asChild>{item}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {path}
      </TooltipContent>
    </Tooltip>
  ) : (
    item
  )
}

function LocalMachineName({ name }: { name: string }): React.JSX.Element {
  const published = usePublishedMachineName(name)
  return (
    <span className={FOOTER_TEXT} title={published ?? undefined}>
      {published}
    </span>
  )
}
