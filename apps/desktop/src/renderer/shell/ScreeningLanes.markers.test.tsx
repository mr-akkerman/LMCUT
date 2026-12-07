// @vitest-environment jsdom
// The root's markers on Screening's lane strip (ADR 0169): drawn in their own
// row whatever Editing's "show markers" toggle says, labelled for assistive
// tech, read-only; a press or a double-click on one seeks the player to it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import i18n from '../i18n'
import type { MarkerSummary } from '../ipc'
import { shellDocumentDefaults } from '../../shared/shell'

const mocks = vi.hoisted(() => ({ seekToClamped: vi.fn() }))
vi.mock('../agent/reviewStore', async (importActual) => ({
  ...await importActual<typeof import('../agent/reviewStore')>(),
  useReviewConsumer: () => {},
  useCompositionChangeRanges: () => [],
}))
vi.mock('../state/briefsStore', async (importActual) => ({
  ...await importActual<typeof import('../state/briefsStore')>(), useBriefsConsumer: () => {},
}))
vi.mock('../state/navigation', () => ({ seekToClamped: mocks.seekToClamped }))
vi.mock('../ipc', async (importActual) => ({ ...await importActual<typeof import('../ipc')>(), shellGet: vi.fn(), shellSet: vi.fn() }))

import { ScreeningLanes } from './ScreeningLanes'
import { laneSeekUs } from './screeningLaneModel'
import { useShell } from './shellStore'
import { useAppSettingsStore } from '../settings/appSettingsStore'
import { useProjectStore } from '../state/projectStore'
import { useScreeningRange } from '../state/screeningRangeStore'
import { compositionFixture, summaryFixture } from '../testing/summaryFixture'

const S = 1_000_000
const GRID = { fps_num: 25, fps_den: 1, duration_us: 10 * S }

function marker(id: string, tUs: number, over: Partial<MarkerSummary> = {}): MarkerSummary {
  return {
    id, t_us: tUs, end_t_us: null, label: `label ${id}`, note: '', color_hint: '#22cc55',
    anchor_layer: null, anchor_src_us: null, hibernating: false, ...over,
  }
}

const MARKERS = [marker('cut', 2 * S), marker('vo', 4 * S, { end_t_us: 6 * S }), marker('blank', 8 * S, { label: '  ' })]

function load(markers: MarkerSummary[] = MARKERS): void {
  useProjectStore.getState().apply(summaryFixture({
    root: { ...GRID, markers },
    groups: [compositionFixture({ id: 'group', markers: [marker('inside', 1 * S)] })],
  }))
}

const row = () => screen.getByRole('group', { name: 'Markers' })
const markOf = (id: string) => row().querySelector<HTMLElement>(`[data-marker-id="${id}"]`)!

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  mocks.seekToClamped.mockReset()
  useShell.setState({ doc: { ...shellDocumentDefaults(), mode: 'screening' }, screeningTab: 'briefs' })
  useScreeningRange.setState({ range: null })
  load()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useShell.setState({ doc: shellDocumentDefaults(), screeningTab: 'activity' })
  useScreeningRange.setState({ range: null })
  useProjectStore.getState().apply(null)
})

describe('ScreeningLanes — markers', () => {
  it("draws the root's markers in their own row, each named with its place and label", () => {
    render(<ScreeningLanes />)
    const marks = within(row()).getAllByRole('button')
    expect(marks.map(m => m.getAttribute('aria-label'))).toEqual([
      'Marker at 00:00:02:00: label cut',
      'Marker, 00:00:04:00–00:00:06:00: label vo',
      'Marker at 00:00:08:00: Marker',
    ])
    expect(markOf('cut').className).toContain('is-mark')
    expect(markOf('vo').className).toContain('is-span')
    expect(markOf('cut').style.getPropertyValue('--lane-marker-hue')).toBe('#22cc55')
    // A Group's marker is on the Group's timeline, which the strip does not draw.
    expect(row().querySelector('[data-marker-id="inside"]')).toBeNull()
  })

  it("draws them while Editing's show-markers toggle is off", () => {
    const settings = useAppSettingsStore.getState().settings
    useAppSettingsStore.setState({ settings: { ...settings, markers_visible: false } })
    try {
      render(<ScreeningLanes />)
      expect(within(row()).getAllByRole('button')).toHaveLength(MARKERS.length)
    } finally {
      useAppSettingsStore.setState({ settings })
    }
  })

  it('leaves out a hibernating marker', () => {
    load([marker('awake', 1 * S), marker('asleep', 3 * S, { anchor_layer: 'l', hibernating: true })])
    render(<ScreeningLanes />)
    expect(within(row()).getAllByRole('button').map(m => m.getAttribute('data-marker-id'))).toEqual(['awake'])
  })

  it('leaves out a marker past the film and ends a range at the end of the strip', () => {
    load([marker('in', 9 * S, { end_t_us: 14 * S }), marker('past', 12 * S)])
    render(<ScreeningLanes />)
    expect(within(row()).getAllByRole('button').map(m => m.getAttribute('aria-label'))).toEqual([
      'Marker, 00:00:09:00–00:00:10:00: label in',
    ])
    // The span ends at the strip's right edge, not past it.
    expect(parseFloat(markOf('in').style.left) + parseFloat(markOf('in').style.width)).toBeCloseTo(100)
  })

  it('seeks to a marker on a press and on a double-click', async () => {
    const user = userEvent.setup()
    render(<ScreeningLanes />)
    await user.click(markOf('cut'))
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(2 * S, GRID))
    mocks.seekToClamped.mockReset()
    await user.dblClick(markOf('blank'))
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(8 * S, GRID))
  })

  it('seeks to the focused marker on Enter and on Space', async () => {
    const user = userEvent.setup()
    render(<ScreeningLanes />)
    markOf('vo').focus()
    await user.keyboard('{Enter}')
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(4 * S, GRID))
    markOf('cut').focus()
    await user.keyboard(' ')
    expect(mocks.seekToClamped).toHaveBeenLastCalledWith(laneSeekUs(2 * S, GRID))
  })

  it('is read-only: a drag from a marker neither moves it nor selects a range, and no menu opens on it', () => {
    const before = useProjectStore.getState().summary
    render(<ScreeningLanes />)
    const m = markOf('cut')
    const left = m.style.left
    fireEvent.pointerDown(m, { button: 0, pointerId: 1, clientX: 10 })
    fireEvent.pointerMove(m, { pointerId: 1, clientX: 60 })
    fireEvent.pointerUp(m, { pointerId: 1, clientX: 60 })
    expect(useScreeningRange.getState().range).toBeNull()
    expect(markOf('cut').style.left).toBe(left)
    fireEvent.contextMenu(m)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.querySelector('[role="menu"], [role="menuitem"]')).toBeNull()
    expect(m.hasAttribute('draggable')).toBe(false)
    expect(useProjectStore.getState().summary).toBe(before)
  })
})
