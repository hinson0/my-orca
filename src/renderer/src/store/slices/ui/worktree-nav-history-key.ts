import {
  getTaskSourceCacheScope,
  type TaskSourceContext
} from '#shared/work-items/task-source-context'
import {
  automationsPageLocationKey,
  type AutomationsPageLocation
} from './automations-page-location'

type HistorySimpleView = 'tasks' | 'automations' | 'artifacts' | 'skills' | 'plugins'

type HistoryEntryLike =
  | (string & {})
  | HistorySimpleView
  | {
      kind: 'task-detail'
      source: 'github'
      workItem: { repoId: string; type: string; number: number }
      sourceContext?: TaskSourceContext | null
      initialTab?: 'conversation' | 'checks' | 'files'
    }
  | {
      kind: 'task-detail'
      source: 'linear'
      issue: { workspaceId?: string | null; id: string }
      sourceContext?: TaskSourceContext | null
    }
  | {
      kind: 'task-detail'
      source: 'gitlab'
      workItem: { repoId: string; type: string; number: number }
      sourceContext?: TaskSourceContext | null
    }
  | {
      kind: 'task-detail'
      source: 'jira'
      issue: { siteId?: string | null; key: string }
      sourceContext?: TaskSourceContext | null
    }
  | { kind: 'start-page'; id: number }
  | { kind: 'plugin-page'; tabKey: string }
  | { kind: 'automations-page'; location: AutomationsPageLocation }

const SIMPLE_VIEW_SET = new Set<string>(['tasks', 'automations', 'artifacts', 'skills', 'plugins'])

export function getWorktreeNavHistoryEntryKey(entry: HistoryEntryLike): string {
  if (typeof entry === 'string') {
    return SIMPLE_VIEW_SET.has(entry) ? `view:${entry}` : `worktree:${entry}`
  }
  if (entry.kind === 'start-page') {
    return `view:start-page:${entry.id}`
  }
  if (entry.kind === 'plugin-page') {
    return `view:plugin-page:${entry.tabKey}`
  }
  if (entry.kind === 'automations-page') {
    return `view:automations-page:${automationsPageLocationKey(entry.location)}`
  }
  const sourceScope =
    entry.sourceContext?.provider === entry.source
      ? getTaskSourceCacheScope(entry.sourceContext)
      : 'legacy'
  if (entry.source === 'github') {
    return `view:task-detail:github:${sourceScope}:${entry.workItem.repoId}:${entry.workItem.type}:${entry.workItem.number}:${entry.initialTab ?? 'conversation'}`
  }
  if (entry.source === 'gitlab') {
    return `view:task-detail:gitlab:${sourceScope}:${entry.workItem.repoId}:${entry.workItem.type}:${entry.workItem.number}`
  }
  if (entry.source === 'jira') {
    return `view:task-detail:jira:${sourceScope}:${entry.issue.siteId ?? 'selected'}:${entry.issue.key}`
  }
  return `view:task-detail:linear:${sourceScope}:${entry.issue.workspaceId ?? 'selected'}:${entry.issue.id}`
}
