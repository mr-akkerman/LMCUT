import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShellDocument } from '../../shared/shell'
import type { AgentActivitySnapshot, AgentWorkSession } from '../../shared/agent-activity'

const mocks = vi.hoisted(() => ({
  shellGet: vi.fn<() => Promise<ShellDocument>>(),
  shellSet: vi.fn<(doc: ShellDocument) => Promise<ShellDocument>>(),
}))
vi.mock('../ipc', () => ({ shellGet: mocks.shellGet, shellSet: mocks.shellSet }))

import { loadShell, resetShellForTests, setShellMode, toggleShellMode, useShell } from './shellStore'
import { useAgentActivity } from '../agent/activityStore'
import { usePlaybackStore } from '../state/playbackStore'

const SESSION: AgentWorkSession = { id: 'session-1', connection_id: 'conn-1', client: 'Agent', reason: 'rough cut',
  started_at: '2026-09-10T08:30:15', ended_at: null, end_reason: null, checkpoint_id: 'cp-1' }

function snapshot(revision: number, session: AgentWorkSession | null): AgentActivitySnapshot {
  return { workspace_id: 'project', revision, session, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks: [] }
}

const doc = (mode: ShellDocument['mode']): ShellDocument => ({ version: 1, mode, zones: { column: { size: 300 } }, drawer_tab: null })
const mode = () => useShell.getState().doc.mode

beforeEach(() => {
  resetShellForTests()
  mocks.shellGet.mockReset()
  mocks.shellSet.mockReset().mockImplementation(async d => d)
  useAgentActivity.setState({ snapshot: null, ready: false })
})
afterEach(() => usePlaybackStore.setState({ transport: null } as never))

describe('shell mode', () => {
  it('restores the persisted mode and keeps the rest of the document on a switch', async () => {
    mocks.shellGet.mockResolvedValue(doc('screening'))
    await loadShell()
    expect(useShell.getState().loaded).toBe(true)
    expect(mode()).toBe('screening')

    setShellMode('editing')
    expect(mode()).toBe('editing')
    expect(mocks.shellSet).toHaveBeenCalledWith(doc('editing'))
  })

  it('reads shell.json once per run', async () => {
    mocks.shellGet.mockResolvedValue(doc('screening'))
    await loadShell()
    setShellMode('editing')
    await loadShell()
    expect(mocks.shellGet).toHaveBeenCalledTimes(1)
    expect(mode()).toBe('editing')
  })

  it('still renders a mode when the read fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.shellGet.mockRejectedValue(new Error('offline'))
    await loadShell()
    expect(useShell.getState().loaded).toBe(true)
    expect(mode()).toBe('editing')
  })

  it('pauses playback on a switch and writes nothing for the current mode', () => {
    const pause = vi.fn()
    usePlaybackStore.setState({ transport: { pause } } as never)
    setShellMode('editing')
    expect(pause).not.toHaveBeenCalled()
    expect(mocks.shellSet).not.toHaveBeenCalled()

    toggleShellMode()
    expect(mode()).toBe('screening')
    expect(pause).toHaveBeenCalledOnce()
    toggleShellMode()
    expect(mode()).toBe('editing')
  })

  it('never moves when the agent starts, works or ends a session', async () => {
    mocks.shellGet.mockResolvedValue(doc('screening'))
    await loadShell()
    const receive = useAgentActivity.getState().receive
    receive(snapshot(1, SESSION))
    receive(snapshot(2, { ...SESSION, ended_at: '2026-09-10T08:40:00', end_reason: 'agent' }))
    receive(snapshot(3, { ...SESSION, id: 'session-2' }))
    expect(mode()).toBe('screening')
    expect(mocks.shellSet).not.toHaveBeenCalled()
  })
})
