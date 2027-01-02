import type { AgentSessionSlashCommand } from '#shared/agent-session/agent-session-wire'
import type { AgentType } from '#shared/agent-status/contracts/agent-status-types'
import { getNativeChatAgentProfile } from '#shared/native-chat/input/commands/native-chat-agent-profiles'
import {
  nativeChatPickerCommands,
  nativeChatSessionSkills
} from '#shared/native-chat/input/commands/native-chat-skill-visibility'
import { getSafeSkillName } from '#shared/native-chat/input/composer/native-chat-reported-skill'
import {
  deriveComposerAutocomplete,
  isSkillPickerTriggered,
  nativeChatPickerScannedSkills
} from '#shared/native-chat/input/composer/native-chat-composer-autocomplete'
import type { NativeChatSkillDiscoverySnapshot } from '#shared/native-chat/input/composer/native-chat-picker-items'
import type { AnnotationSkill, InlineAnnotation } from '@/lib/annotations/inline-annotation'

export function annotationSkillTrigger(before: string, agent: AgentType): string | undefined {
  // Allow a trigger directly after unspaced prose.
  const token = before.match(/(?:^|\s|[^\p{ASCII}])([/$][^\s/$]*)$/u)?.[1]
  if (!token || token.startsWith('/')) {
    return token
  }
  return isSkillPickerTriggered(token, getNativeChatAgentProfile(agent)) ? token : undefined
}

export function annotationSkillMenu(
  token: string,
  agent: AgentType,
  discovery: NativeChatSkillDiscoverySnapshot,
  reported?: readonly AgentSessionSlashCommand[]
) {
  const profile = getNativeChatAgentProfile(agent)
  const available = reported?.filter((entry) => !entry.mcp && !entry.unavailableReason)
  const skills = nativeChatSessionSkills(agent, available)?.slice()
  // Some sessions initially report names without classifying them as commands or skills.
  if (skills && available?.some((entry) => entry.kindUnspecified)) {
    const scanned = nativeChatPickerScannedSkills(profile, discovery.skills)
    const installed = new Set(scanned.filter((skill) => skill.installed).map(getSafeSkillName))
    for (const entry of nativeChatPickerCommands(agent, available, discovery.skills)) {
      if (entry.kindUnspecified && installed.has(entry.name)) {
        skills.push({
          name: entry.name,
          description: entry.description,
          argumentHint: entry.argumentHint
        })
      }
    }
  }
  const menu = deriveComposerAutocomplete(
    token,
    token.length,
    [],
    discovery.skills,
    profile,
    discovery,
    null,
    skills
  )
  return menu.mode === 'slash'
    ? { ...menu, dispatchable: false, items: menu.items.filter((item) => item.kind === 'skill') }
    : null
}

export function annotationParts({
  comment,
  skills
}: Pick<InlineAnnotation, 'comment' | 'skills'>): (string | AnnotationSkill)[] {
  const parts: (string | AnnotationSkill)[] = []
  let start = 0
  for (const skill of skills ?? []) {
    if (skill.offset > start) {
      parts.push(comment.slice(start, skill.offset))
    }
    parts.push(skill)
    start = skill.offset + skill.token.length
  }
  if (start < comment.length) {
    parts.push(comment.slice(start))
  }
  return parts
}
