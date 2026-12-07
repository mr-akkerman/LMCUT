import { describe, expect, it } from 'vitest'
import type { LayerParamsView, LayerSummary, TrackSummary } from '../ipc'
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { presenceOutlinedAt, presenceOutlinesOn } from './presencePreview'

const S = 1_000_000
const image = (id: string, s: number, e: number): LayerSummary => ({
  id, label: id, t_start_us: s, t_end_us: e, kind: 'ImageOverlay', color_hint: '', enabled: true, locked: false, effects: [],
  params: { kind: 'ImageOverlay' } as unknown as LayerParamsView,
})
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({
  id, kind: 'Video', label: id, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers,
})

describe('presenceOutlinesOn through Groups', () => {
  it('frames no outer instance whose nested instance of the place is disabled', () => {
    // Root plays `outer` on [0, 4 s); `outer` holds a DISABLED instance of
    // `deep`, which holds the place layer: nothing of it reaches the frame.
    const summary = summaryFixture({
      root: { duration_us: 10 * S, tracks: [track('t1', [groupLayerFixture({ id: 'outer-inst', compositionId: 'outer', tStartUs: 0, tEndUs: 4 * S, srcInUs: 0, srcOutUs: 4 * S })])] },
      groups: [
        compositionFixture({ id: 'outer', duration_us: 4 * S, tracks: [track('o1', [groupLayerFixture({ id: 'deep-inst', compositionId: 'deep', tStartUs: 0, tEndUs: 4 * S, srcInUs: 0, srcOutUs: 4 * S, enabled: false })])] }),
        compositionFixture({ id: 'deep', duration_us: 4 * S, tracks: [track('d1', [image('deepest', 0, 4 * S)])] }),
      ],
    })
    expect(presenceOutlinedAt(summary, ROOT_ID, { composition_id: 'deep', layer_ids: ['deepest'] }, 1 * S)).toEqual([])
  })

  it('puts the instance that shows the agent playhead first, whatever its track', () => {
    // Two instances of `grp`; the one on the LATER track plays the agent's
    // time earlier on the root, so it carries the label.
    const summary = summaryFixture({
      root: {
        duration_us: 20 * S,
        tracks: [
          track('t1', [groupLayerFixture({ id: 'late', compositionId: 'grp', tStartUs: 10 * S, tEndUs: 14 * S, srcInUs: 0, srcOutUs: 4 * S })]),
          track('t2', [groupLayerFixture({ id: 'early', compositionId: 'grp', tStartUs: 2 * S, tEndUs: 6 * S, srcInUs: 0, srcOutUs: 4 * S })]),
        ],
      },
      groups: [compositionFixture({ id: 'grp', duration_us: 4 * S, tracks: [track('g1', [image('inner', 0, 4 * S)])] })],
    })
    const ids = presenceOutlinesOn(summary, ROOT_ID, { composition_id: 'grp', t_us: 1 * S, layer_ids: ['inner'] }).map(o => o.layer.id)
    expect(ids[0]).toBe('early')
    expect(new Set(ids)).toEqual(new Set(['early', 'late']))
  })
})
