// @vitest-environment jsdom
// "Ask the agent to revert" (ADR 0166 § Three ways, path 3): a brief at the
// source's place whose `reverts` names the source.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/events', () => ({ listen: vi.fn(async () => () => {}) }))
import { askToRevert, resetBriefsForTests, revertBriefPlace } from './briefsStore'
import type { BriefPlace, BriefView } from '../../shared/brief'

const SOURCE = '00000000-0000-4000-8000-0000000000b1'
const COMPOSITION = '00000000-0000-4000-8000-0000000000c1'
const GROUP = '00000000-0000-4000-8000-0000000000c2'
const LAYER = '00000000-0000-4000-8000-0000000000a1'

function view(place: BriefPlace, at: Partial<Pick<BriefView, 'placed' | 'composition_id' | 't_us' | 'end_t_us'>>): BriefView {
  return {
    id: SOURCE, text: 'Warm the colour', place, status: 'done', revision: 0, reply: null, reply_to: null, reverts: null,
    created_at: 'x', updated_at: 'x', placed: true, composition_id: place.composition_id, t_us: null, end_t_us: null, ...at,
  }
}

beforeEach(() => { resetBriefsForTests(); mocks.invoke.mockReset(); mocks.invoke.mockResolvedValue({ id: 'b' }) })

describe('the place of a revert request', () => {
  it('is where a placed brief stands now, not its stored times, keeping its kind', () => {
    const frame = view({ kind: 'frame', composition_id: COMPOSITION, t_us: 1_000_000, follow: null }, { t_us: 3_000_000 })
    expect(revertBriefPlace(frame)).toEqual({ kind: 'frame', composition_id: COMPOSITION, t_us: 3_000_000 })
    const point = view({ kind: 'point', composition_id: COMPOSITION, t_us: 0, x: 0.25, y: 0.75, follow: null }, { composition_id: GROUP, t_us: 40_000 })
    expect(revertBriefPlace(point)).toEqual({ kind: 'point', composition_id: GROUP, t_us: 40_000, x: 0.25, y: 0.75 })
    const range = view({ kind: 'range', composition_id: COMPOSITION, t_us: 0, end_t_us: 1_000_000, follow: null }, { t_us: 2_000_000, end_t_us: 2_500_000 })
    expect(revertBriefPlace(range)).toEqual({ kind: 'range', composition_id: COMPOSITION, t_us: 2_000_000, end_t_us: 2_500_000 })
  })

  it('is the place as written when the brief has lost it', () => {
    const range = view({ kind: 'range', composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000, follow: null },
      { placed: false, composition_id: null, t_us: 1_000_000, end_t_us: 2_000_000 })
    expect(revertBriefPlace(range)).toEqual({ kind: 'range', composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000 })
    const clip = view({ kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER }, { placed: false, t_us: null })
    expect(revertBriefPlace(clip)).toEqual({ kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER })
  })
})

describe('asking the agent to revert', () => {
  it('creates a brief at the source with reverts naming it', async () => {
    const source = view({ kind: 'frame', composition_id: COMPOSITION, t_us: 0, follow: null }, { t_us: 80_000 })
    await askToRevert(source, 'Put it back as it was here.')
    expect(mocks.invoke).toHaveBeenCalledWith('brief_create', {
      text: 'Put it back as it was here.', reverts: SOURCE, follow_from: SOURCE,
      place: { kind: 'frame', composition_id: COMPOSITION, t_us: 80_000 },
    })
  })

  it("asks main for the source's follow anchor for a lost timed place too", async () => {
    const source = view({ kind: 'range', composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000, follow: null },
      { placed: false, t_us: 1_000_000, end_t_us: 2_000_000 })
    await askToRevert(source, 'Put it back')
    expect(mocks.invoke).toHaveBeenCalledWith('brief_create', expect.objectContaining({ follow_from: SOURCE, reverts: SOURCE }))
  })

  it('sends no follow_from for a clip place, which follows its layer', async () => {
    const source = view({ kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER }, { t_us: 0, end_t_us: 1_000_000 })
    await askToRevert(source, 'Put it back')
    expect(mocks.invoke).toHaveBeenCalledWith('brief_create', {
      text: 'Put it back', reverts: SOURCE, place: { kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER },
    })
  })
})
