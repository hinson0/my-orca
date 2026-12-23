import { Bot, MessagesSquare, type LucideIcon } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'

export type MentionCategory = {
  prefix: `${string}:`
  label: (t: Translate) => string
  icon: LucideIcon
}

const sessions: MentionCategory = {
  prefix: 'session:',
  label: (t) => t('components.native-chat.composer.sessions', 'Sessions'),
  icon: MessagesSquare
}

const bots: MentionCategory = {
  prefix: 'bots:',
  label: (t) => t('components.native-chat.composer.bots', 'Bots'),
  icon: Bot
}

export function nativeChatMentionCategories(hasBots: boolean): readonly MentionCategory[] {
  return hasBots ? [sessions, bots] : [sessions]
}

export function mentionCategory(query: string, categories: readonly MentionCategory[]) {
  const category = categories.find(({ prefix }) => query.startsWith(prefix))
  return category ? { category, query: query.slice(category.prefix.length) } : null
}

// Changes only the query after @, leaving surrounding text and adjacent pills intact.
export function changeMentionCategory(at: number, caret: number, category?: MentionCategory) {
  const text = category?.prefix ?? ''
  const end = at + 1 + text.length
  return { changes: [{ from: at + 1, to: caret, text }], selection: { start: end, end } }
}

// NUL cannot collide with a workspace path.
export const categoryKey = (category: MentionCategory): string => `\0${category.prefix}`
