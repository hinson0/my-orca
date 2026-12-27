import { memo, useMemo, type ComponentProps } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { NativeChatComposerWorkspace } from './NativeChatComposerWorkspace'
import type { NativeChatNewWorktreeToggleState } from '../submit/native-chat-structured-composer-transport'

type WorkspaceProps = ComponentProps<typeof NativeChatComposerWorkspace>

// Session updates replace the transport even when the workspace stays the same.
export function useWorkspaceProps(
  terminalTabId: string,
  transport:
    | (WorkspaceProps['structuredTransport'] & {
        newWorktreeToggle?: NativeChatNewWorktreeToggleState
      })
    | undefined,
  isWorking: boolean
): WorkspaceProps {
  const structured = transport !== undefined
  const worktreeId = transport?.worktreeId
  const runtimeEnvironmentId = transport?.runtimeEnvironmentId ?? null
  const pendingCreationId = transport?.pendingCreationId
  const newWorktreeToggle = transport?.newWorktreeToggle
  return useMemo(
    () => ({
      terminalTabId,
      isWorking,
      newWorktreeToggle,
      structuredTransport: structured
        ? { worktreeId, runtimeEnvironmentId, pendingCreationId }
        : undefined
    }),
    [
      terminalTabId,
      isWorking,
      newWorktreeToggle,
      structured,
      worktreeId,
      runtimeEnvironmentId,
      pendingCreationId
    ]
  )
}

export const NativeChatComposerDetails = memo(function NativeChatComposerDetails(
  props: WorkspaceProps
): React.JSX.Element | null {
  const shown = useAppStoreKey(
    'settings',
    (settings) => settings?.nativeChatComposerDetails === true
  )
  return shown || props.newWorktreeToggle ? <NativeChatComposerWorkspace {...props} /> : null
})
