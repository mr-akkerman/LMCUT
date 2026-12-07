import { describe, it, expect } from 'vitest'
import { createTsActorHost } from '../ts-actor-host'

function makeDeps(overrides: { send?: (event: string, payload: unknown) => void } = {}) {
  const noopFs = { exists: () => false, readFile: () => '', writeFile: () => {}, mkdirp: () => {}, copyFile: () => {}, readdir: () => [], rm: () => {} }
  return {
    send: () => {}, poolFs: { stat: () => null, statAsync: async () => null },
    fs: noopFs as any, join: (...p: string[]) => p.join('/'),
    napi: { commitWorkspace: async () => {}, pushRecent: () => {}, setLastNewProjectParent: () => {}, enqueueJobsForMedia: () => {} } as any,
    compute: { probeMedia: async () => '{}', hashMediaSource: async () => 'h', parseSubtitles: async () => '{}', synthesizeSpeechCompute: async () => '{}' },
    enqueueWorkspaceCopy: async () => {},
    readFile: () => '',
    statPath: () => ({ kind: 'file' as const, readable: true }),
    workspaceDir: () => null as string | null,
    ...overrides,
  }
}

describe('host agent lifecycle', () => {
  it('local end releases only the active work session lock', async () => {
    const host = createTsActorHost(makeDeps())
    host.start()
    await host.agent.run('connection', 'Client', 'begin_agent_session', {}, false, () => {
      host.agent.begin('Edit')
    })
    await host.handleInvoke('agent_session_end', {})
    expect(host.agent.snapshot().session).toBeNull()
    expect(host.actor.historyStatus().lock_reason).toBeUndefined()
    host.stop()
  })

  it('ending no session does not silently unlock unrelated history', async () => {
    const host = createTsActorHost(makeDeps())
    host.start()
    host.actor.lockHistory('Other work')
    await host.handleInvoke('agent_session_end', {})
    expect(host.actor.historyStatus().lock_reason).toBe('Other work')
    await host.handleInvoke('agent_unlock_history', {})
    expect(host.actor.historyStatus().lock_reason).toBeUndefined()
    host.stop()
  })
})
