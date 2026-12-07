import { describe, expect, it } from 'vitest'
import { createShellStore, type ShellFs } from './shell'
import { routeChannel } from './state/router'
import { FIRST_OPEN_MODE, SHELL_DOCUMENT_VERSION } from '../shared/shell'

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

const store = (fs: ShellFs) => createShellStore({ fs, path: PATH, dir: '/home/u/data' })

describe('shell store', () => {
  it('reads defaults with no file', () => {
    expect(store(memoryFs()).get()).toEqual({ version: SHELL_DOCUMENT_VERSION, mode: FIRST_OPEN_MODE, zones: {}, drawer_tab: null })
  })

  it('restores the mode a previous run wrote', () => {
    const fs = memoryFs()
    store(fs).set({ ...store(fs).get(), mode: 'screening' })
    // A fresh store over the same file is a relaunch.
    expect(store(fs).get().mode).toBe('screening')
    store(fs).set({ ...store(fs).get(), mode: 'editing' })
    expect(store(fs).get().mode).toBe('editing')
  })

  it('writes atomically, leaving no temp file', () => {
    const fs = memoryFs()
    store(fs).set({ mode: 'screening' })
    expect([...fs.files.keys()]).toEqual([PATH])
  })

  it('reads an unreadable or empty file as defaults', () => {
    expect(store(memoryFs('{ not json')).get().mode).toBe(FIRST_OPEN_MODE)
    expect(store(memoryFs('')).get().mode).toBe(FIRST_OPEN_MODE)
  })

  it('repairs field by field: an unknown mode or a bad zone reads as default', () => {
    const doc = store(memoryFs(JSON.stringify({
      version: 1, mode: 'agent', drawer_tab: 'media',
      zones: { column: { size: 320, collapsed: true }, lanes: { size: -4 }, player: 'wide' },
    }))).get()
    expect(doc).toEqual({ version: 1, mode: FIRST_OPEN_MODE, drawer_tab: 'media', zones: { column: { size: 320, collapsed: true } } })
  })

  it('reads a newer version as defaults and never overwrites it', () => {
    const newer = JSON.stringify({ version: SHELL_DOCUMENT_VERSION + 1, mode: 'screening', zones: { future: { size: 1 } } })
    const fs = memoryFs(newer)
    expect(store(fs).get().mode).toBe(FIRST_OPEN_MODE)
    const kept = store(fs).set({ mode: 'screening' })
    expect(kept.mode).toBe('screening')
    expect(fs.files.get(PATH)).toBe(newer)
  })
})

describe('shell channels', () => {
  // Config-dir state like keybindings: served in TS main, never the project
  // actor, so a mode switch can never dirty the project or enter its undo.
  it('route to the shell handler', () => {
    expect(routeChannel('shell_get').kind).toBe('shell')
    expect(routeChannel('shell_set').kind).toBe('shell')
  })
})
