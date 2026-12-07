// @vitest-environment jsdom
// A change row's Open in Editing (ADR 0169 § What each mode shows): Screening
// offers it beside Jump; a press switches to Editing and locates the change
// there; a change with no place left greys it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import i18n from '../i18n'
import type { Change, ReviewView } from '../../shared/review'
import type { LayerSummary, TrackSummary } from '../ipc'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), steps: [] as string[] }))
vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/events', () => ({ listen: vi.fn(async () => () => {}) }))
vi.mock('../state/navigation', async (importActual) => ({
  ...await importActual<typeof import('../state/navigation')>(),
  jumpToTimeUs: (t: number) => { mocks.steps.push(`seek ${t}`) },
  revealLayerWithoutSeek: (id: string) => { mocks.steps.push(`reveal ${id}`); return true },
}))
vi.mock('../shell/shellStore', async (importActual) => {
  const actual = await importActual<typeof import('../shell/shellStore')>()
  return {
    ...actual,
    setShellMode: (m: 'screening' | 'editing') => {
      mocks.steps.push(`mode ${m}`)
      actual.useShell.setState(s => ({ doc: { ...s.doc, mode: m } }))
    },
  }
})
vi.mock('../settings/AgentSection', () => ({ AgentSection: () => null }))
import { AgentPanel } from './AgentPanel'
import { useAgentActivity } from './activityStore'
import { resetReviewForTests } from './reviewStore'
import { useProjectStore } from '../state/projectStore'
import { ROOT_ID, summaryFixture } from '../testing/summaryFixture'
import { useShell } from '../shell/shellStore'

const S = 1_000_000
const clip = (id: string, s: number, e: number): LayerSummary => ({
  id, label: id, t_start_us: s, t_end_us: e, kind: 'Color', color_hint: '#448', enabled: true, locked: false,
  params: { kind: 'Color', color: { mode: 'Static', value: { r: 0, g: 0, b: 0, a: 1 } }, width: 1920, height: 1080 }, effects: [],
})
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({ id, kind: 'Video', label: 'V1', enabled: true, locked: false, muted: false, solo: false, role: null, transient: true, layers })
const change = (id: Change['id'], ranges: Change['ranges']): Change => ({ id, class: 'modified', details: [], composition_id: ROOT_ID, ranges })
const listed: Change[] = [
  change('Layer:here', [{ composition_id: ROOT_ID, track_id: null, t_start_us: S, t_end_us: 2 * S }]),
  // Removed with its composition: nowhere left to open.
  { ...change('Layer:nowhere', []), class: 'removed', composition_id: 'gone' },
]
const view: ReviewView = {
  version: { session: 1, revision: 1, baseline_revision: 1 }, content_revision: 1, has_baseline: true,
  unreviewed: listed, user: [], user_count: 0, decorations: [],
}
/** The rows land once the view is read. */
const listedRows = () => waitFor(() => expect(document.querySelector('[data-change-id]')).not.toBeNull())
const row = (id: string) => document.querySelector<HTMLElement>(`[data-change-id="${id}"]`)!
const openIn = (id: string) => within(row(id)).queryByRole('button', { name: 'Open in Editing' })

beforeEach(async () => {
  await i18n.changeLanguage('en-US')
  resetReviewForTests()
  mocks.steps.length = 0
  useShell.setState(s => ({ doc: { ...s.doc, mode: 'screening' } }))
  mocks.invoke.mockReset().mockImplementation(async (channel: string) =>
    channel === 'review_view' ? view : { available: true, url: '', connections: [] })
  useProjectStore.getState().apply(summaryFixture({ root: { tracks: [track('t1', [clip('here', S, 2 * S)])] } }))
  useAgentActivity.setState({ snapshot: null, ready: true, tab: 'changes', expanded: {} })
})
afterEach(() => { cleanup(); resetReviewForTests() })

describe("a change row's Open in Editing", () => {
  it('switches to Editing, then reveals the clip and seeks to its footprint', async () => {
    render(<AgentPanel />)
    await listedRows()
    fireEvent.click(openIn('Layer:here')!)
    expect(mocks.steps).toEqual(['mode editing', 'reveal here', `seek ${S}`])
  })

  it('is greyed for a change with no place left, and moves nothing', async () => {
    render(<AgentPanel />)
    await listedRows()
    const button = openIn('Layer:nowhere')!
    expect(button.hasAttribute('disabled')).toBe(true)
    expect(button.getAttribute('title')).toBe(i18n.t('changes.open_in_editing_gone'))
    fireEvent.click(button)
    expect(mocks.steps).toEqual([])
  })

  it('names the reason it is greyed to assistive technology', async () => {
    render(<AgentPanel />)
    await listedRows()
    const button = openIn('Layer:nowhere')!
    const reason = document.getElementById(button.getAttribute('aria-describedby') ?? '')
    expect(reason?.textContent).toBe(i18n.t('changes.open_in_editing_gone'))
    expect(openIn('Layer:here')!.hasAttribute('aria-describedby')).toBe(false)
  })

})
