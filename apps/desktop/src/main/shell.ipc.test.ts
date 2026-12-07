// shell_set through the host's channel routing: a call that carries no
// document is refused and leaves the saved mode alone.
import { describe, expect, it, vi } from 'vitest'
import { createTsActorHost } from './state/ts-actor-host'
import { createShellStore, type ShellFs } from './shell'

const PATH = '/home/u/data/shell.json'

function makeHost() {
  const files = new Map<string, string>()
  const shellFs: ShellFs = {
    exists: p => files.has(p),
    readFile: p => files.get(p) ?? '',
    writeFile: (p, text) => { files.set(p, text) },
    rename: (from, to) => { files.set(to, files.get(from)!); files.delete(from) },
    mkdirp: () => {},
  }
  const noopFs = { exists: () => false, readFile: () => '', writeFile: () => {}, mkdirp: () => {}, copyFile: () => {}, readdir: () => [], rm: () => {} }
  const host = createTsActorHost({
    send: vi.fn(), poolFs: { stat: () => null, statAsync: async () => null },
    fs: noopFs as any, join: (...p: string[]) => p.join('/'),
    napi: { commitWorkspace: async () => {}, pushRecent: () => {}, setLastNewProjectParent: () => {}, enqueueJobsForMedia: () => {} } as any,
    compute: { probeMedia: async () => '{}', hashMediaSource: async () => 'h', parseSubtitles: async () => '{}', synthesizeSpeechCompute: async () => '{}' },
    enqueueWorkspaceCopy: async () => {},
    readFile: () => '',
    statPath: () => ({ kind: 'file' as const, readable: true }),
    workspaceDir: () => null as string | null,
    shell: createShellStore({ fs: shellFs, path: PATH, dir: '/home/u/data' }),
  } as any)
  host.start()
  return host
}

describe('shell channels through the host', () => {
  it('refuses shell_set without a document and keeps the saved mode', async () => {
    const host = makeHost()
    await host.handleInvoke('shell_set', { doc: { mode: 'screening' } })
    await expect(host.handleInvoke('shell_set', {})).rejects.toThrow(/doc/)
    await expect(host.handleInvoke('shell_set', { doc: 'screening' })).rejects.toThrow(/doc/)
    expect(((await host.handleInvoke('shell_get', {})) as { mode: string }).mode).toBe('screening')
    host.stop()
  })
})
