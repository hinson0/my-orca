import { createContext } from 'react'
import type { Bot } from '#shared/bot-types'

// Activity floats over an unrelated workspace, even when the item belongs to another computer.
export const ActivityItemLinkBotContext = createContext<Bot | null>(null)
