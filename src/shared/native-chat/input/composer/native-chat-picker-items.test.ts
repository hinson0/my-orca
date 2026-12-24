import { describe, expect, it } from 'vitest'
import type { DiscoveredSkill } from '../../../skills/discovery/skills'
import {
  buildNativeChatPickerItems,
  firstAbsoluteChatPath,
  preferredNativeChatPickerIndex,
  resolveNativeChatSkillFilePath
} from './native-chat-picker-items'

function skill(name: string, folder: string, description: string | null = null): DiscoveredSkill {
  const directoryPath = `/Users/me/${folder}/${name}`
  return {
    id: `skill:${folder}:${name}`,
    name,
    description,
    providers: ['agent-skills'],
    sourceKind: 'home',
    sourceLabel: '~/.agents/skills',
    rootPath: `/Users/me/${folder}`,
    directoryPath,
    skillFilePath: `${directoryPath}/SKILL.md`,
    installed: true,
    updatedAt: null
  }
}

describe('buildNativeChatPickerItems', () => {
  it('ranks a skill named decomposed (NFD) by macOS in the same tiers as composed names', () => {
    const decomposed = '한글'.normalize('NFD')
    const items = buildNativeChatPickerItems(
      [],
      [skill('한글', 'terminal'), skill('한글도구', 'terminal'), skill(decomposed, 'finder')],
      '한글',
      '/'
    )
    expect(items.map((item) => item.token)).toEqual(['/한글', `/${decomposed}`, '/한글도구'])
  })

  it('prefers an exact decomposed (NFD) name over a longer composed name in a $ list', () => {
    const decomposed = 'café'.normalize('NFD')
    const items = buildNativeChatPickerItems(
      [],
      [skill('café-more', 'terminal', 'café helper'), skill(decomposed, 'finder')],
      'café',
      '$',
      undefined,
      undefined,
      '$'
    )
    expect(preferredNativeChatPickerIndex(items, 'café')).toBe(0)
    expect(items[0]?.token).toBe(`$${decomposed}`)
  })

  it('finds a custom command named decomposed (NFD) by typed composed text', () => {
    const decomposed = '한글'.normalize('NFD')
    const items = buildNativeChatPickerItems([{ name: decomposed }], [], '한글', '/')
    expect(items.map((item) => item.token)).toEqual([`/${decomposed}`])
  })
})

describe('resolveNativeChatSkillFilePath', () => {
  it('prefers agent-reported absolute path over discovered sources', () => {
    expect(
      resolveNativeChatSkillFilePath({
        path: '/reported/SKILL.md',
        sources: [{ sourceKind: 'repo', skillFilePath: '/repo/.agents/skills/demo/SKILL.md' }]
      })
    ).toBe('/reported/SKILL.md')
  })

  it('falls back to the highest-priority absolute discovered source across POSIX and Windows', () => {
    expect(
      resolveNativeChatSkillFilePath({
        path: undefined,
        sources: [
          { sourceKind: 'repo', skillFilePath: '/repo/.agents/skills/demo/SKILL.md' },
          { sourceKind: 'home', skillFilePath: '/Users/me/.agents/skills/demo/SKILL.md' }
        ]
      })
    ).toBe('/repo/.agents/skills/demo/SKILL.md')
    expect(
      resolveNativeChatSkillFilePath({
        path: 'relative-alias',
        sources: [
          { sourceKind: 'home', skillFilePath: 'C:\\Users\\me\\.agents\\skills\\demo\\SKILL.md' }
        ]
      })
    ).toBe('C:\\Users\\me\\.agents\\skills\\demo\\SKILL.md')
    expect(
      resolveNativeChatSkillFilePath({
        path: undefined,
        sources: [{ sourceKind: 'home', skillFilePath: '\\\\server\\share\\demo\\SKILL.md' }]
      })
    ).toBe('\\\\server\\share\\demo\\SKILL.md')
  })

  it('skips non-absolute or blank entries before picking the first absolute path', () => {
    expect(
      resolveNativeChatSkillFilePath({
        path: 'relative-alias',
        sources: [
          { sourceKind: 'repo', skillFilePath: '  ' },
          { sourceKind: 'repo', skillFilePath: 'relative/SKILL.md' },
          { sourceKind: 'home', skillFilePath: '/Users/me/.agents/skills/demo/SKILL.md' }
        ]
      })
    ).toBe('/Users/me/.agents/skills/demo/SKILL.md')
    expect(firstAbsoluteChatPath(['relative/SKILL.md', '/abs/SKILL.md'])).toBe('/abs/SKILL.md')
    expect(firstAbsoluteChatPath([undefined, '', 'relative/SKILL.md'])).toBeUndefined()
  })

  it('returns undefined when neither path nor sources carry an absolute file path', () => {
    expect(resolveNativeChatSkillFilePath({ path: undefined, sources: [] })).toBeUndefined()
    expect(resolveNativeChatSkillFilePath({ path: '   ', sources: [] })).toBeUndefined()
    expect(resolveNativeChatSkillFilePath({ path: 'relative-alias', sources: [] })).toBeUndefined()
  })
})
