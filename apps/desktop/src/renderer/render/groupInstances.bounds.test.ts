// The bounds on where a place inside a Group is drawn: the instance limit
// counts playing instances only, the walk goes as deep as the Compositor
// draws, and a range an instance packs into less than a frame keeps one.
import { describe, expect, it } from 'vitest'
import type { CompositionSummary, LayerSummary, TrackSummary } from '../ipc'
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { MAX_COMPOSITION_DEPTH } from './compositionWalk'
import { MARK_INSTANCE_LIMIT, groupInstances, placeOnInstance } from './groupInstances'
import { localToRootIn } from './timeProjection'

const S = 1_000_000
const track = (id: string, layers: LayerSummary[], over: Partial<TrackSummary> = {}): TrackSummary =>
  ({ id, kind: 'Video', label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers, ...over })
const at = (rate: number, layer: LayerSummary): LayerSummary =>
  ({ ...layer, params: { ...layer.params, time_map: { kind: 'Affine', rate: { num: rate, den: 1 } } } as LayerSummary['params'] })

describe('groupInstances bounds', () => {
  it('finds the playing instances however many disabled ones come first', () => {
    const playing = 30
    const layers = [
      ...Array.from({ length: MARK_INSTANCE_LIMIT }, (_, i) =>
        groupLayerFixture({ id: `off${i}`, compositionId: 'grp', tStartUs: i * S, tEndUs: (i + 1) * S, srcOutUs: S, enabled: false })),
      ...Array.from({ length: playing }, (_, i) =>
        groupLayerFixture({ id: `on${i}`, compositionId: 'grp', tStartUs: (100 + i) * S, tEndUs: (101 + i) * S, srcOutUs: S })),
    ]
    const s = summaryFixture({
      root: { duration_us: 200 * S, tracks: [track('v1', layers)] },
      groups: [compositionFixture({ id: 'grp', duration_us: S })],
    })
    const keys = groupInstances(s, ROOT_ID, 'grp').map(i => i.key)
    expect(keys).toHaveLength(playing)
    expect(keys.every(k => k.startsWith('on'))).toBe(true)
  })

  it('follows nested Groups as deep as the Compositor draws them, and no deeper', () => {
    // c1 on the root, each c(i) holding c(i + 1).
    const n = MAX_COMPOSITION_DEPTH + 1
    const groups: CompositionSummary[] = Array.from({ length: n }, (_, i) => compositionFixture({
      id: `c${i + 1}`, duration_us: 2 * S,
      tracks: i + 1 < n ? [track(`t${i + 1}`, [groupLayerFixture({ id: `l${i + 2}`, compositionId: `c${i + 2}` })])] : [],
    }))
    const s = summaryFixture({
      root: { duration_us: 2 * S, tracks: [track('v1', [groupLayerFixture({ id: 'l1', compositionId: 'c1' })])] },
      groups,
    })
    expect(groupInstances(s, ROOT_ID, `c${MAX_COMPOSITION_DEPTH}`)).toHaveLength(1)
    expect(groupInstances(s, ROOT_ID, `c${MAX_COMPOSITION_DEPTH + 1}`)).toEqual([])
  })

  it('keeps a frame of a range an instance played fast packs into less than one', () => {
    const s = summaryFixture({
      root: { fps_num: 25, fps_den: 1, duration_us: 10 * S, tracks: [track('v1', [at(4, groupLayerFixture({ id: 'fast', compositionId: 'grp', tStartUs: 0, tEndUs: 2 * S, srcOutUs: 8 * S }))])] },
      groups: [compositionFixture({ id: 'grp', fps_num: 25, fps_den: 1, duration_us: 8 * S })],
    })
    const [inst] = groupInstances(s, ROOT_ID, 'grp')
    // Two Group frames, whose ends both land on one root frame.
    const t = 120_000
    const end = 200_000
    expect(localToRootIn(inst!.frame, t)).toBe(localToRootIn(inst!.frame, end))
    const placed = placeOnInstance(inst!.frame, t, end)
    expect(placed).not.toBeNull()
    expect(placed!.t_us).toBe(localToRootIn(inst!.frame, t))
    expect(placed!.end_t_us).toBeGreaterThan(placed!.t_us)
    // Still cut to the window: a range past it is left out.
    expect(placeOnInstance(inst!.frame, 9 * S, 9 * S + 80_000)).toBeNull()
  })
})
