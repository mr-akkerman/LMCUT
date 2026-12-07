// @vitest-environment jsdom
// The pill names its brief's status beside the brief (ADR 0167 § State and
// drawing), in the UI language.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import i18n from '../i18n'
import type { BriefStatus, BriefView } from '../../shared/brief'
import type { AgentPresence } from './presence'

const mocks = vi.hoisted(() => ({ presence: null as AgentPresence | null }))
vi.mock('./presence', async (importActual) => ({
  ...await importActual<typeof import('./presence')>(), useAgentPresence: () => mocks.presence,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))

import { AgentPill } from './AgentPill'
import { useBriefs } from '../state/briefsStore'

function brief(status: BriefStatus): BriefView {
  return { id: 'brief-1', text: 'Trim the intro', place: { kind: 'clip', composition_id: 'comp-1', layer_id: 'layer-1' }, status, revision: 1,
    reply: null, reply_to: null, reverts: null, created_at: '2026-09-10T08:30:15', updated_at: '2026-09-10T08:30:15',
    placed: false, composition_id: null, t_us: null, end_t_us: null }
}
const status = () => document.querySelector('.agent-pill-brief-status')?.textContent ?? null

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  mocks.presence = { state: 'working', session_id: 's-1', client: 'Agent', connection_id: 'c-1', place: null, step: 'split_layer', brief_id: 'brief-1' }
})
afterEach(() => { cleanup(); useBriefs.setState({ briefs: [], loaded: false }) })

describe('AgentPill brief status', () => {
  it.each([
    ['open', 'waiting for agent'],
    ['taken', 'agent working'],
    ['done', 'ready to review'],
    ['closed', 'closed'],
  ] as const)('names a %s brief', (s, label) => {
    useBriefs.setState({ briefs: [brief(s)], loaded: true })
    render(<AgentPill />)
    expect(status()).toBe(label)
  })

  it('speaks Russian in ru-RU', async () => {
    await i18n.changeLanguage('ru-RU')
    useBriefs.setState({ briefs: [brief('taken')], loaded: true })
    render(<AgentPill />)
    expect(status()).toBe('агент работает')
  })

  it('shows no status without a brief', () => {
    const { brief_id: _, ...unbriefed } = mocks.presence!
    mocks.presence = unbriefed
    render(<AgentPill />)
    expect(status()).toBeNull()
  })
})
