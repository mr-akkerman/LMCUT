// @vitest-environment jsdom
// Screening with no agent connected: the column offers connecting one over
// Briefs and Versions, opens the connection settings, and says nothing until
// main has answered or once a client is there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentConnectionSnapshot } from '../../shared/agent-activity'

const mocks = vi.hoisted(() => ({
  answers: [] as Array<AgentConnectionSnapshot | Promise<AgentConnectionSnapshot>>,
}))
vi.mock('@/bridge/ipc', () => ({
  invoke: vi.fn(async (channel: string) => {
    if (channel !== 'agent_connections') return null
    return mocks.answers.length > 1 ? mocks.answers.shift()! : mocks.answers[0]!
  }),
}))
vi.mock('../preview/PreviewSurface', async () => {
  const { forwardRef } = await import('react')
  return { PreviewSurface: forwardRef(function Stub() { return <canvas data-testid="player" /> }) }
})
vi.mock('../agent/AgentPanel', () => ({ AgentPanel: () => <div data-testid="agent-panel" /> }))
vi.mock('./BriefColumn', () => ({ BriefColumn: () => <div data-testid="brief-column" /> }))
vi.mock('./VersionsColumn', () => ({ VersionsColumn: () => <div data-testid="versions-column" /> }))
vi.mock('./ScreeningLanes', () => ({ ScreeningLanes: () => null }))
vi.mock('../settings/AgentSection', () => ({ AgentSection: () => <div data-testid="agent-section" /> }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn(async (d: unknown) => d) }))

import { AGENT_CONNECTIONS_POLL_MS } from '../agent/agentConnections'
import { useAgentActivity } from '../agent/activityStore'
import { ScreeningMode } from './ScreeningMode'
import { resetShellForTests, setScreeningTab } from './shellStore'

const NONE: AgentConnectionSnapshot = { available: true, url: 'http://127.0.0.1:1/mcp', connections: [] }
const ONE: AgentConnectionSnapshot = {
  ...NONE,
  connections: [{ id: 'c-1', client: 'Test agent', version: '1.0', connected_at: '2026-01-01T10:00:00Z', last_activity_at: '2026-01-01T10:00:00Z' }],
}

const banner = () => screen.queryByTestId('screening-agent-connect')
/** Lets the poll's answer land. */
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetShellForTests()
  setScreeningTab('briefs')
  mocks.answers = [NONE]
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  useAgentActivity.setState({ snapshot: null })
})

describe('Screening with no agent connected', () => {
  it('offers connecting one over Briefs and Versions, and opens the connection settings', async () => {
    render(<ScreeningMode hasContent />)
    await settle()
    expect(banner()?.textContent).toContain('No agent connected')
    expect(screen.getByRole('tabpanel').contains(banner())).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Connect an agent…' }))
    const dialog = screen.getByRole('dialog', { name: 'Agent connection settings' })
    expect(dialog.contains(screen.getByTestId('agent-section'))).toBe(true)

    act(() => setScreeningTab('versions'))
    await settle()
    expect(banner()).not.toBeNull()
  })

  it('leaves the Activity tab to the agent panel, which says the same', async () => {
    act(() => setScreeningTab('activity'))
    render(<ScreeningMode hasContent />)
    await settle()
    expect(screen.getByTestId('agent-panel')).toBeTruthy()
    expect(banner()).toBeNull()
  })

  it('says nothing before main has answered', async () => {
    mocks.answers = [new Promise<AgentConnectionSnapshot>(() => {})]
    render(<ScreeningMode hasContent />)
    await settle()
    expect(banner()).toBeNull()
  })

  it('goes away once a client connects', async () => {
    vi.useFakeTimers()
    mocks.answers = [NONE, ONE]
    render(<ScreeningMode hasContent />)
    await settle()
    expect(banner()).not.toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(AGENT_CONNECTIONS_POLL_MS) })
    expect(banner()).toBeNull()
  })

  it('stays away while a work session is open', async () => {
    useAgentActivity.setState(s => ({ snapshot: { ...(s.snapshot ?? {}), session: { client: 'Test agent', reason: 'tighten' } } as never }))
    render(<ScreeningMode hasContent />)
    await settle()
    expect(banner()).toBeNull()
  })
})
