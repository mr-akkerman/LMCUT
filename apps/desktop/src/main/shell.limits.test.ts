// The shell document takes input from the renderer (shell_set) and from a
// user-editable file; neither can grow it without bound or reach a prototype.
import { describe, expect, it } from 'vitest'
import { createShellStore, SHELL_FILE_MAX_CHARS, type ShellFs } from './shell'
import { FIRST_OPEN_MODE, normalizeShellDocument, SHELL_LIMITS } from '../shared/shell'

const PATH = '/home/u/data/shell.json'

function memoryFs(initial?: string): ShellFs & { files: Map<string, string> } {
  const files = new Map<string, string>()
  if (initial !== undefined) files.set(PATH, initial)
  return {
    files,
    exists: p => files.has(p),
    readFile: p => {
      const body = files.get(p)
      if (body === undefined) throw new Error('ENOENT')
      return body
    },
    writeFile: (p, text) => { files.set(p, text) },
    rename: (from, to) => {
      files.set(to, files.get(from)!)
      files.delete(from)
    },
    mkdirp: () => {},
  }
}

describe('shell document bounds', () => {
  it('never lets a zone id reach the prototype of the zones record', () => {
    const doc = normalizeShellDocument(JSON.parse('{"mode":"screening","zones":{"__proto__":{"size":5},"constructor":{"size":6},"player":{"size":7}}}'))
    expect(Object.getPrototypeOf(doc.zones)).toBe(Object.prototype)
    expect(Object.keys(doc.zones)).toEqual(['player'])
    expect(doc.mode).toBe('screening')
  })

  it('caps the zone count, the id length, the zone size and the drawer tab', () => {
    const zones: Record<string, unknown> = {}
    for (let i = 0; i < SHELL_LIMITS.zones * 2; i++) zones[`z${i}`] = { size: 10 }
    zones['x'.repeat(SHELL_LIMITS.idChars + 1)] = { size: 10 }
    const doc = normalizeShellDocument({
      zones: { huge: { size: SHELL_LIMITS.zoneSize * 10 }, ...zones },
      drawer_tab: 'y'.repeat(SHELL_LIMITS.idChars + 1),
    })
    expect(Object.keys(doc.zones).length).toBeLessThanOrEqual(SHELL_LIMITS.zones)
    expect(Object.keys(doc.zones).every(id => id.length <= SHELL_LIMITS.idChars)).toBe(true)
    expect(doc.zones.huge).toBeUndefined()
    expect(doc.drawer_tab).toBeNull()
  })

  it('reads a file past the size bound as defaults, without parsing it', () => {
    const big = JSON.stringify({ version: 1, mode: 'screening', pad: 'p'.repeat(SHELL_FILE_MAX_CHARS) })
    const store = createShellStore({ fs: memoryFs(big), path: PATH, dir: '/home/u/data' })
    expect(store.get().mode).toBe(FIRST_OPEN_MODE)
  })
})
