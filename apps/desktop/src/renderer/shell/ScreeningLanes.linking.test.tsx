// @vitest-environment jsdom
// The lane strip and the right column point at each other (ADR 0169): every
// open tack is a mark in its kind's look; the pointer or the keyboard focus on
// a mark names it as hovered, and only the keyboard's scrolls its card or row
// into view; a card's or row's hover and selection light the mark, and a
// hover change re-renders the two marks it names; a press on a tack selects
// it and seeks, a press on a change selects it and a double-click, or a press
// on the selected change, seeks; a drag from a change bar selects a range.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import i18n from '../i18n'
import type { ReviewRangeMark } from '../agent/reviewHighlight'
import type { AgentActivitySnapshot, TackView } from '../../shared/agent-activity'
import type { BriefView } from '../../shared/brief'
import { shellDocumentDefaults } from '../../shared/shell'

const mocks = vi.hoisted(() => ({ ranges: [] as ReviewRangeMark[], seekToClamped: vi.fn(), scrolled: [] as string[], renders: [] as string[] }))
vi.mock('../agent/reviewStore', async (importActual) => ({
  ...await importActual<typeof import('../agent/reviewStore')>(),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => mocks.ranges,
  useChangeMarkLabel: () => (m: ReviewRangeMark) => `${m.cls} ${m.changeId}`,
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../state/navigation', () => ({ seekToClamped: mocks.seekToClamped }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))
// Which card or row the strip scrolled into view, by its naming attribute.
vi.mock('../lib/scrollIntoViewWithin', () => ({
  scrollIntoViewWithin: (el: Element) => {
    const attr = [...el.attributes].find(a => a.name.startsWith('data-'))!
    mocks.scrolled.push(`${attr.name}=${attr.value}`)
  },
}))
// Every mark reads its own hover once per render: the ids it is read for are
// the marks that rendered.
vi.mock('../agent/reviewFocus', async (importActual) => {
  const actual = await importActual<typeof import('../agent/reviewFocus')>()
  return {
    ...actual,
    useIsReviewHovered: (...args: Parameters<typeof actual.useIsReviewHovered>) => {
      mocks.renders.push(args[1])
      return actual.useIsReviewHovered(...args)
    },
  }
})
vi.mock('../state/briefSelectionStore', async (importActual) => {
  const actual = await importActual<typeof import('../state/briefSelectionStore')>()
  return {
    ...actual,
    useIsBriefHovered: (id: string) => {
      mocks.renders.push(id)
      return actual.useIsBriefHovered(id)
    },
  }
})

import { ScreeningLanes } from './ScreeningLanes'
import { laneSeekUs } from './screeningLaneModel'
import { SCREENING_TABPANEL_ID, useShell } from './shellStore'
import { useAgentActivity } from '../agent/activityStore'
import { resetReviewForTests } from '../agent/reviewStore'
import { selectTack, setReviewFocus, setReviewHover, useReviewFocus } from '../agent/reviewFocus'
import { useReview } from '../agent/reviewStore'
import { hoverBrief, revealBrief, useBriefSelection } from '../state/briefSelectionStore'
import { useScreeningRange } from '../state/screeningRangeStore'
import { useBriefs } from '../state/briefsStore'
import { useProjectStore } from '../state/projectStore'
import { ROOT_ID, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000
const GRID = { fps_num: 25, fps_den: 1, duration_us: 10 * S }

function tack(id: string, kind: TackView['kind'], tUs: number): TackView {
  return {
    id, session_id: null, connection_id: 'c', client: 'Agent', activity_id: 'a', kind, label: `${kind} ${id}`, body: '', status: 'open',
    range: { composition_id: ROOT_ID, t_us: tUs, end_t_us: null }, created_at: '', composition_id: ROOT_ID, t_us: tUs, end_t_us: null,
    outdated: false, follows: null,
  }
}

function brief(id: string, tUs: number): BriefView {
  return {
    id, text: `brief ${id}`, place: { kind: 'frame', composition_id: ROOT_ID, t_us: tUs, follow: null }, status: 'open', revision: 1,
    reply: null, reply_to: null, reverts: null, created_at: '', updated_at: '', placed: true, composition_id: ROOT_ID, t_us: tUs, end_t_us: null,
  }
}

const snapshot = (tacks: TackView[]): AgentActivitySnapshot =>
  ({ workspace_id: 'project', revision: 1, session: null, sessions: [], activities: [], evicted: 0, lock_reason: null, checkpoints: [], tacks })

/** The right column's panel with one card or row per `attr`=`id`. */
function column(rows: Array<[string, string]>): void {
  const panel = document.createElement('div')
  panel.id = SCREENING_TABPANEL_ID
  for (const [attr, id] of rows) {
    const row = document.createElement('div')
    row.setAttribute(attr, id)
    panel.appendChild(row)
  }
  document.body.appendChild(panel)
}

const mark = (testId: string, id: string, attr: string) =>
  screen.getAllByTestId(testId).find(el => el.getAttribute(attr) === id)!

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  mocks.ranges = []
  mocks.seekToClamped.mockReset()
  mocks.scrolled = []
  mocks.renders = []
  resetReviewForTests()
  useShell.setState({ doc: { ...shellDocumentDefaults(), mode: 'screening' }, screeningTab: 'briefs' })
  useProjectStore.getState().apply(summaryFixture({ root: { duration_us: GRID.duration_us, fps_num: GRID.fps_num, fps_den: GRID.fps_den } }))
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  useAgentActivity.getState().receive(snapshot([tack('q', 'question', 1 * S), tack('n', 'note', 2 * S), tack('i', 'issue', 3 * S)]))
  useBriefs.setState({ briefs: [brief('b', 4 * S)], loaded: true })
  useReviewFocus.setState({ focus: null, hover: null })
})
afterEach(() => {
  cleanup()
  document.getElementById(SCREENING_TABPANEL_ID)?.remove()
  vi.unstubAllGlobals()
  useReviewFocus.setState({ focus: null, hover: null })
  useBriefSelection.setState({ selectedId: null, revealed: 0, hoveredId: null })
  useScreeningRange.setState({ range: null })
  useBriefs.setState({ briefs: [], loaded: false })
  useAgentActivity.setState({ snapshot: null, tab: 'activity', expanded: {} })
  useShell.setState({ doc: shellDocumentDefaults(), screeningTab: 'activity' })
  resetReviewForTests()
  useProjectStore.getState().apply(null)
})

describe('ScreeningLanes — every open tack on the Briefs row', () => {
  it('draws each kind as its own mark, labelled by kind, questions drawn last', () => {
    render(<ScreeningLanes />)
    const row = screen.getByRole('group', { name: 'Briefs' })
    const tacks = [...row.querySelectorAll<HTMLElement>('[data-testid="lane-tack"]')]
    expect(tacks.map(t => t.getAttribute('data-kind'))).toEqual(['note', 'issue', 'question'])
    expect(tacks.map(t => t.className.split(' ').find(c => c.startsWith('kind-')))).toEqual(['kind-note', 'kind-issue', 'kind-question'])
    expect(tacks.map(t => t.getAttribute('aria-label')!.split(' at ')[0])).toEqual(['Agent note', 'Agent issue', 'Agent question'])
    expect(tacks[2]!.textContent).toBe('?')
  })
})

describe('ScreeningLanes — lane to column', () => {
  it('names a brief mark under the pointer as hovered without scrolling the column; leaving lets it go', () => {
    column([['data-brief-card', 'b']])
    render(<ScreeningLanes />)
    const m = mark('lane-brief', 'b', 'data-brief-id')
    fireEvent.mouseEnter(m)
    expect(useBriefSelection.getState().hoveredId).toBe('b')
    expect(mocks.scrolled).toEqual([])
    fireEvent.mouseLeave(m)
    expect(useBriefSelection.getState().hoveredId).toBeNull()
  })

  it('takes the keyboard focus on a mark as its hover, and scrolls its card or row into view for the keyboard only', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    column([['data-tack-id', 'n'], ['data-brief-card', 'b']])
    render(<ScreeningLanes />)
    const m = mark('lane-tack', 'n', 'data-tack-id')
    fireEvent.keyDown(window, { key: 'Tab' })
    fireEvent.focus(m)
    expect(useReviewFocus.getState().hover).toEqual({ kind: 'tack', id: 'n' })
    expect(mocks.scrolled).toEqual(['data-tack-id=n'])
    fireEvent.blur(m)
    expect(useReviewFocus.getState().hover).toBeNull()
    fireEvent.focus(mark('lane-brief', 'b', 'data-brief-id'))
    expect(useBriefSelection.getState().hoveredId).toBe('b')
    expect(mocks.scrolled).toEqual(['data-tack-id=n', 'data-brief-card=b'])
  })

  it('scrolls nothing for a focus the pointer gave, or the window handed back on its return', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    column([['data-tack-id', 'n']])
    render(<ScreeningLanes />)
    const m = mark('lane-tack', 'n', 'data-tack-id')
    fireEvent.keyDown(window, { key: 'Tab' })
    fireEvent.pointerDown(m)
    fireEvent.focus(m)
    expect(useReviewFocus.getState().hover).toEqual({ kind: 'tack', id: 'n' })
    fireEvent.blur(m)
    fireEvent.keyDown(window, { key: 'Tab' })
    fireEvent.blur(window)
    fireEvent.focus(m)
    expect(mocks.scrolled).toEqual([])
  })

  it('selects a note and opens its row in Activity, seeking to it', () => {
    render(<ScreeningLanes />)
    fireEvent.click(mark('lane-tack', 'n', 'data-tack-id'))
    expect(useReviewFocus.getState().focus).toEqual({ kind: 'tack', id: 'n' })
    expect([useShell.getState().screeningTab, useAgentActivity.getState().tab]).toEqual(['activity', 'tacks'])
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(2 * S, GRID))
  })

  it('selects a question where its card is, and seeks to it as it always did', () => {
    render(<ScreeningLanes />)
    fireEvent.click(mark('lane-tack', 'q', 'data-tack-id'))
    expect(useReviewFocus.getState().focus).toEqual({ kind: 'tack', id: 'q' })
    expect(useShell.getState().screeningTab).toBe('briefs')
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(1 * S, GRID))
  })

  it('selects a change on a press without seeking; a double-click, or a press on the selected one, seeks', () => {
    mocks.ranges = [{ changeId: 'Layer:a', cls: 'added', compositionId: ROOT_ID, tStartUs: 5 * S, tEndUs: 6 * S }]
    render(<ScreeningLanes />)
    const m = () => mark('lane-change', 'Layer:a', 'data-change-id')
    fireEvent.click(m())
    expect(useReviewFocus.getState().focus).toEqual({ kind: 'change', source: 'review', id: 'Layer:a' })
    expect([useShell.getState().screeningTab, useAgentActivity.getState().tab]).toEqual(['activity', 'changes'])
    expect(mocks.seekToClamped).not.toHaveBeenCalled()
    fireEvent.click(m())
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(5 * S, GRID))
    mocks.seekToClamped.mockReset()
    act(() => setReviewFocus(null))
    fireEvent.doubleClick(m())
    expect(useReviewFocus.getState().focus).toEqual({ kind: 'change', source: 'review', id: 'Layer:a' })
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(5 * S, GRID))
  })
})

describe('ScreeningLanes — one selection in Screening', () => {
  it('lets a tack go when a brief is selected on the lane, and the brief go when a tack is', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    render(<ScreeningLanes />)
    fireEvent.click(mark('lane-tack', 'n', 'data-tack-id'))
    fireEvent.click(mark('lane-brief', 'b', 'data-brief-id'))
    expect([useBriefSelection.getState().selectedId, useReviewFocus.getState().focus]).toEqual(['b', null])
    fireEvent.click(mark('lane-tack', 'i', 'data-tack-id'))
    expect([useBriefSelection.getState().selectedId, useReviewFocus.getState().focus]).toEqual([null, { kind: 'tack', id: 'i' }])
  })

  it('lets them go the same way when the column selects', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    render(<ScreeningLanes />)
    act(() => revealBrief('b'))
    act(() => selectTack('n'))
    expect(mark('lane-brief', 'b', 'data-brief-id').getAttribute('aria-pressed')).toBe('false')
    act(() => revealBrief('b'))
    expect(mark('lane-tack', 'n', 'data-tack-id').hasAttribute('data-selected')).toBe(false)
  })
})

describe('ScreeningLanes — a change bar', () => {
  const ranges: ReviewRangeMark[] = [{ changeId: 'Layer:a', cls: 'added', compositionId: ROOT_ID, tStartUs: 5 * S, tEndUs: 6 * S }]
  const body = () => {
    const el = screen.getByTestId('screening-lane-body')
    el.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 80, right: 1000, bottom: 80, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
    return el
  }

  it('opens the Review view\'s change even while the Activity tab shows a call holding it', () => {
    mocks.ranges = ranges
    useReview.setState({ activity: { status: 'ready', highlight: { changes: new Map([['Layer:a', {} as never]]) } } as never })
    useShell.setState({ screeningTab: 'activity' })
    render(<ScreeningLanes />)
    fireEvent.click(mark('lane-change', 'Layer:a', 'data-change-id'))
    expect(useReviewFocus.getState().focus).toEqual({ kind: 'change', source: 'review', id: 'Layer:a' })
    expect([useShell.getState().screeningTab, useAgentActivity.getState().tab]).toEqual(['activity', 'changes'])
  })

  it('is no toggle: it says how to seek while it is selected', () => {
    mocks.ranges = ranges
    render(<ScreeningLanes />)
    const m = () => mark('lane-change', 'Layer:a', 'data-change-id')
    expect([m().hasAttribute('aria-pressed'), m().hasAttribute('aria-describedby')]).toEqual([false, false])
    fireEvent.click(m())
    const hint = document.getElementById(m().getAttribute('aria-describedby')!)
    expect(hint?.textContent).toBe('Enter again to seek')
  })

  it('selects a range on a drag that starts on it, and selects the change on a press that stays', () => {
    vi.stubGlobal('PointerEvent', window.MouseEvent)
    mocks.ranges = ranges
    render(<ScreeningLanes />)
    const strip = body()
    const m = () => mark('lane-change', 'Layer:a', 'data-change-id')
    fireEvent.pointerDown(m(), { button: 0, clientX: 520 })
    fireEvent.pointerMove(window, { clientX: 700 })
    fireEvent.pointerUp(window, { clientX: 700 })
    fireEvent.click(m())
    expect(useScreeningRange.getState().range).toMatchObject({ composition_id: ROOT_ID, t_us: 5.2 * S, end_t_us: 7 * S })
    expect(useReviewFocus.getState().focus).toBeNull()
    expect(mocks.seekToClamped).not.toHaveBeenCalled()

    fireEvent.pointerDown(m(), { button: 0, clientX: 520 })
    fireEvent.pointerMove(window, { clientX: 521 })
    fireEvent.pointerUp(window, { clientX: 521 })
    fireEvent.click(m())
    expect(useReviewFocus.getState().focus).toEqual({ kind: 'change', source: 'review', id: 'Layer:a' })
    expect(useScreeningRange.getState().range).not.toBeNull()
    expect(mocks.seekToClamped).not.toHaveBeenCalled()
    expect(strip.contains(m())).toBe(true)
  })
})

describe('ScreeningLanes — a mark that goes', () => {
  it('lets go of the hover it set when it moves off the root, closes or moves under a still pointer', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    render(<ScreeningLanes />)
    const tacks = useAgentActivity.getState().snapshot!.tacks
    fireEvent.mouseEnter(mark('lane-tack', 'n', 'data-tack-id'))
    expect(useReviewFocus.getState().hover).toEqual({ kind: 'tack', id: 'n' })
    act(() => useAgentActivity.getState().receive({ ...snapshot(tacks.map(x => (x.id === 'n' ? { ...x, t_us: 6 * S } : x))), revision: 2 }))
    expect(useReviewFocus.getState().hover).toBeNull()
    fireEvent.mouseEnter(mark('lane-tack', 'i', 'data-tack-id'))
    act(() => useAgentActivity.getState().receive({ ...snapshot(tacks.map(x => (x.id === 'i' ? { ...x, status: 'resolved' as const } : x))), revision: 3 }))
    expect(useReviewFocus.getState().hover).toBeNull()
  })

  it('lets go of a brief\'s hover when the brief loses its place', () => {
    render(<ScreeningLanes />)
    fireEvent.mouseEnter(mark('lane-brief', 'b', 'data-brief-id'))
    expect(useBriefSelection.getState().hoveredId).toBe('b')
    act(() => useBriefs.setState({ briefs: [{ ...brief('b', 4 * S), placed: false, t_us: null, composition_id: null }] }))
    expect(screen.queryAllByTestId('lane-brief')).toHaveLength(0)
    expect(useBriefSelection.getState().hoveredId).toBeNull()
  })

  it('leaves a hover another mark or card took', () => {
    render(<ScreeningLanes />)
    fireEvent.mouseEnter(mark('lane-brief', 'b', 'data-brief-id'))
    act(() => hoverBrief('other'))
    act(() => useBriefs.setState({ briefs: [] }))
    expect(useBriefSelection.getState().hoveredId).toBe('other')
  })
})

describe('ScreeningLanes — column to lane', () => {
  it('re-renders only the two marks a hover moves between', () => {
    mocks.ranges = [{ changeId: 'Layer:a', cls: 'added', compositionId: ROOT_ID, tStartUs: 5 * S, tEndUs: 6 * S }]
    useAgentActivity.setState({ tab: 'tacks' })
    render(<ScreeningLanes />)
    mocks.renders = []
    act(() => setReviewHover({ kind: 'tack', id: 'n' }))
    expect(mocks.renders).toEqual(['n'])
    mocks.renders = []
    act(() => setReviewHover({ kind: 'tack', id: 'i' }))
    expect(new Set(mocks.renders)).toEqual(new Set(['n', 'i']))
    mocks.renders = []
    act(() => hoverBrief('b'))
    expect(mocks.renders).toEqual(['b'])
  })

  it('lights the mark of the card or row under the pointer', () => {
    mocks.ranges = [{ changeId: 'Layer:a', cls: 'added', compositionId: ROOT_ID, tStartUs: 5 * S, tEndUs: 6 * S }]
    render(<ScreeningLanes />)
    act(() => hoverBrief('b'))
    expect(mark('lane-brief', 'b', 'data-brief-id').hasAttribute('data-hovered')).toBe(true)
    act(() => setReviewHover({ kind: 'tack', id: 'q' }))
    expect(mark('lane-tack', 'q', 'data-tack-id').hasAttribute('data-hovered')).toBe(true)
    expect(mark('lane-tack', 'n', 'data-tack-id').hasAttribute('data-hovered')).toBe(false)
    act(() => useAgentActivity.setState({ tab: 'changes' }))
    act(() => setReviewHover({ kind: 'change', source: 'review', id: 'Layer:a' }))
    expect(mark('lane-change', 'Layer:a', 'data-change-id').hasAttribute('data-hovered')).toBe(true)
  })

  it('marks the item selected in the column as selected on the lane', () => {
    useAgentActivity.setState({ tab: 'tacks' })
    render(<ScreeningLanes />)
    act(() => setReviewFocus({ kind: 'tack', id: 'i' }))
    const m = mark('lane-tack', 'i', 'data-tack-id')
    expect([m.hasAttribute('data-selected'), m.getAttribute('aria-pressed')]).toEqual([true, 'true'])
    expect(mark('lane-tack', 'n', 'data-tack-id').getAttribute('aria-pressed')).toBe('false')
  })
})
