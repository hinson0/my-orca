import { memo, useEffect, useRef } from 'react'
import { Package, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { PickerGroupHeading } from '../../NativeChatPickerGroupHeading'
import type { ComposerAutocomplete } from '../../../../../../shared/native-chat/input/composer/native-chat-composer-autocomplete'
import type { NativeChatPickerItem } from '../../../../../../shared/native-chat/input/composer/native-chat-picker-items'
import { localizeSkillUnavailableReason } from '../../../../../../shared/native-chat/input/composer/native-chat-reported-skill'
import {
  getPickerAnnotation,
  scopeLabel,
  PickerListbox,
  PickerOptionButton,
  PickerStatus
} from './NativeChatPickerParts'
import {
  localizeBuiltinSkillDescription,
  localizeSlashCommandDescription
} from './native-chat-slash-command-descriptions'
import { nativeChatPickerEmptyText } from './native-chat-picker-empty-text'

export const NativeChatPickerMenu = memo(function NativeChatPickerMenu({
  autocomplete,
  activeIndex,
  listboxId,
  onChoose,
  onRetry
}: {
  autocomplete: Extract<ComposerAutocomplete, { mode: 'slash' }>
  activeIndex: number
  listboxId: string
  onChoose: (item: NativeChatPickerItem) => void
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const activeItemRef = useRef<HTMLButtonElement | null>(null)
  const commands = autocomplete.items.filter(
    (item): item is Extract<NativeChatPickerItem, { kind: 'command' }> => item.kind === 'command'
  )
  const skills = autocomplete.items.filter(
    (item): item is Extract<NativeChatPickerItem, { kind: 'skill' }> => item.kind === 'skill'
  )

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, autocomplete.items])

  const hasSkillStatus =
    autocomplete.skillStatus === 'loading' || autocomplete.skillStatus === 'error'
  const showCommandsHeading = autocomplete.grouped && commands.length > 0
  const showSkillsHeading = autocomplete.grouped && (skills.length > 0 || hasSkillStatus)
  const noMatches =
    autocomplete.skillStatus === 'ready' && commands.length === 0 && skills.length === 0
  const checkingSkills = noMatches && autocomplete.skillsChecking && autocomplete.skillsEnabled
  const emptyText = noMatches ? nativeChatPickerEmptyText(autocomplete, t, checkingSkills) : null
  const collision = commands.find((item) => item.skillCollision)
  const duplicate = skills.find((item) => item.sources.length > 1)
  // One sentence for the line and the screen reader, so the two never disagree.
  const skillErrorText =
    autocomplete.skillErrorKind === 'unavailable'
      ? t(
          'components.native-chat.composer.skillsUnavailableHost',
          "Skills can't be listed in SSH chats"
        )
      : t('components.native-chat.composer.skillsLoadFailed', "Couldn't load skills")

  let optionIndex = 0
  return (
    <PickerListbox id={listboxId}>
      {showCommandsHeading ? <PickerGroupHeading kind="commands" /> : null}
      {commands.map((item) => {
        const index = optionIndex++
        return (
          <PickerOption
            key={item.id}
            item={item}
            index={index}
            activeIndex={activeIndex}
            listboxId={listboxId}
            activeItemRef={activeItemRef}
            onChoose={onChoose}
          />
        )
      })}
      {showSkillsHeading ? <PickerGroupHeading kind="skills" /> : null}
      {autocomplete.skillStatus === 'loading' ? (
        <PickerStatus busy>
          {t('components.native-chat.composer.loadingSkills', 'Loading skills...')}
        </PickerStatus>
      ) : null}
      {autocomplete.skillStatus === 'error' ? (
        <PickerStatus>
          <span className="min-w-0 flex-1">{skillErrorText}</span>
          {autocomplete.skillErrorKind !== 'unavailable' ? (
            <button
              type="button"
              onPointerDown={(event) => event.preventDefault()}
              onClick={onRetry}
              className="flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <RotateCcw className="size-3" />
              {t('components.native-chat.composer.retrySkills', 'Retry')}
            </button>
          ) : null}
        </PickerStatus>
      ) : null}
      {skills.map((item) => {
        const index = optionIndex++
        return (
          <PickerOption
            key={item.id}
            item={item}
            index={index}
            activeIndex={activeIndex}
            listboxId={listboxId}
            activeItemRef={activeItemRef}
            onChoose={onChoose}
          />
        )
      })}
      {noMatches ? <PickerStatus busy={checkingSkills}>{emptyText}</PickerStatus> : null}
      <div aria-live="polite" className="sr-only">
        {autocomplete.skillStatus === 'loading'
          ? t('components.native-chat.composer.loadingSkills', 'Loading skills...')
          : autocomplete.skillStatus === 'error'
            ? skillErrorText
            : emptyText
              ? emptyText
              : autocomplete.skillsEnabled
                ? [
                    t('components.native-chat.composer.skillsLoaded', 'Skills loaded'),
                    collision
                      ? getPickerAnnotation(collision, t)
                      : duplicate
                        ? getPickerAnnotation(duplicate, t)
                        : null
                  ]
                    .filter(Boolean)
                    .join('. ')
                : ''}
      </div>
    </PickerListbox>
  )
})

function PickerOption({
  item,
  index,
  activeIndex,
  listboxId,
  activeItemRef,
  onChoose
}: {
  item: NativeChatPickerItem
  index: number
  activeIndex: number
  listboxId: string
  activeItemRef: React.MutableRefObject<HTMLButtonElement | null>
  onChoose: (item: NativeChatPickerItem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const annotation = getPickerAnnotation(item, t)
  // Pass `t` into description lookups so React Compiler invalidates this memo block on UI language switch.
  const description =
    item.kind === 'command'
      ? localizeSlashCommandDescription(item.name, item.description, t)
      : item.unavailableReason
        ? localizeSkillUnavailableReason(item.unavailableReason, t)
        : localizeBuiltinSkillDescription(item.name, item.description, t)
  const unavailable = item.kind === 'skill' && Boolean(item.unavailableReason)
  return (
    <PickerOptionButton
      id={`${listboxId}-option-${index}`}
      selected={index === activeIndex}
      activeItemRef={activeItemRef}
      onChoose={() => onChoose(item)}
      unavailable={unavailable}
      className={unavailable ? 'opacity-50' : undefined}
    >
      {item.kind === 'skill' ? (
        <Package className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span
            className={`min-w-0 truncate text-chat-code font-medium${item.kind === 'skill' && item.displayName ? '' : ' font-mono'}`}
          >
            {item.kind === 'skill' && item.displayName ? item.displayName : item.token}
          </span>
          {item.kind === 'skill' && item.displayName ? (
            <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
              {item.token}
            </span>
          ) : null}
          {item.argumentHint ? (
            <span className="min-w-0 truncate font-mono text-2xs text-muted-foreground">
              {item.argumentHint}
            </span>
          ) : null}
        </span>
        {description ? (
          <span className="block truncate text-xs text-muted-foreground">{description}</span>
        ) : null}
        {annotation ? (
          <span className="block break-all text-xs text-muted-foreground">{annotation}</span>
        ) : null}
      </span>
      {item.kind === 'skill' ? (
        <span className="shrink-0 pt-0.5 text-2xs text-muted-foreground">
          {scopeLabel(item.sources[0]?.sourceKind, t)}
        </span>
      ) : null}
    </PickerOptionButton>
  )
}

export { NativeChatMentionMenu } from './NativeChatMentionMenu'
