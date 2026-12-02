import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveRoute } from '../../scripts/vite-api-plugin.js'

const API = path.resolve('api')
const rel = (route) => route && { file: path.relative(API, route.file), params: route.params }

describe('resolveRoute', () => {
  it('maps paths to files like Vercel does', () => {
    expect(rel(resolveRoute('/api/health'))).toEqual({ file: 'health.js', params: {} })
    expect(rel(resolveRoute('/api/blends/summary'))).toEqual({ file: path.join('blends', 'summary.js'), params: {} })
  })

  it('sends everything under /api/movies/ to the [...path] catch-all', () => {
    const catchAll = path.join('movies', '[...path].js')
    expect(rel(resolveRoute('/api/movies/search'))).toEqual({ file: catchAll, params: { path: ['search'] } })
    expect(rel(resolveRoute('/api/movies/27205'))).toEqual({ file: catchAll, params: { path: ['27205'] } })
    expect(rel(resolveRoute('/api/movies/a/b'))).toEqual({ file: catchAll, params: { path: ['a', 'b'] } })
  })

  it('never serves private _lib files or unknown paths', () => {
    expect(resolveRoute('/api/_lib/tmdb')).toBeNull()
    expect(resolveRoute('/api/movies/_lib')).toBeNull()
    expect(resolveRoute('/api/nope')).toBeNull()
    expect(resolveRoute('/api/')).toBeNull()
  })
})
