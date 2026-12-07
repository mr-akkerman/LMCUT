import { describe, expect, it } from 'vitest'
import type { LayerSummary, TrackSummary } from '../ipc'
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from '../testing/summaryFixture'
import { presenceMarkOn } from './presenceTimeline'

const S = 1_000_000
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({ id, kind: 'Video', label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers })

// Root holds Group `grp` twice: at 4 s from its 1 s (so inner t ↔ root t + 3 s)
// and at 8 s from its 0. `grp` holds Group `deep` at 1 s from its 0.
const summary = summaryFixture({
  root: {
    duration_us: 20 * S,
    tracks: [track('v1', [
      groupLayerFixture({ id: 'late', compositionId: 'grp', tStartUs: 8 * S, tEndUs: 10 * S, srcInUs: 0, srcOutUs: 2 * S }),
      groupLayerFixture({ id: 'early', compositionId: 'grp', tStartUs: 4 * S, tEndUs: 6 * S, srcInUs: 1 * S, srcOutUs: 3 * S }),
    ])],
  },
  groups: [
    compositionFixture({ id: 'grp', duration_us: 4 * S, tracks: [track('g1', [groupLayerFixture({ id: 'inner', compositionId: 'deep', tStartUs: 1 * S, tEndUs: 3 * S })])] }),
    compositionFixture({ id: 'deep', duration_us: 2 * S }),
    compositionFixture({ id: 'loose', duration_us: 2 * S }),
  ],
})

describe('presenceMarkOn', () => {
  it('draws a place on its own timeline at its own times', () => {
    expect(presenceMarkOn(summary, 'grp', { composition_id: 'grp', t_us: 1.5 * S, t_end_us: 2 * S })).toEqual({ t_us: 1.5 * S, t_end_us: 2 * S, others: 0 })
  })

  it('draws nothing without a time, or for a composition this timeline does not hold', () => {
    expect(presenceMarkOn(summary, ROOT_ID, { composition_id: ROOT_ID, layer_ids: ['late'] })).toBeNull()
    expect(presenceMarkOn(summary, 'grp', { composition_id: ROOT_ID, t_us: S })).toBeNull()
    expect(presenceMarkOn(summary, ROOT_ID, { composition_id: 'loose', t_us: 0 })).toBeNull()
  })

  it('projects a place inside a Group to its first visible instance, counting the others', () => {
    // Inner 1.5 s: at 4.5 s in `early` (from 1 s), at 9.5 s in `late` (from 0).
    expect(presenceMarkOn(summary, ROOT_ID, { composition_id: 'grp', t_us: 1.5 * S, t_end_us: 1.8 * S }))
      .toEqual({ t_us: 4.5 * S, t_end_us: 4.8 * S, others: 1 })
  })

  it('skips an instance that trims the time away', () => {
    // Inner 0.5 s lies before `early`'s source window; only `late` shows it.
    expect(presenceMarkOn(summary, ROOT_ID, { composition_id: 'grp', t_us: 0.5 * S })).toEqual({ t_us: 8.5 * S, others: 0 })
  })

  it('resolves a nested Group through its outermost instance on the shown timeline', () => {
    // deep 0.5 s → grp 1.5 s → root 4.5 s (early) and 9.5 s (late).
    expect(presenceMarkOn(summary, ROOT_ID, { composition_id: 'deep', t_us: 0.5 * S })).toEqual({ t_us: 4.5 * S, others: 1 })
    expect(presenceMarkOn(summary, 'grp', { composition_id: 'deep', t_us: 0.5 * S })).toEqual({ t_us: 1.5 * S, others: 0 })
  })
})

describe('presenceMarkOn walk', () => {
  it('enters only the Groups that hold the place', () => {
    // A fan of Groups, each placing the next twice, none holding `target`.
    const fan = Array.from({ length: 12 }, (_, i) => compositionFixture({
      id: `fan${i}`, duration_us: 2 * S,
      tracks: i === 11 ? [] : [track(`f${i}`, [
        groupLayerFixture({ id: `f${i}a`, compositionId: `fan${i + 1}`, tStartUs: 0, tEndUs: S }),
        groupLayerFixture({ id: `f${i}b`, compositionId: `fan${i + 1}`, tStartUs: S, tEndUs: 2 * S }),
      ])],
    }))
    const base = summaryFixture({
      root: {
        duration_us: 10 * S,
        tracks: [track('v1', [
          groupLayerFixture({ id: 'to-fan', compositionId: 'fan0', tStartUs: 0, tEndUs: 2 * S }),
          groupLayerFixture({ id: 'to-target', compositionId: 'target', tStartUs: 5 * S, tEndUs: 7 * S }),
        ])],
      },
      groups: [...fan, compositionFixture({ id: 'target', duration_us: 2 * S })],
    })
    const reads = new Map<string, number>()
    const compositions = new Proxy(base.compositions, {
      get(t, k, r) {
        if (typeof k === 'string') reads.set(k, (reads.get(k) ?? 0) + 1)
        return Reflect.get(t, k, r)
      },
    })
    expect(presenceMarkOn({ ...base, compositions }, ROOT_ID, { composition_id: 'target', t_us: 0.5 * S }))
      .toEqual({ t_us: 5.5 * S, others: 0 })
    // Read once to index the Groups, never walked into.
    for (let i = 1; i < 12; i++) expect(reads.get(`fan${i}`) ?? 0).toBeLessThanOrEqual(1)
  })
})
