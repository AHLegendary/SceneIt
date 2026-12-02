import { describe, expect, it, vi } from 'vitest'
import { activeMentionQuery, insertMention, matchFriends, mentionHandles, splitMentions } from '../../src/lib/mentions.js'

// These helpers don't talk to Supabase; stub the client so the module loads
// without VITE_SUPABASE_URL (as in CI).
vi.mock('../../src/lib/supabase.js', () => ({ supabase: {} }))

describe('mentionHandles', () => {
  it('finds @usernames, lowercased, once each, in order', () => {
    expect(mentionHandles('With @Nina and @arni_1, then @nina again')).toEqual(['nina', 'arni_1'])
  })

  it('ignores e-mail addresses, too short or too long names', () => {
    expect(mentionHandles('mail me at a@bob.com, @ab, @toolongusername_abcdefg')).toEqual([])
  })

  it('takes a name right after punctuation or a line break', () => {
    expect(mentionHandles('(@sam_x)\n@lee! "@kim"')).toEqual(['sam_x', 'lee', 'kim'])
  })
})

describe('splitMentions', () => {
  const nina = { userId: 'u1', username: 'nina', handle: 'nina' }

  it('links only real mentions and keeps every character', () => {
    const text = 'Watched with @Nina and @stranger <b>hi</b>'
    const parts = splitMentions(text, [nina])
    expect(parts.map((p) => p.text).join('')).toBe(text)
    expect(parts.filter((p) => p.mention).map((p) => p.text)).toEqual(['@Nina'])
    expect(parts.find((p) => p.text.includes('<b>')).mention).toBeUndefined()
  })

  it('matches the stored handle after a rename and links the stored user', () => {
    const renamed = { userId: 'u1', username: 'nina_new', handle: 'nina' }
    const parts = splitMentions('hi @nina', [renamed])
    expect(parts[1]).toEqual({ text: '@nina', mention: renamed })
  })

  it('returns the text unchanged without mentions', () => {
    expect(splitMentions('plain @nina', [])).toEqual([{ text: 'plain @nina' }])
    expect(splitMentions('', [nina])).toEqual([{ text: '' }])
  })
})

describe('activeMentionQuery', () => {
  it('finds the @word at the caret', () => {
    expect(activeMentionQuery('hi @ni', 6)).toEqual({ start: 3, query: 'ni' })
    expect(activeMentionQuery('hi @', 4)).toEqual({ start: 3, query: '' })
    expect(activeMentionQuery('@nina rest', 3)).toEqual({ start: 0, query: 'ni' })
  })

  it('is null outside an @word or inside an e-mail address', () => {
    expect(activeMentionQuery('hi @nina there', 14)).toBeNull()
    expect(activeMentionQuery('a@b', 3)).toBeNull()
    expect(activeMentionQuery('no at here', 5)).toBeNull()
  })
})

describe('insertMention', () => {
  it('replaces the @word and adds a space', () => {
    expect(insertMention('with @ni', 5, 8, 'nina')).toEqual({ text: 'with @nina ', caret: 11 })
  })

  it('replaces the rest of a half-typed word and reuses a following space', () => {
    expect(insertMention('with @nixx and', 5, 8, 'nina')).toEqual({ text: 'with @nina and', caret: 11 })
  })
})

describe('matchFriends', () => {
  const friends = [{ id: '1', username: 'nina' }, { id: '2', username: 'arni' }, { id: '3', username: 'naomi' }, { id: '4', username: 'zed' }]

  it('puts starts-with matches first, then contains', () => {
    expect(matchFriends(friends, 'n').map((f) => f.username)).toEqual(['naomi', 'nina', 'arni'])
  })

  it('lists everyone for an empty query, leaving out excluded ids, at most 6', () => {
    expect(matchFriends(friends, '', ['4']).map((f) => f.id)).toEqual(['2', '3', '1'])
    const many = Array.from({ length: 9 }, (_, i) => ({ id: String(i), username: `user${i}` }))
    expect(matchFriends(many, 'user')).toHaveLength(6)
  })

  it('finds nothing for no match', () => {
    expect(matchFriends(friends, 'qq')).toEqual([])
  })
})
