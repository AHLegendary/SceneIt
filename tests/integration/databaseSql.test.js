// Runs the SQL tests in supabase/tests/ against a real local Postgres that has
// every migration applied. Skipped unless SCENEIT_TEST_DATABASE_URL is set,
// e.g.
//
//   SCENEIT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54352/postgres \
//     npx vitest run tests/integration/databaseSql.test.js
//
// Each SQL file works in one transaction and rolls back. Only local hosts are
// accepted, so this can never run against the hosted project.

import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const url = process.env.SCENEIT_TEST_DATABASE_URL
const dir = join(process.cwd(), 'supabase', 'tests')
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const local = (() => {
  try {
    return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(url).hostname)
  } catch {
    return false
  }
})()

describe.skipIf(!url)('SQL tests against the local database', () => {
  it('only runs against localhost', () => {
    expect(local).toBe(true)
  })

  it.skipIf(!local).each(files)('%s', (file) => {
    const run = spawnSync('psql', [url, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(dir, file)], { encoding: 'utf8' })
    if (run.status !== 0) throw new Error(`${file} failed:\n${run.stderr}`)
    expect(run.stdout).toMatch(/all checks passed/)
  }, 60000)
})
