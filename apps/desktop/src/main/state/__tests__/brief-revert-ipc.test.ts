// apps/desktop/src/main/state/__tests__/brief-revert-ipc.test.ts
// A brief's Revert through history (ADR 0166 § Three ways, path 2) end to end
// through the host's channel routing: the brief's sessions from the activity
// service, the token from the review view, the restore published as a commit.
import { describe, it, expect, vi } from 'vitest'
import { createTsActorHost } from '../ts-actor-host'
import { BRIEF_REVERT_CHANNEL, BRIEF_REVERT_CHECK_CHANNEL, type BriefRevertCheck, type BriefRevertResult } from '../../../shared/review'

function host() {
  const vfs: Record<string, string> = {}
  const dirs = new Set<string>()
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
    send: vi.fn(),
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
  return ts
}

describe('brief revert through the host', () => {
  it('checks and reverts the brief a session served, against the publication the user saw', async () => {
    const ts = host()
    try {
      await ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
      const brief = ts.briefs.operations.create({ text: 'Tighten', place: { kind: 'frame', composition_id: ts.actor.snapshot().root_id, t_us: 0 } })
      await ts.agent.run('conn', 'Client', 'add_track', {}, false, () => {
        ts.agent.begin('Tighten', { brief: brief.id, lock: false })
        expect(ts.actor.mcpCall('add_track', '{}', 'Client').ok).toBe(true)
      })
      const tracks = () => ts.actor.snapshot().compositions[ts.actor.snapshot().root_id]!.tracks.length
      const withWork = tracks()

      const check = await ts.handleInvoke(BRIEF_REVERT_CHECK_CHANNEL, { brief_id: brief.id }) as BriefRevertCheck
      expect(check).toMatchObject({ allowed: true, reason: null, version: { ...ts.publication().version } })

      // A commit between the check and the click: nothing happens.
      expect(ts.actor.dispatch('add_track', {}).ok).toBe(true)
      const stale = await ts.handleInvoke(BRIEF_REVERT_CHANNEL, { brief_id: brief.id, version: check.version }) as BriefRevertResult
      expect(stale).toMatchObject({ applied: false, reason: 'ViewMoved', check: { allowed: true } })
      expect(stale.check.discarded).toHaveLength(1)

      const before = ts.publication().version
      const done = await ts.handleInvoke(BRIEF_REVERT_CHANNEL, { brief_id: brief.id, version: stale.check.version }) as BriefRevertResult
      expect(done).toMatchObject({ applied: true, reason: null })
      expect(tracks()).toBe(withWork - 1)
      expect(ts.publication().version.revision).toBeGreaterThan(before.revision)
    } finally { ts.stop() }
  })

  it('rejects an unknown brief with a brief refusal', async () => {
    const ts = host()
    try {
      await ts.handleInvoke('project_new_workspace', { parentFolder: '/work', name: 'Cut', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
      await expect(ts.handleInvoke(BRIEF_REVERT_CHECK_CHANNEL, { brief_id: '00000000-0000-4000-8000-00000000beef' })).rejects.toThrow(/BriefNotFound/)
    } finally { ts.stop() }
  })
})
