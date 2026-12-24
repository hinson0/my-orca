import { Bot, MessagesSquare, type LucideIcon } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'

import {
  sessionMentionKey,
  sessionMentionToken
} from '../../../../../../shared/native-chat/session-mention'
import { aiVaultAgentLabel } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { NativeChatWorkspaceFiles } from './use-native-chat-mention-files'
import type { SessionOption, SessionTarget } from './native-chat-session-options'
import type { NativeChatBotChatRoom } from '../../native-chat-room-context'

export type MentionOption = {
  key: string
  title: string
  detail: string
  search: string
  at?: number
  serialize: () => string
}

export type MentionOptionSource = {
  load: (
    target: SessionTarget,
    signal: AbortSignal,
    publish: (rows: MentionOption[]) => void
  ) => Promise<{ failed: boolean }>
  loading: (t: Translate) => string
  failed: (t: Translate) => string
  empty: (t: Translate) => string
  count: (t: Translate, count: number) => string
}

export type MentionCategory = {
  prefix: `${string}:`
  label: (t: Translate) => string
  aliases: readonly string[]
  icon: LucideIcon
  source:
    | MentionOptionSource
    | {
        members: true
        serialize: (value: string, room?: NativeChatBotChatRoom) => string | undefined
      }
}

function sessionMentionOption(row: SessionOption): MentionOption {
  const detail = [row.workspace, aiVaultAgentLabel(row.agent)].filter(Boolean).join(' · ')
  return {
    key: sessionMentionKey(row),
    title: row.title,
    detail,
    at: row.at,
    search: [row.title, detail, row.agent].join(' ').toLowerCase(),
    serialize: () => sessionMentionToken(row)
  }
}

const sessions: MentionCategory = {
  prefix: 'session:',
  label: (t) => t('components.native-chat.composer.sessions', 'Sessions'),
  aliases: ['conversation', '会话'],
  icon: MessagesSquare,
  source: {
    async load(target, signal, publish) {
      const { loadSessionOptions } = await import('./native-chat-session-options')
      return loadSessionOptions(target, signal, (rows) => publish(rows.map(sessionMentionOption)))
    },
    loading: (t) => t('components.native-chat.composer.loadingSessions', 'Loading sessions…'),
    failed: (t) =>
      t('components.native-chat.composer.sessionsLoadFailed', 'Couldn’t load all sessions'),
    empty: (t) => t('components.native-chat.composer.noSessions', 'No matching sessions'),
    count: (t, count) =>
      t('components.native-chat.composer.sessionCount', '{{count}} sessions', {
        count,
        defaultValue_one: '{{count}} session'
      })
  }
}

const bots: MentionCategory = {
  prefix: 'bots:',
  label: (t) => t('components.native-chat.composer.bots', 'Bots'),
  aliases: ['bot'],
  icon: Bot,
  source: { members: true, serialize: (value, room) => room?.token?.(value) }
}

export function nativeChatMentionCategories(hasBots: boolean): readonly MentionCategory[] {
  return hasBots ? [sessions, bots] : [sessions]
}

export function topLevelMentionQuery(
  query: string,
  categories: readonly MentionCategory[],
  t: Translate
) {
  const needle = query.toLowerCase()
  const matches = needle
    ? categories.filter(({ prefix, label, aliases }) => {
        const terms = [prefix.slice(0, -1), label(t), ...aliases]
        return terms.some((term) => term.toLowerCase().includes(needle))
      })
    : categories
  const fileQuery = query || null
  return {
    categories: matches,
    fileQuery,
    list({ files, loading, failed, retry }: NativeChatWorkspaceFiles) {
      const results = fileQuery
        ? { files, loading, failed, retry }
        : { files: [], loading: false, failed: false }
      return {
        ...results,
        categories: matches,
        categoriesOnly: fileQuery === null,
        keys: [...matches.map(categoryKey), ...results.files]
      }
    }
  }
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
