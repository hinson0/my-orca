import { useMemo, useState } from 'react'
import { Check, ChevronDown, Folder, House, Laptop, Server } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { HostCombobox, type HostComboboxOption } from '@/components/host-picker/HostCombobox'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator
} from '@/components/ui/command'
import { isHostSupportedForHome, type QuickComposerTarget } from './quick-composer-context'
import {
  projectOptionToDefaultTarget,
  type QuickComposerExistingWorkspaceOption,
  type QuickComposerHostOption,
  type QuickComposerProjectOption
} from './quick-composer-catalog'
import type { QuickComposerNotice } from './quick-composer-store'
import { QuickComposerTargetMenu } from './QuickComposerTargetMenu'

type Props = {
  target: QuickComposerTarget
  notice: QuickComposerNotice
  hostOptions: readonly QuickComposerHostOption[]
  projectOptions: readonly QuickComposerProjectOption[]
  existingWorkspaces: readonly QuickComposerExistingWorkspaceOption[]
  repoMap: Map<string, Repo>
  worktreesByRepo: Readonly<Record<string, readonly Worktree[]>>
  onSelectHost: (
    hostId: QuickComposerHostOption['id'],
    compatibleTarget: QuickComposerTarget | null
  ) => void
  onSelectTarget: (target: QuickComposerTarget, notice?: QuickComposerNotice) => void
}

export function QuickComposerTargetBar({
  target,
  notice,
  hostOptions,
  projectOptions,
  existingWorkspaces,
  repoMap,
  worktreesByRepo,
  onSelectHost,
  onSelectTarget
}: Props): React.JSX.Element {
  const t = useTranslate()
  const [projectOpen, setProjectOpen] = useState(false)
  const [targetOpen, setTargetOpen] = useState(false)

  const hostHeading = t('quickComposer.hostHeading', 'Host')
  const hostSupportsHomeLabel = t('quickComposer.hostSupportsHome', 'Supports Home')
  const hostProjectOnlyLabel = t('quickComposer.hostProjectOnly', 'Project workspaces only')
  const hostComboboxOptions = useMemo<HostComboboxOption[]>(
    () =>
      hostOptions.map((option) => ({
        id: option.id,
        label: option.label,
        group: hostHeading,
        detail: option.supportsHome ? hostSupportsHomeLabel : hostProjectOnlyLabel,
        triggerContent: (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium">
            {option.kind === 'local' ? (
              <Laptop className="size-3.5 text-muted-foreground" />
            ) : (
              <Server className="size-3.5 text-muted-foreground" />
            )}
            <span>{option.label}</span>
          </span>
        )
      })),
    [hostHeading, hostOptions, hostProjectOnlyLabel, hostSupportsHomeLabel]
  )
  const selectedProject = useMemo(() => {
    if (target.kind === 'home') {
      return null
    }
    const id = target.kind === 'folder-group' ? target.projectGroupId : target.repoId
    return projectOptions.find((p) => p.id === id && p.hostId === target.hostId) ?? null
  }, [projectOptions, target])

  const activeTargetLabel = useMemo(() => {
    if (target.kind === 'home') {
      return ''
    }
    if (target.kind === 'folder-repo') {
      return (
        existingWorkspaces.find((item) => item.id === target.worktreeId)?.label ??
        t('quickComposer.existingFolder', 'Existing folder')
      )
    }
    if (target.kind === 'folder-group') {
      if (target.mode === 'existing') {
        return (
          existingWorkspaces.find((item) => item.id === target.workspaceKey)?.label ??
          t('quickComposer.existingFolder', 'Existing folder')
        )
      }
      return t('quickComposer.newFolderWorkspace', 'New folder workspace')
    }
    if (target.mode === 'existing') {
      return (
        existingWorkspaces.find((item) => item.id === target.worktreeId)?.label ??
        t('quickComposer.existingWorktree', 'Existing worktree')
      )
    }
    const branchLabel = (
      target.baseBranch ??
      (selectedProject?.source === 'git-repo' ? selectedProject.baseBranch : undefined) ??
      'HEAD'
    ).replace(/^refs\/heads\//, '')
    return `${branchLabel} · ${t('quickComposer.newWorktreeSuffix', 'new worktree')}`
  }, [existingWorkspaces, selectedProject, t, target])

  const noticeText =
    notice === 'home-host-fallback'
      ? t(
          'quickComposer.homeHostFallback',
          'No project (Home) only supports Local and Orca Server hosts. Switched to Local.'
        )
      : null

  return (
    <div className="flex flex-col gap-2">
      {noticeText ? (
        <div className="rounded-md border border-border bg-muted/40 px-3 py-1.5 text-2xs text-muted-foreground">
          {noticeText}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 px-0.5">
        <HostCombobox
          inline
          value={target.hostId}
          options={hostComboboxOptions}
          searchFrom={8}
          ariaLabel={hostHeading}
          onChange={(nextHostId) => {
            const option = hostOptions.find((item) => item.id === nextHostId)
            if (!option) {
              return
            }
            const firstOnHost = projectOptions.find((p) => p.hostId === option.id)
            const compatible =
              !isHostSupportedForHome(option.id) || target.kind !== 'home'
                ? firstOnHost
                  ? projectOptionToDefaultTarget(firstOnHost, worktreesByRepo)
                  : null
                : null
            onSelectHost(option.id, compatible)
          }}
        />

        <span className="text-xs text-muted-foreground/60">/</span>

        <Popover open={projectOpen} onOpenChange={setProjectOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" size="xs">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                {selectedProject ? (
                  <Folder className="size-3.5 text-muted-foreground" />
                ) : (
                  <House className="size-3.5 text-muted-foreground" />
                )}
                <span>
                  {selectedProject
                    ? selectedProject.name
                    : t('quickComposer.noProject', 'No project')}
                </span>
                <ChevronDown className="size-3 text-muted-foreground" />
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72">
            <Command density="menu">
              <CommandInput
                variant="menu"
                placeholder={t('quickComposer.searchProjects', 'Search projects…')}
              />
              <CommandList>
                <CommandEmpty>
                  {t('quickComposer.noMatchingProjects', 'No matching projects')}
                </CommandEmpty>
                <CommandGroup>
                  <CommandItem
                    value="__home__ no project"
                    onSelect={() => {
                      const homeHost = isHostSupportedForHome(target.hostId)
                        ? target.hostId
                        : 'local'
                      onSelectTarget(
                        { kind: 'home', hostId: homeHost },
                        isHostSupportedForHome(target.hostId) ? null : 'home-host-fallback'
                      )
                      setProjectOpen(false)
                    }}
                  >
                    <Check
                      className={cn(
                        'size-3.5',
                        target.kind === 'home' ? 'opacity-100' : 'opacity-0'
                      )}
                    />
                    <House className="size-3.5 text-muted-foreground" />
                    <div className="flex min-w-0 flex-col">
                      <span>{t('quickComposer.noProjectHome', 'No project (Home)')}</span>
                      <span className="text-3xs text-muted-foreground">
                        {t('quickComposer.homeLocalHint', 'Local and Orca Server only')}
                      </span>
                    </div>
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator />
                <CommandGroup heading={t('quickComposer.projectsHeading', 'Projects')}>
                  {projectOptions.map((option) => {
                    const isSelected =
                      target.kind !== 'home' &&
                      option.hostId === target.hostId &&
                      option.id ===
                        (target.kind === 'folder-group' ? target.projectGroupId : target.repoId)
                    return (
                      <CommandItem
                        key={`${option.hostId}:${option.source}:${option.id}`}
                        value={`${option.name} ${option.source} ${option.hostId} ${option.id}`}
                        onSelect={() => {
                          const next = projectOptionToDefaultTarget(option, worktreesByRepo)
                          if (next) {
                            onSelectTarget(next)
                          }
                          setProjectOpen(false)
                        }}
                      >
                        <Check
                          className={cn('size-3.5', isSelected ? 'opacity-100' : 'opacity-0')}
                        />
                        <Folder className="size-3.5 text-muted-foreground" />
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate">{option.name}</span>
                          <span className="text-3xs text-muted-foreground">
                            {option.source === 'git-repo'
                              ? t('quickComposer.gitProjectCount', '{{count}} worktrees', {
                                  count: option.existingCount
                                })
                              : t('quickComposer.folderProject', 'Folder project')}
                          </span>
                        </div>
                      </CommandItem>
                    )
                  })}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>

        {selectedProject && target.kind !== 'home' ? (
          <>
            <span className="text-xs text-muted-foreground/60">/</span>
            <QuickComposerTargetMenu
              open={targetOpen}
              onOpenChange={setTargetOpen}
              target={target}
              selectedProject={selectedProject}
              activeTargetLabel={activeTargetLabel}
              existingWorkspaces={existingWorkspaces}
              repoMap={repoMap}
              worktreesByRepo={worktreesByRepo}
              onSelectTarget={onSelectTarget}
            />
          </>
        ) : (
          <span className="ml-auto font-mono text-3xs text-muted-foreground/80">
            {t('quickComposer.homeFolderHint', 'threads/home')}
          </span>
        )}
      </div>
    </div>
  )
}
