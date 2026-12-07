// @vitest-environment jsdom
// The Tacks and Changes tabs' rows read their own selection and hover: a hover
// moving between rows (or lane marks) re-renders the two rows it names, and a
// row leaving lets go of the hover only while it still names that row, never
// one another row or a lane mark took.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentActivitySnapshot, TackView } from '../../shared/agent-activity'
import type { Change, ReviewView } from '../../shared/review'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), renders: [] as string[] }))
vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/events', () => ({ listen: vi.fn(async () => () => {}) }))
// Every row reads its own hover once per render: the ids it is read for are
// the rows that rendered.
vi.mock('./reviewFocus', async (importActual) => {
  const actual = await importActual<typeof import('./reviewFocus')>()
  return {
    ...actual,
    useIsReviewHovered: (...args: Parameters<typeof actual.useIsReviewHovered>) => {
      mocks.renders.push(args[1])
      return actual.useIsReviewHovered(...args)
    },
  }
})

import { TacksTab } from './TacksTab'
import { ChangesTab } from './ChangesTab'
import { useAgentActivity } from './activityStore'
import { resetReviewForTests } from './reviewStore'
import { setReviewHover, useReviewFocus } from './reviewFocus'
import { useProjectStore } from '../state/projectStore'
import { ROOT_ID, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000
const tack = (id: string): TackView => ({
  id, session_id: null, connection_id: 'c', client: 'Agent', activity_id: 'a', kind: 'note', label: `note ${id}`, body: '', status: 'open',
  range: { composition_id: ROOT_ID, t_us: S, end_t_us: null }, created_at: '', composition_id: ROOT_ID, t_us: S, end_t_us: null,
  outdated: false, follows: null,
})
const snapshot = (tacks: TackView[]): AgentActivitySnapshot =>
  ({ workspace_id: 'project', revision: 1, session: null, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks })
const change = (id: Change['id'], s: number): Change =>
  ({ id, class: 'added', details: [], composition_id: ROOT_ID, ranges: [{ composition_id: ROOT_ID, track_id: null, t_start_us: s, t_end_us: s + S }] })
const view: ReviewView = {
  version: { session: 1, revision: 1, baseline_revision: 1 }, content_revision: 1, has_baseline: true,
  unreviewed: [change('Layer:a', 0), change('Layer:b', 2 * S), change('Layer:c', 4 * S)], user: [], user_count: 0, decorations: [],
}
const row = (attr: string, id: string) => document.querySelector<HTMLElement>(`[${attr}="${id}"]`)!
// The review view arrives through the mocked invoke: wait for its three rows.
const changeRows = () => waitFor(() => expect(document.querySelectorAll('[data-change-id]')).toHaveLength(3))
const hover = () => useReviewFocus.getState().hover

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetReviewForTests()
  mocks.renders = []
  mocks.invoke.mockReset().mockImplementation(async (channel: string) => (channel === 'review_view' ? view : { available: true, url: '', connections: [] }))
  useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 10 * S } }))
  useAgentActivity.setState({ snapshot: null, ready: true, tab: 'tacks', expanded: {} })
  useAgentActivity.getState().receive(snapshot([tack('a'), tack('b'), tack('c')]))
  useReviewFocus.setState({ focus: null, hover: null })
})
afterEach(() => {
  cleanup()
  useReviewFocus.setState({ focus: null, hover: null })
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  resetReviewForTests()
  useProjectStore.getState().apply(null)
})

describe('Tacks tab rows', () => {
  it('re-renders only the two rows a hover moves between', () => {
    render(<TacksTab />)
    expect(document.querySelectorAll('[data-tack-id]')).toHaveLength(3)
    mocks.renders = []
    act(() => setReviewHover({ kind: 'tack', id: 'a' }))
    expect(mocks.renders).toEqual(['a'])
    mocks.renders = []
    act(() => setReviewHover({ kind: 'tack', id: 'b' }))
    expect(new Set(mocks.renders)).toEqual(new Set(['a', 'b']))
  })

  it('a leave or blur lets go of its own hover only', () => {
    render(<TacksTab />)
    fireEvent.mouseEnter(row('data-tack-id', 'a'))
    act(() => setReviewHover({ kind: 'tack', id: 'b' }))
    fireEvent.mouseLeave(row('data-tack-id', 'a'))
    fireEvent.blur(row('data-tack-id', 'a'))
    expect(hover()).toEqual({ kind: 'tack', id: 'b' })
    fireEvent.mouseLeave(row('data-tack-id', 'b'))
    expect(hover()).toBeNull()
  })
})

describe('Changes tab rows', () => {
  beforeEach(() => { useAgentActivity.setState({ tab: 'changes' }) })

  it('re-renders only the two rows a hover moves between', async () => {
    render(<ChangesTab />)
    await changeRows()
    mocks.renders = []
    act(() => setReviewHover({ kind: 'change', source: 'review', id: 'Layer:a' }))
    expect(mocks.renders).toEqual(['Layer:a'])
    mocks.renders = []
    act(() => setReviewHover({ kind: 'change', source: 'review', id: 'Layer:c' }))
    expect(new Set(mocks.renders)).toEqual(new Set(['Layer:a', 'Layer:c']))
  })

  it('a leave or blur lets go of its own hover only', async () => {
    render(<ChangesTab />)
    await changeRows()
    fireEvent.focus(row('data-change-id', 'Layer:a'))
    act(() => setReviewHover({ kind: 'change', source: 'review', id: 'Layer:b' }))
    fireEvent.blur(row('data-change-id', 'Layer:a'))
    fireEvent.mouseLeave(row('data-change-id', 'Layer:a'))
    expect(hover()).toEqual({ kind: 'change', source: 'review', id: 'Layer:b' })
    fireEvent.blur(row('data-change-id', 'Layer:b'))
    expect(hover()).toBeNull()
  })
})
