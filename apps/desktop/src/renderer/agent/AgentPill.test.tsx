// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentWorkSession } from '../../shared/agent-activity'
import type { BriefView } from '../../shared/brief'
import type { AgentPresence } from './presence'

const mocks = vi.hoisted(() => ({ presence: null as AgentPresence | null, consumer: vi.fn() }))
vi.mock('./presence', async (importActual) => ({
  ...await importActual<typeof import('./presence')>(), useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: mocks.consumer,
}))

import { AgentPill, PILL_BRIEF_MAX_CHARS, truncateBrief } from './AgentPill'
import { useAgentActivity } from './activityStore'
import { useBriefs } from '../state/briefsStore'

const SESSION: AgentWorkSession = { id: 'session-1', connection_id: 'conn-42', client: 'Test agent', reason: 'rough cut',
  started_at: '2026-09-10T08:30:15', ended_at: null, end_reason: null, checkpoint_id: 'cp-1' }

function presence(patch: Partial<AgentPresence> = {}): AgentPresence {
  return { state: 'working', session_id: SESSION.id, client: SESSION.client, connection_id: SESSION.connection_id, place: null, step: 'split_layer', ...patch }
}
function brief(id: string, text: string): BriefView {
  return { id, text, place: { kind: 'clip', composition_id: 'comp-1', layer_id: 'layer-1' }, status: 'taken', revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: SESSION.started_at, updated_at: SESSION.started_at, placed: false, composition_id: null, t_us: null, end_t_us: null }
}
function mockReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reduce && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
}
const pill = () => document.querySelector<HTMLElement>('.agent-pill')

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  mocks.presence = null
  mocks.consumer.mockReset()
  mockReducedMotion(false)
  useBriefs.setState({ briefs: [], loaded: false })
  useAgentActivity.setState({ snapshot: { workspace_id: 'project', revision: 1, session: SESSION, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks: [] } })
})
afterEach(() => cleanup())

describe('AgentPill', () => {
  it.each([
    ['working', true],
    ['viewing', false],
    ['idle', false],
  ] as const)('renders the %s state, pulsing only while working', (state, pulsing) => {
    const { step, ...rest } = presence({ state })
    mocks.presence = state === 'idle' ? rest : { ...rest, step: step! }
    render(<AgentPill />)
    expect(pill()?.dataset.state).toBe(state)
    expect(screen.getByText('Test agent')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe(state)
    expect(pill()?.querySelector('.agent-pill-dot')?.classList.contains('is-pulsing')).toBe(pulsing)
  })

  it('shows the brief the session serves, cut short, with the whole text in the tooltip', () => {
    const long = 'Tighten the interview so every pause longer than a second goes away'
    mocks.presence = presence({ brief_id: 'brief-7' })
    useBriefs.setState({ briefs: [brief('brief-other', 'Not this one'), brief('brief-7', long)], loaded: true })
    render(<AgentPill />)
    expect(mocks.consumer).toHaveBeenLastCalledWith(true)
    const shown = pill()!.querySelector('.agent-pill-brief')!.textContent!
    expect(shown).toBe(truncateBrief(long))
    expect([...shown].length).toBe(PILL_BRIEF_MAX_CHARS)
    expect(shown.endsWith('…')).toBe(true)
    expect(long.startsWith(shown.slice(0, -1))).toBe(true)
    expect(pill()!.title).toContain(long)
  })

  it('shows a short brief whole, and no brief when the session serves none', () => {
    mocks.presence = presence({ brief_id: 'brief-7' })
    useBriefs.setState({ briefs: [brief('brief-7', 'Trim the intro')], loaded: true })
    const { unmount } = render(<AgentPill />)
    expect(pill()!.querySelector('.agent-pill-brief')!.textContent).toBe('Trim the intro')
    unmount()
    mocks.presence = presence()
    render(<AgentPill />)
    expect(pill()!.querySelector('.agent-pill-brief')).toBeNull()
    expect(mocks.consumer).toHaveBeenLastCalledWith(false)
  })

  it('labels the step with the activity log tool label', () => {
    mocks.presence = presence({ step: 'render_frames' })
    render(<AgentPill />)
    const label = i18n.t('agent_panel.tools.render_frames', { defaultValue: 'render frames' })
    expect(pill()!.querySelector('.agent-pill-step')!.textContent).toBe(label)
  })

  it('names the client, the connection id and the session start in the tooltip', () => {
    mocks.presence = presence()
    render(<AgentPill />)
    const title = pill()!.title
    expect(title).toContain('Test agent')
    expect(title).toContain('conn-42')
    expect(title).toContain('08:30:15')
  })

  it('renders nothing with no session, or a compact No agent pill when asked', () => {
    const { container, unmount } = render(<AgentPill />)
    expect(container.innerHTML).toBe('')
    unmount()
    render(<AgentPill showWhenAbsent />)
    expect(pill()?.dataset.state).toBe('absent')
    expect(screen.getByText('No agent')).toBeTruthy()
    expect(pill()!.querySelector('.agent-pill-dot.is-pulsing')).toBeNull()
  })

  it('does not pulse while working when reduced motion is asked for', () => {
    mockReducedMotion(true)
    mocks.presence = presence({ state: 'working' })
    render(<AgentPill />)
    expect(pill()!.dataset.state).toBe('working')
    expect(pill()!.querySelector('.agent-pill-dot')!.classList.contains('is-pulsing')).toBe(false)
  })

  it('is a status, not a button, unless onOpen is given', () => {
    mocks.presence = presence()
    const { unmount } = render(<AgentPill />)
    expect(screen.queryByRole('button')).toBeNull()
    unmount()
    const onOpen = vi.fn()
    render(<AgentPill onOpen={onOpen} />)
    act(() => { fireEvent.click(screen.getByRole('button')) })
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
