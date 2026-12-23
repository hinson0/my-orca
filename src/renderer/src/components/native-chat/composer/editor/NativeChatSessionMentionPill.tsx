import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { MessagesSquare } from 'lucide-react'
import { aiVaultAgentLabel } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import { sessionMentionsAt } from '../../../../../../shared/native-chat/session-mention'
import { NativeChatPromptPill } from './NativeChatPromptPill'

export function NativeChatSessionMentionPill({ node, selected }: NodeViewProps) {
  const token = String(node.attrs.token)
  const [mention] = sessionMentionsAt(token)
  const title = mention
    ? [mention.title, mention.workspace, aiVaultAgentLabel(mention.agent)]
        .filter(Boolean)
        .join(' · ')
    : token
  return (
    <NodeViewWrapper
      as="span"
      className="inline"
      contentEditable={false}
      data-native-chat-session-mention=""
    >
      <NativeChatPromptPill
        icon={MessagesSquare}
        label={mention?.title ?? token}
        selected={selected}
        title={title}
        spokenLabel={title}
      />
    </NodeViewWrapper>
  )
}
