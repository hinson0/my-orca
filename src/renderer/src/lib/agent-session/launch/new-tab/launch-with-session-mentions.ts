import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import type { useAppStore } from '@/store'
import type { AgentSessionLaunchPlan } from '../routing/agent-session-launch-plan'
import type { LaunchAgentInNewTabArgs } from './launch-agent-in-new-tab-args'
import {
  launchAfterPreparation,
  type AgentTabLaunchOutcome
} from './launch-agent-in-new-tab-host-agents'

export function launchWithSessionMentions(
  store: ReturnType<typeof useAppStore.getState>,
  args: LaunchAgentInNewTabArgs,
  plan: AgentSessionLaunchPlan,
  prompt: string,
  remote: boolean,
  launch: (next: LaunchAgentInNewTabArgs, text: string) => AgentTabLaunchOutcome,
  onFailure?: () => void
) {
  const host =
    args.workspaceExecutionHostId ?? getKnownExecutionHostIdForWorktree(store, args.worktreeId)
  const local =
    !remote &&
    host === 'local' &&
    (args.selectedExecutionHostId ?? plan.executionHostId ?? host) === 'local'
  async function prepare() {
    const { resolveTerminalSessionMentions } =
      await import('@/components/native-chat/composer/submit/native-chat-pty-session-mentions')
    const path = local && store.getKnownWorktreeById(args.worktreeId, 'local')?.path
    const wslDistro = path
      ? (
          await import('@/components/terminal-pane/host-state/terminal-pane-wsl-distro')
        ).resolvePaneWslDistro(store, args.worktreeId, path)
      : null
    const text = await resolveTerminalSessionMentions(prompt, local, wslDistro)
    // Freeze the terminal decision and owner across the await. Keep the draft in args untouched.
    return launch(
      {
        ...args,
        requestId: undefined,
        agentSessionLaunchPlan: plan,
        workspaceExecutionHostId: host ?? undefined
      },
      text
    )
  }
  return launchAfterPreparation(prepare(), args, onFailure)
}
