// @vitest-environment jsdom
// A brief and an open tack inside a Group on Screening's lane strip: a mark at
// each instance of the Group, where that instance plays the place; a press on
// one selects the item and seeks to that instance; a hover on one lights every
// instance's mark, as the card's hover does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

describe('ScreeningLanes — briefs and tacks inside a Group', () => {
  it('draws a brief at each instance that plays its place, at the instance time', () => {
    render(<ScreeningLanes />)
    const marks = briefMarks('b')
    expect(marks.map(m => m.getAttribute('data-instance'))).toEqual(['first', 'second'])
    expect(marks.map(m => m.style.left)).toEqual(['36%', '66%'])
    expect(marks.map(m => m.textContent)).toEqual(['1', '1'])
    // The second instance starts 1 s into the Group, past this brief.
    expect(briefMarks('early').map(m => m.getAttribute('data-instance'))).toEqual(['first'])
  })

  it('selects the brief and seeks to the instance pressed', () => {
    render(<ScreeningLanes />)
    fireEvent.click(briefMarks('b')[1]!)
    expect(useBriefSelection.getState().selectedId).toBe('b')
    expect(mocks.seekToClamped).toHaveBeenCalledWith(6.6 * S)
  })

  it('lights every instance mark while one is hovered', () => {
    render(<ScreeningLanes />)
    fireEvent.mouseEnter(briefMarks('b')[0]!)
    expect(useBriefSelection.getState().hoveredId).toBe('b')
    expect(briefMarks('b').map(m => m.getAttribute('data-hovered'))).toEqual(['true', 'true'])
    fireEvent.mouseLeave(briefMarks('b')[0]!)
    expect(useBriefSelection.getState().hoveredId).toBeNull()
  })

  it('draws an open tack at each instance and seeks to the one pressed', () => {
    useAgentActivity.getState().receive(snapshot([tack('n', 1.6 * S)]))
    render(<ScreeningLanes />)
    const marks = screen.getAllByTestId('lane-tack')
    expect(marks.map(m => m.getAttribute('data-instance'))).toEqual(['first', 'second'])
    fireEvent.click(marks[1]!)
    expect(useReviewFocus.getState().focus).toMatchObject({ kind: 'tack', id: 'n' })
    expect(mocks.seekToClamped).toHaveBeenCalledWith(6.6 * S)
  })
})
