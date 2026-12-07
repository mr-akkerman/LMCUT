// apps/desktop/src/main/state/__tests__/briefs-mcp-notify.test.ts
// The host tells MCP subscribers of `project://briefs` about the same brief
// changes it tells the renderer of: every write, and the set a project
// opening or closing replaces.
import { describe, it, expect, vi } from 'vitest'
import { createTsActorHost } from '../ts-actor-host'
import { BRIEFS_CHANGED_EVENT, BRIEFS_URI } from '../../../shared/brief'

function host() {
  const vfs: Record<string, string> = {}
  const dirs = new Set<string>()
  const sent: string[] = []
  const updated = vi.fn((_uri: string) => {})
  const fs = {
    exists: (p: string) => p in vfs || dirs.has(p),
    readFile: (p: string) => { if (!(p in vfs)) throw new Error(`vfs: ${p}`); return vfs[p]! },
    writeFile: (p: string, t: string) => { vfs[p] = t },
    mkdirp: (d: string) => { dirs.add(d) },
    copyFile: (s: string, d: string) => { vfs[d] = vfs[s]! },
    readdir: (d: string) => Object.keys(vfs).filter((k) => k.startsWith(d + '/')).map((k) => k.slice(d.length + 1)),
    rm: (p: string) => { delete vfs[p] },
  }
  const ts = createTsActorHost({
    send: (event: string) => { sent.push(event) },
    mcpResourceUpdated: updated,
    poolFs: {
      stat: (p: string) => (fs.exists(p) ? { size: 0, mtimeSecs: 0 } : null),
      statAsync: async (p: string) => (fs.exists(p) ? { size: 0, mtimeSecs: 0 } : null),
    },
    fs,
    join: (...parts: string[]) => parts.join('/').replace(/\/+/g, '/'),
    napi: { commitWorkspace: async () => {}, pushRecent: () => {}, setLastNewProjectParent: () => {}, enqueueJobsForMedia: async () => {} },
    compute: { probeMedia: async () => '{}', hashMediaSource: async () => 'h', parseSubtitles: async () => '{}', synthesizeSpeechCompute: async () => '{}' },
    enqueueWorkspaceCopy: async () => {},
    readFile: (p: string) => fs.readFile(p),
    statPath: () => ({ kind: 'file' as const, readable: true }),
    workspaceDir: () => null,
    recents: { list: () => [], lastNewProjectParent: () => null },
  } as any)
  ts.start()
  return { ts, sent, updated }
}

describe('brief changes reach MCP subscribers', () => {
  it('a brief write and a replaced set each notify project://briefs, as the renderer is told', async () => {
    const { ts, sent, updated } = host()
    await ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
    expect(updated).toHaveBeenCalledWith(BRIEFS_URI)
    updated.mockClear()
    sent.length = 0

    const root = ts.actor.snapshot().root_id
    ts.briefs.operations.create({ text: 'Tighten', place: { kind: 'frame', composition_id: root, t_us: 0 } })
    expect(updated.mock.calls).toEqual([[BRIEFS_URI]])
    expect(sent.filter((e) => e === BRIEFS_CHANGED_EVENT)).toHaveLength(1)
  })

  it('a failing notifier leaves the write and the renderer event standing', async () => {
    const { ts, sent, updated } = host()
    await ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
    updated.mockImplementation(() => { throw new Error('session gone') })
    sent.length = 0
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const root = ts.actor.snapshot().root_id
    const b = ts.briefs.operations.create({ text: 'Tighten', place: { kind: 'frame', composition_id: root, t_us: 0 } })
    expect(ts.briefs.store.get(b.id)).toBeDefined()
    expect(sent).toContain(BRIEFS_CHANGED_EVENT)
    warn.mockRestore()
  })
})

describe('a replaced brief set reaches MCP subscribers once the project is readable', () => {
  /** What a subscriber re-reading at the moment of each notice would find. */
  function watching(h: ReturnType<typeof host>) {
    const seen: Array<{ opened: string | null; briefs: number }> = []
    h.updated.mockImplementation(() => {
      seen.push({ opened: h.ts.openedProject()?.dir ?? null, briefs: h.ts.briefs.store.list().length })
    })
    return seen
  }

  it('a new project notifies with the new project already open', async () => {
    const h = host()
    const seen = watching(h)
    const dir = await h.ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
    expect(seen.length).toBeGreaterThan(0)
    for (const s of seen) expect(s.opened).toBe(dir)
  })

  it('opening a project from the start screen notifies with it already open', async () => {
    const h = host()
    const dir = await h.ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 }) as string
    await h.ts.handleInvoke('project_close', {})
    const seen = watching(h)
    await h.ts.handleInvoke('project_open', { path: dir })
    expect(seen.length).toBeGreaterThan(0)
    for (const s of seen) expect(s.opened).toBe(dir)
  })

  it('closing the project notifies, and a re-read then finds no project and no briefs', async () => {
    const h = host()
    await h.ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
    const root = h.ts.actor.snapshot().root_id
    h.ts.briefs.operations.create({ text: 'Tighten', place: { kind: 'frame', composition_id: root, t_us: 0 } })
    const seen = watching(h)
    await h.ts.handleInvoke('project_close', {})
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.at(-1)).toEqual({ opened: null, briefs: 0 })
  })
})
