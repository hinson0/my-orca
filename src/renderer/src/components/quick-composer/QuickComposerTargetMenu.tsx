import { Check, ChevronDown, Folder, GitBranch } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { parseRoutableExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandSeparator
} from '@/components/ui/command'
import { CreateFromPicker } from '@/components/repo/CreateFromPicker'
import type { QuickComposerTarget } from './quick-composer-context'
import type {
  QuickComposerExistingWorkspaceOption,
  QuickComposerProjectOption
} from './quick-composer-catalog'
import type { QuickComposerNotice } from './quick-composer-store'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: Exclude<QuickComposerTarget, { kind: 'home' }>
  selectedProject: QuickComposerProjectOption
  activeTargetLabel: string
  existingWorkspaces: readonly QuickComposerExistingWorkspaceOption[]
  repoMap: Map<string, Repo>
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
  onSelectTarget: (target: QuickComposerTarget, notice?: QuickComposerNotice) => void
}

export function QuickComposerTargetMenu({
  open,
  onOpenChange,
  target,
  selectedProject,
  activeTargetLabel,
  existingWorkspaces,
  repoMap,
  worktreesByRepo,
  onSelectTarget
}: Props): React.JSX.Element {
  const t = useTranslate()
  const parsedTargetHost = parseRoutableExecutionHostId(target.hostId)
  const canCreateFolderOnHost = parsedTargetHost !== null && parsedTargetHost.kind !== 'ssh'
  const showCreateSection =
    target.kind === 'git' || (target.kind === 'folder-group' && canCreateFolderOnHost)

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="xs">
          <span className="inline-flex items-center gap-1.5 font-mono text-2xs font-normal">
            {target.kind === 'git' ? (
              <GitBranch className="size-3.5 text-muted-foreground" />
            ) : (
              <Folder className="size-3.5 text-muted-foreground" />
            )}
            <span className="max-w-[260px] truncate">{activeTargetLabel}</span>
            <ChevronDown className="size-3 text-muted-foreground" />
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72">
        {target.kind === 'git' && repoMap.has(target.repoId) ? (
          <div className="space-y-1.5 px-2 pt-2 pb-1">
            <div className="px-1 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('quickComposer.baseBranchHeading', 'New worktree from branch')}
            </div>
            <CreateFromPicker
              key={target.repoId}
              repoId={target.repoId}
              repoMap={repoMap}
              worktrees={[...(worktreesByRepo[target.repoId] ?? [])]}
              value={
                target.mode === 'new'
                  ? (target.baseBranch ??
                    (selectedProject.source === 'git-repo' ? selectedProject.baseBranch : '') ??
                    '')
                  : ''
              }
              compact
              onValueChange={(nextBranch) => {
                onSelectTarget({
                  kind: 'git',
                  hostId: target.hostId,
                  repoId: target.repoId,
                  mode: 'new',
                  ...(nextBranch ? { baseBranch: nextBranch } : {})
                })
              }}
            />
          </div>
        ) : null}
        <Command density="menu">
          <CommandList>
            {showCreateSection ? (
              <CommandGroup
                heading={
                  target.kind === 'git'
                    ? t('quickComposer.worktreeTargetHeading', 'Worktree target')
                    : t('quickComposer.folderTargetHeading', 'Folder target')
                }
              >
                <CommandItem
                  value="__new__"
                  onSelect={() => {
                    if (target.kind === 'git') {
                      onSelectTarget({
                        kind: 'git',
                        hostId: target.hostId,
                        repoId: target.repoId,
                        mode: 'new',
                        ...(selectedProject.source === 'git-repo' && selectedProject.baseBranch
                          ? { baseBranch: selectedProject.baseBranch }
                          : {})
                      })
                    } else if (target.kind === 'folder-group') {
                      onSelectTarget({
                        kind: 'folder-group',
                        hostId: target.hostId,
                        projectGroupId: target.projectGroupId,
                        mode: 'new'
                      })
                    }
                    onOpenChange(false)
                  }}
                >
                  <Check
                    className={cn('size-3.5', target.mode === 'new' ? 'opacity-100' : 'opacity-0')}
                  />
                  <span>
                    {target.kind === 'git'
                      ? t('quickComposer.newWorktree', 'New worktree')
                      : t('quickComposer.newFolderWorkspace', 'New folder workspace')}
                  </span>
                </CommandItem>
              </CommandGroup>
            ) : null}
            {existingWorkspaces.length > 0 ? (
              <>
                {showCreateSection ? <CommandSeparator /> : null}
                <CommandGroup
                  heading={
                    target.kind === 'git'
                      ? t('quickComposer.reuseWorktree', 'Existing worktrees')
                      : t('quickComposer.reuseFolder', 'Existing folders')
                  }
                >
                  {existingWorkspaces.map((wt) => {
                    const selected =
                      (target.kind === 'folder-repo' && target.worktreeId === wt.id) ||
                      (target.kind === 'folder-group' &&
                        target.mode === 'existing' &&
                        target.workspaceKey === wt.id) ||
                      (target.kind === 'git' &&
                        target.mode === 'existing' &&
                        target.worktreeId === wt.id)
                    return (
                      <CommandItem
                        key={wt.id}
                        value={`${wt.label} ${wt.id}`}
                        onSelect={() => {
                          if (target.kind === 'git') {
                            onSelectTarget({
                              kind: 'git',
                              hostId: target.hostId,
                              repoId: target.repoId,
                              mode: 'existing',
                              worktreeId: wt.id
                            })
                          } else if (target.kind === 'folder-group') {
                            onSelectTarget({
                              kind: 'folder-group',
                              hostId: target.hostId,
                              projectGroupId: target.projectGroupId,
                              mode: 'existing',
                              workspaceKey: wt.id
                            })
                          } else {
                            onSelectTarget({
                              kind: 'folder-repo',
                              hostId: target.hostId,
                              repoId: target.repoId,
                              worktreeId: wt.id
                            })
                          }
                          onOpenChange(false)
                        }}
                      >
                        <Check className={cn('size-3.5', selected ? 'opacity-100' : 'opacity-0')} />
                        <span className="truncate font-mono text-2xs">{wt.label}</span>
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
