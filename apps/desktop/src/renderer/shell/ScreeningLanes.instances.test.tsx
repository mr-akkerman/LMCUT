// @vitest-environment jsdom
// The marks one brief or tack has at several Group instances on Screening's
// lane strip share its hover: leaving one keeps the hover another still holds
// by the pointer or the keyboard focus. Marks of one item at one moment (the
// Group shown twice at once) keep a single Tab stop.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { AgentActivitySnapshot, TackView } from '../../shared/agent-activity'
import type { BriefView } from '../../shared/brief'
import type { LayerSummary, TrackSummary } from '../ipc'
import { shellDocumentDefaults } from '../../shared/shell'

const mocks = vi.hoisted(() => ({ seekToClamped: vi.fn() }))
vi.mock('../agent/reviewStore', async (importActual) => ({
  ...await importActual<typeof import('../agent/reviewStore')>(),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => [],
  useChangeMarkLabel: () => () => '',
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../state/navigation', () => ({ seekToClamped: mocks.seekToClamped }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))

import { ScreeningLanes } from './ScreeningLanes'
import { useShell } from './shellStore'
import { useAgentActivity } from '../agent/activityStore'
import { resetReviewForTests } from '../agent/reviewStore'
import { useReviewFocus } from '../agent/reviewFocus'
import { useBriefSelection } from '../state/briefSelectionStore'
import { useBriefs } from '../state/briefsStore'
import { useProjectStore } from '../state/projectStore'
import { compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: 'Video', label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers })

// `grp` at 2 s from its 0 and at 6 s from its 1 s, on a 10 s film.
const summary = summaryFixture({
  root: {
    duration_us: 10 * S, fps_num: 25, fps_den: 1,
    tracks: [track('v1', [
      groupLayerFixture({ id: 'first', compositionId: 'grp', tStartUs: 2 * S, tEndUs: 5 * S, srcInUs: 0, srcOutUs: 3 * S }),
      groupLayerFixture({ id: 'second', compositionId: 'grp', tStartUs: 6 * S, tEndUs: 8 * S, srcInUs: 1 * S, srcOutUs: 3 * S }),
    ])],
  },
  groups: [compositionFixture({ id: 'grp', duration_us: 4 * S, fps_num: 25, fps_den: 1 })],
})

const brief = (id: string, tUs: number): BriefView => ({
  id, text: `brief ${id}`, place: { kind: 'frame', composition_id: 'grp', t_us: tUs, follow: null }, status: 'open', revision: 1,
  reply: null, reply_to: null, reverts: null, created_at: '', updated_at: '', placed: true, composition_id: 'grp', t_us: tUs, end_t_us: null,
})

const tack = (id: string, tUs: number): TackView => ({
  id, session_id: null, connection_id: 'c', client: 'Agent', activity_id: 'a', kind: 'note', label: id, body: '', status: 'open',
  range: { composition_id: 'grp', t_us: tUs, end_t_us: null }, created_at: '', composition_id: 'grp', t_us: tUs, end_t_us: null,
  outdated: false, follows: null,
})

const snapshot = (tacks: TackView[]): AgentActivitySnapshot =>
  ({ workspace_id: 'project', revision: 1, session: null, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks })

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  mocks.seekToClamped.mockReset()
  resetReviewForTests()
  useShell.setState({ doc: { ...shellDocumentDefaults(), mode: 'screening' }, screeningTab: 'briefs' })
  useProjectStore.getState().apply(summary)
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  useBriefs.setState({ briefs: [brief('b', 1.6 * S), brief('early', 0.5 * S)], loaded: true })
  useReviewFocus.setState({ focus: null, hover: null })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useReviewFocus.setState({ focus: null, hover: null })
  useBriefSelection.setState({ selectedId: null, revealed: 0, hoveredId: null })
  useBriefs.setState({ briefs: [], loaded: false })
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  useShell.setState({ doc: shellDocumentDefaults(), screeningTab: 'activity' })
  resetReviewForTests()
  useProjectStore.getState().apply(null)
})

const briefMarks = (id: string) => screen.getAllByTestId('lane-brief').filter(el => el.getAttribute('data-brief-id') === id)

describe('ScreeningLanes — one item, marks at several instances', () => {
  it('keeps a brief hovered while another of its marks holds the keyboard focus', () => {
    render(<ScreeningLanes />)
    const [first, second] = briefMarks('b')
    fireEvent.focus(first!)
    fireEvent.mouseEnter(second!)
    fireEvent.mouseLeave(second!)
    expect(useBriefSelection.getState().hoveredId).toBe('b')
    fireEvent.blur(first!)
    expect(useBriefSelection.getState().hoveredId).toBeNull()
  })

  it('keeps a tack hovered while another of its marks holds the pointer', () => {
    useAgentActivity.getState().receive(snapshot([tack('n', 1.6 * S)]))
    // The Tacks tab lists the tack, so its marks may name it hovered.
    useAgentActivity.setState({ tab: 'tacks' })
    render(<ScreeningLanes />)
    const [first, second] = screen.getAllByTestId('lane-tack')
    fireEvent.mouseEnter(first!)
    fireEvent.focus(second!)
    fireEvent.blur(second!)
    expect(useReviewFocus.getState().hover).toEqual({ kind: 'tack', id: 'n' })
    fireEvent.mouseLeave(first!)
    expect(useReviewFocus.getState().hover).toBeNull()
  })

  it('lets the hover go when the last mark holding it goes', () => {
    render(<ScreeningLanes />)
    fireEvent.focus(briefMarks('b')[0]!)
    expect(useBriefSelection.getState().hoveredId).toBe('b')
    act(() => useBriefs.setState({ briefs: [] }))
    expect(useBriefSelection.getState().hoveredId).toBeNull()
  })

  it('keeps every instance mark a Tab stop when each seeks to its own moment', () => {
    render(<ScreeningLanes />)
    expect(briefMarks('b').map(m => m.tabIndex >= 0)).toEqual([true, true])
  })

  it('keeps one Tab stop for an item drawn twice at one moment', () => {
    // `grp` shown twice at once from 2 s, on two tracks.
    useProjectStore.getState().apply(summaryFixture({
      root: {
        duration_us: 10 * S, fps_num: 25, fps_den: 1,
        tracks: [
          track('v1', [groupLayerFixture({ id: 'left', compositionId: 'grp', tStartUs: 2 * S, tEndUs: 5 * S, srcOutUs: 3 * S })]),
          track('v2', [groupLayerFixture({ id: 'right', compositionId: 'grp', tStartUs: 2 * S, tEndUs: 5 * S, srcOutUs: 3 * S })]),
        ],
      },
      groups: [compositionFixture({ id: 'grp', duration_us: 4 * S, fps_num: 25, fps_den: 1 })],
    }))
    useAgentActivity.getState().receive(snapshot([tack('n', 1.6 * S)]))
    render(<ScreeningLanes />)
    expect(briefMarks('b').map(m => m.getAttribute('data-instance'))).toEqual(['left', 'right'])
    expect(briefMarks('b').map(m => m.tabIndex >= 0)).toEqual([true, false])
    expect(screen.getAllByTestId('lane-tack').map(m => m.tabIndex >= 0)).toEqual([true, false])
  })
})
