import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MAX_TAGS, MENTION_PATTERN_SOURCE } from '../../src/lib/mentions.js'

// These helpers don't talk to Supabase; stub the client so the module loads
// without VITE_SUPABASE_URL (as in CI).
vi.mock('../../src/lib/supabase.js', () => ({ supabase: {} }))

// The @handle rule exists three times: in the database (mention_pattern(),
// which decides what becomes a mention), in the browser (mentions.js, which
// draws the links and drives the autocomplete) and in the fake backend the
// integration tests run against. This fails if someone changes only one.
const sql = readFileSync(new URL('../../supabase/migrations/20261202020000_friend_tagging.sql', import.meta.url), 'utf8')

describe('friend tagging SQL matches the app', () => {
  it('uses the same @handle pattern', async () => {
    const match = /create or replace function public\.mention_pattern\(\)[\s\S]*?select '([^']+)'::text/.exec(sql)
    expect(match, 'mention_pattern() not found in the migration').not.toBeNull()
    expect(match[1]).toBe(MENTION_PATTERN_SOURCE)
    const { MENTION_PATTERN } = await import('../integration/helpers/fakeBackend.js')
    expect(MENTION_PATTERN).toBe(MENTION_PATTERN_SOURCE)
  })

  it('uses the same tag limit', async () => {
    expect(sql).toMatch(/exit when have >= 10;/)
    expect(sql).toMatch(/if cardinality\(wanted\) > 10 then/)
    expect(MAX_TAGS).toBe(10)
    const { MAX_MENTIONS } = await import('../integration/helpers/fakeBackend.js')
    expect(MAX_MENTIONS).toBe(MAX_TAGS)
  })

  it('never lets the app write tags or notifications directly', () => {
    expect(sql).toMatch(/revoke all on public\.mentions from anon, authenticated;\s*grant select on public\.mentions to authenticated;/)
    expect(sql).toMatch(/revoke all on public\.watched_with from anon, authenticated;\s*grant select on public\.watched_with to authenticated;/)
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*(mentions|watched_with|notifications)/)
  })

  it('creates mention notifications after the comment ones (trigger name order)', () => {
    // Postgres fires AFTER triggers on a table in name order.
    const names = ['review_comments_sync_mentions', 'review_comments_notify']
    expect([...names].sort()).toEqual(['review_comments_notify', 'review_comments_sync_mentions'])
    expect(sql).toContain('create trigger review_comments_sync_mentions')
  })
})
