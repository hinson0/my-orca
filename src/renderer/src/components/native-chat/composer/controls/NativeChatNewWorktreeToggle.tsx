import { GitBranchPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NativeChatNewWorktreeToggleState } from '../submit/native-chat-structured-composer-transport'

export function NativeChatNewWorktreeToggle({
  armed,
  onToggle,
  textClassName
}: NativeChatNewWorktreeToggleState & {
  textClassName: string
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('components.native-chat.composerWorkspace.newWorktree', 'New worktree')
  const tip = armed
    ? t(
        'components.native-chat.composerWorkspace.newWorktreeArmedTip',
        'Sending your first message creates a new worktree and switches into it. Click to chat here instead.'
      )
    : t(
        'components.native-chat.composerWorkspace.newWorktreeDisarmedTip',
        'Click to create a new worktree when you send your first message.'
      )
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant={armed ? 'secondary' : 'ghost'}
          size="xs"
          aria-pressed={armed}
          aria-label={label}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggle}
          className={cn(
            'h-5.5 shrink-0 gap-1 px-1.5',
            armed
              ? 'border border-border/70 text-foreground'
              : 'text-chat-foreground-faint hover:text-foreground'
          )}
        >
          <GitBranchPlus className="size-3 shrink-0" aria-hidden />
          <span className={textClassName}>{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tip}
      </TooltipContent>
    </Tooltip>
  )
}
