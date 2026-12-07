import { describe, expect, it } from 'vitest'
import { BRIEF_CLIENT_LIMIT, BRIEF_TEXT_LIMIT } from '../../shared/brief'
import { briefProblem, parseBriefs } from './parse'
import { briefId, clipBrief, rangeBrief, repliedBrief } from './__tests__/fixtures'

describe('brief shape check', () => {
  it('accepts every place kind and a reply', () => {
    const point = rangeBrief(4, { place: { kind: 'point', composition_id: rangeBrief().place.composition_id, t_us: 0, x: 0.25, y: 1, follow: null } })
    for (const brief of [rangeBrief(), clipBrief(), repliedBrief(), point]) expect(briefProblem(brief)).toBeNull()
  })

  it('refuses a brief that breaks a rule of the type or its limits', () => {
    const base = rangeBrief()
    const bad: unknown[] = [
      null, [],
      { ...base, id: 'not-a-uuid' },
      { ...base, text: '   ' },
      { ...base, text: 'x'.repeat(BRIEF_TEXT_LIMIT + 1) },
      { ...base, status: 'resolved' },
      { ...base, revision: -1 },
      { ...base, place: { ...base.place, kind: 'scene' } },
      { ...base, place: { ...base.place, end_t_us: 1_000_000 } },
      { ...base, place: { ...base.place, t_us: 1.5 } },
      { ...base, place: { kind: 'point', composition_id: base.place.composition_id, t_us: 0, x: 1.2, y: 0, follow: null } },
      { ...base, place: { ...base.place, follow: { layer: briefId(9), source: { kind: 'file', id: briefId(9) }, src_us: 0 } } },
      { ...base, place: { ...base.place, follow: { layer: briefId(9), source: { kind: 'media', id: briefId(9) }, src_us: 0, src_fraction: { num: 1, den: 0 } } } },
      { ...repliedBrief(), reply: { ...repliedBrief().reply!, by: { ...repliedBrief().reply!.by, client: 'x'.repeat(BRIEF_CLIENT_LIMIT + 1) } } },
      { ...repliedBrief(), reply: { ...repliedBrief().reply!, stale: 'no' } },
      { ...base, reverts: 'someone' },
    ]
    for (const v of bad) expect(briefProblem(v), JSON.stringify(v)?.slice(0, 120)).not.toBeNull()
  })
})

describe('reading the briefs key of a project file', () => {
  it('reads an absent key as no briefs, with nothing dropped', () => {
    expect(parseBriefs(undefined)).toEqual({ briefs: [], dropped: [] })
  })

  it('keeps the good briefs in file order and names each one left out', () => {
    const raw = [rangeBrief(1), { id: 'junk' }, clipBrief(2), rangeBrief(1, { text: 'second with the same id' })]
    const { briefs, dropped } = parseBriefs(raw)
    expect(briefs.map(b => b.id)).toEqual([briefId(1), briefId(2)])
    expect(briefs[0]!.text).toBe(rangeBrief(1).text)
    expect(dropped).toHaveLength(2)
    expect(dropped[0]).toMatch(/^briefs\[1\]/)
    expect(dropped[1]).toMatch(/^briefs\[3\].*duplicate/)
  })

  it('leaves out every brief past the capacity, in one reason', () => {
    const { briefs, dropped } = parseBriefs([rangeBrief(1), rangeBrief(2), rangeBrief(3), rangeBrief(4)], 2)
    expect(briefs.map(b => b.id)).toEqual([briefId(1), briefId(2)])
    expect(dropped).toEqual([expect.stringMatching(/^briefs\[2\.\.3\].*capacity/)])
  })

  it('names a bounded number of reasons however many entries are bad', () => {
    const { dropped } = parseBriefs(Array.from({ length: 500 }, () => ({})))
    expect(dropped.length).toBeLessThan(500)
    expect(dropped.at(-1)).toMatch(/^and \d+ more$/)
  })

  it('drops fields the type does not declare', () => {
    const raw = [{ ...rangeBrief(), extra: 'x', place: { ...rangeBrief().place, extra: 1 } }]
    const [brief] = parseBriefs(raw).briefs
    expect(brief).toEqual(rangeBrief())
  })

  it('reads a non-list key as no briefs and says so', () => {
    expect(parseBriefs({ a: rangeBrief() })).toEqual({ briefs: [], dropped: ['briefs is not a list'] })
  })
})
