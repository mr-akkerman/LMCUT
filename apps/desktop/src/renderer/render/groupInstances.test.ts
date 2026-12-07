// A place inside a Group lands on the outer clock once per playing instance:
// shifted by the instance's start and in-point, cut to its window, left out
// where the window trims it away, followed down nested Groups, skipped for a
// disabled instance, and bounded however often the Group is placed.
import { describe, expect, it } from 'vitest'
import type { LayerSummary, TrackSummary } from '../ipc'
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { MARK_INSTANCE_LIMIT, groupInstances, placeOnInstance } from './groupInstances'

const S = 1_000_000
const track = (id: string, layers: LayerSummary[], over: Partial<TrackSummary> = {}): TrackSummary =>
  ({ id, kind: 'Video', label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers, ...over })

// Root holds `grp` twice: at 2 s from its 0, and at 6 s from its 1 s (inner t
// ↔ root t + 5 s, inner [1 s, 3 s) shown). `grp` holds `deep` at 1 s.
const summary = summaryFixture({
  root: {
    duration_us: 20 * S,
    tracks: [track('v1', [
      groupLayerFixture({ id: 'first', compositionId: 'grp', tStartUs: 2 * S, tEndUs: 5 * S, srcInUs: 0, srcOutUs: 3 * S }),
      groupLayerFixture({ id: 'second', compositionId: 'grp', tStartUs: 6 * S, tEndUs: 8 * S, srcInUs: 1 * S, srcOutUs: 3 * S }),
    ])],
  },
  groups: [
    compositionFixture({ id: 'grp', duration_us: 4 * S, tracks: [track('g1', [groupLayerFixture({ id: 'inner', compositionId: 'deep', tStartUs: 1 * S, tEndUs: 3 * S })])] }),
    compositionFixture({ id: 'deep', duration_us: 2 * S }),
    compositionFixture({ id: 'loose', duration_us: 2 * S }),
  ],
})

const instantAt = (compositionId: string, tUs: number) =>
  groupInstances(summary, ROOT_ID, compositionId).map(i => [i.key, placeOnInstance(i.frame, tUs, null)?.t_us ?? null])

describe('groupInstances and placeOnInstance', () => {
  it('maps an instant through each instance: start offset and in-point', () => {
    expect(instantAt('grp', 1.5 * S)).toEqual([['first', 3.5 * S], ['second', 6.5 * S]])
  })

  it('leaves an instant out of the instance whose window trims it away', () => {
    expect(instantAt('grp', 0.5 * S)).toEqual([['first', 2.5 * S], ['second', null]])
  })

  it('cuts a range to each instance window', () => {
    const ranges = groupInstances(summary, ROOT_ID, 'grp').map(i => placeOnInstance(i.frame, 0, 2 * S))
    expect(ranges).toEqual([{ t_us: 2 * S, end_t_us: 4 * S }, { t_us: 6 * S, end_t_us: 7 * S }])
  })

  it('follows nested Groups down the chain', () => {
    expect(instantAt('deep', 0.5 * S)).toEqual([['first/inner', 3.5 * S], ['second/inner', 6.5 * S]])
  })

  it('has no instance for the shown composition itself or one it never plays', () => {
    expect(groupInstances(summary, ROOT_ID, ROOT_ID)).toEqual([])
    expect(groupInstances(summary, ROOT_ID, 'loose')).toEqual([])
    expect(groupInstances(summary, ROOT_ID, 'gone')).toEqual([])
  })

  it('skips an instance that is disabled, or on a disabled track', () => {
    const off = summaryFixture({
      root: {
        duration_us: 20 * S,
        tracks: [
          track('v1', [groupLayerFixture({ id: 'off', compositionId: 'grp', tStartUs: 0, tEndUs: 2 * S, enabled: false })]),
          track('v2', [groupLayerFixture({ id: 'muted-track', compositionId: 'grp', tStartUs: 4 * S, tEndUs: 6 * S })], { enabled: false }),
          track('v3', [groupLayerFixture({ id: 'on', compositionId: 'grp', tStartUs: 8 * S, tEndUs: 10 * S })]),
        ],
      },
      groups: [compositionFixture({ id: 'grp', duration_us: 2 * S })],
    })
    expect(groupInstances(off, ROOT_ID, 'grp').map(i => i.key)).toEqual(['on'])
  })

  it('draws a Group placed many times at a bounded number of instances', () => {
    const many = summaryFixture({
      root: {
        duration_us: 1000 * S,
        tracks: [track('v1', Array.from({ length: MARK_INSTANCE_LIMIT + 30 }, (_, i) =>
          groupLayerFixture({ id: `g${i}`, compositionId: 'grp', tStartUs: i * 2 * S, tEndUs: (i * 2 + 1) * S, srcOutUs: S })))],
      },
      groups: [compositionFixture({ id: 'grp', duration_us: S })],
    })
    expect(groupInstances(many, ROOT_ID, 'grp')).toHaveLength(MARK_INSTANCE_LIMIT)
  })
})
