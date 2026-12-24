import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { Package } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { isAbsoluteChatPath } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { useNativeChatFileOpen } from '../../links/actions/native-chat-link-click-context'
import { NativeChatPromptPill } from './NativeChatPromptPill'

function titleWords(name: string): string {
  return name
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0]?.toUpperCase() + word.slice(1))
    .join(' ')
}

/** `$work-pets:create-pet` reads "Create Pet (Work Pets)": the skill, then the plugin it is in. */
export function skillLabel(token: string): string {
  // Pi's `/skill:<name>`: the icon already says skill.
  const name = token.replace(/^[$/](skill:)?/, '')
  const split = name.indexOf(':')
  return split > 0
    ? `${titleWords(name.slice(split + 1))} (${titleWords(name.slice(0, split))})`
    : titleWords(name)
}

export function resolveSkillPillOpenPath(attrs: Readonly<Record<string, unknown>>): string | null {
  const filePath = typeof attrs.filePath === 'string' ? attrs.filePath.trim() : ''
  if (filePath && isAbsoluteChatPath(filePath)) {
    return filePath
  }
  const path = typeof attrs.path === 'string' ? attrs.path.trim() : ''
  return path && isAbsoluteChatPath(path) ? path : null
}

export function NativeChatSkillPill({ node, selected }: NodeViewProps): React.JSX.Element {
  const t = useTranslate()
  const fileOpen = useNativeChatFileOpen()
  const token = String(node.attrs.token)
  const label = skillLabel(token)
  const filePath = resolveSkillPillOpenPath(node.attrs)
  const canOpen = Boolean(fileOpen && filePath)
  const pill = (
    <NativeChatPromptPill
      icon={Package}
      label={label}
      spokenLabel={t('components.native-chat.composer.skillPillLabel', 'Skill: {{name}}', {
        name: label
      })}
      selected={selected}
      title={canOpen ? (filePath ?? undefined) : undefined}
      data-native-chat-skill={token}
    />
  )
  return (
    <NodeViewWrapper as="span" className="inline" contentEditable={false}>
      {canOpen && fileOpen && filePath ? (
        <button
          type="button"
          className="inline max-w-full cursor-pointer text-left"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            fileOpen.open(createNativeChatFileHref(filePath, 'literal'), {
              destination: 'editor'
            })
          }}
        >
          {pill}
        </button>
      ) : (
        pill
      )}
    </NodeViewWrapper>
  )
}
