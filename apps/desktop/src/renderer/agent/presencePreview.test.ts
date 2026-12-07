import { describe, expect, it } from 'vitest'
import type { LayerParamsView, LayerSummary, TrackSummary } from '../ipc'
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { presenceOutlinedAt } from './presencePreview'

const S = 1_000_000
const image = (id: string, s: number, e: number, enabled = true): LayerSummary => ({
  id, label: id, t_start_us: s, t_end_us: e, kind: 'ImageOverlay', color_hint: '', enabled, locked: false, effects: [],
  params: { kind: 'ImageOverlay' } as unknown as LayerParamsView,
})
const track = (id: string, layers: LayerSummary[], enabled = true): TrackSummary => ({
  id, kind: 'Video', label: id, enabled, locked: false, muted: false, solo: false, role: null, transient: false, layers,
})

// Root: two images, a disabled one, and a Group instance on [4 s, 6 s) playing
// `grp` from its 1 s. `grp` holds `inner` on [1 s, 1.5 s) of its own clock and
// a nested Group `deep` on [0, 2 s) holding `deepest`.
const summary = summaryFixture({
  root: {
    duration_us: 10 * S,
    tracks: [
      track('t1', [image('a', 0, 2 * S), image('b', 2 * S, 3 * S), image('off', 0, 2 * S, false)]),
      track('t2', [groupLayerFixture({ id: 'g-inst', compositionId: 'grp', tStartUs: 4 * S, tEndUs: 6 * S, srcInUs: 1 * S, srcOutUs: 3 * S })]),
    ],
  },
  groups: [
    compositionFixture({ id: 'grp', duration_us: 3 * S, tracks: [
      track('g1', [image('inner', 1 * S, 1.5 * S)]),
      track('g2', [groupLayerFixture({ id: 'deep-inst', compositionId: 'deep', tStartUs: 0, tEndUs: 3 * S, srcInUs: 0, srcOutUs: 3 * S })]),
    ] }),
    compositionFixture({ id: 'deep', duration_us: 3 * S, tracks: [track('d1', [image('deepest', 0, 3 * S)])] }),
  ],
})

const on = (composition_id: string, layer_ids: string[]) => ({ composition_id, layer_ids })

describe('presenceOutlinedAt', () => {
  it('outlines the place layers the shown frame plays at that time', () => {
    expect(presenceOutlinedAt(summary, ROOT_ID, on(ROOT_ID, ['a', 'b']), 1 * S)).toEqual(['a'])
    expect(presenceOutlinedAt(summary, ROOT_ID, on(ROOT_ID, ['a', 'b']), 2.5 * S)).toEqual(['b'])
  })

  it('outlines nothing for a layer not under the playhead, or disabled', () => {
    expect(presenceOutlinedAt(summary, ROOT_ID, on(ROOT_ID, ['b']), 1 * S)).toEqual([])
    expect(presenceOutlinedAt(summary, ROOT_ID, on(ROOT_ID, ['off']), 1 * S)).toEqual([])
  })

  it('outlines nothing when the preview shows a composition the place is not in', () => {
    expect(presenceOutlinedAt(summary, 'deep', on(ROOT_ID, ['a']), 1 * S)).toEqual([])
    expect(presenceOutlinedAt(summary, 'grp', on(ROOT_ID, ['a']), 1 * S)).toEqual([])
  })

  it('frames the Group instance while it plays the place layer inside it', () => {
    // Root 4 s reads grp 1 s: `inner` is on; root 4.6 s reads grp 1.6 s: it is off.
    expect(presenceOutlinedAt(summary, ROOT_ID, on('grp', ['inner']), 4 * S)).toEqual(['g-inst'])
    expect(presenceOutlinedAt(summary, ROOT_ID, on('grp', ['inner']), 4.6 * S)).toEqual([])
    expect(presenceOutlinedAt(summary, ROOT_ID, on('grp', ['inner']), 3 * S)).toEqual([])
    // On the Group's own preview, the layer itself.
    expect(presenceOutlinedAt(summary, 'grp', on('grp', ['inner']), 1.2 * S)).toEqual(['inner'])
  })

  it('resolves a nested Group to its outermost instance on the shown frame', () => {
    expect(presenceOutlinedAt(summary, ROOT_ID, on('deep', ['deepest']), 5 * S)).toEqual(['g-inst'])
    expect(presenceOutlinedAt(summary, 'grp', on('deep', ['deepest']), 0.5 * S)).toEqual(['deep-inst'])
  })

  it('outlines nothing without a place or layers', () => {
    expect(presenceOutlinedAt(summary, ROOT_ID, null, 1 * S)).toEqual([])
    expect(presenceOutlinedAt(summary, ROOT_ID, { composition_id: ROOT_ID, t_us: 0 }, 1 * S)).toEqual([])
    expect(presenceOutlinedAt(null, ROOT_ID, on(ROOT_ID, ['a']), 1 * S)).toEqual([])
  })
})
