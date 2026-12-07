import { describe, it, expect } from 'vitest'
import { stitchIdByLayer, stitchSeams, stitchableRuns, type StitchLayer } from './stitch'

const FPS = { num: 30, den: 1 }
const clip = (id: string, t0: number, t1: number, kind = 'VideoClip'): StitchLayer => ({ id, t_start_us: t0, t_end_us: t1, kind })

describe('stitch seams', () => {
  it('two members of one link that sit end to start on one track are a seam', () => {
    const tracks = [{ layers: [clip('a', 0, 1_000_000), clip('b', 1_000_000, 2_000_000)] }]
    const seams = stitchSeams(tracks, [{ id: 'L', members: ['a', 'b'] }], FPS)
    expect(seams).toEqual([{ link: 'L', left: 'a', right: 'b', t_us: 1_000_000 }])
    expect(stitchIdByLayer(seams)).toEqual(new Map([['a', 'L'], ['b', 'L']]))
  })
  it('a plain cut is not a seam: the neighbours are in no common link', () => {
    const tracks = [{ layers: [clip('a', 0, 1_000_000), clip('b', 1_000_000, 2_000_000)] }]
    expect(stitchSeams(tracks, [], FPS)).toEqual([])
    expect(stitchSeams(tracks, [{ id: 'L', members: ['a', 'x'] }, { id: 'M', members: ['b', 'y'] }], FPS)).toEqual([])
  })
  it('linked clips with a gap between them, or on two tracks, are not a seam', () => {
    const link = [{ id: 'L', members: ['a', 'b'] }]
    expect(stitchSeams([{ layers: [clip('a', 0, 1_000_000), clip('b', 1_500_000, 2_000_000)] }], link, FPS)).toEqual([])
    expect(stitchSeams([{ layers: [clip('a', 0, 1_000_000)] }, { layers: [clip('b', 1_000_000, 2_000_000)] }], link, FPS)).toEqual([])
  })
  it('a video and its paired audio share a track without being a seam', () => {
    const tracks = [{ layers: [clip('v', 0, 1_000_000), clip('s', 0, 1_000_000, 'Audio')] }]
    expect(stitchSeams(tracks, [{ id: 'L', members: ['v', 's'] }], FPS)).toEqual([])
  })
})

describe('stitchable runs', () => {
  const tracks = [{ layers: [clip('a', 0, 1_000_000), clip('b', 1_000_000, 2_000_000), clip('c', 2_000_000, 3_000_000), clip('d', 4_000_000, 5_000_000)] }]
  const ids = (selected: string[]) => stitchableRuns(tracks, new Set(selected), FPS).map((run) => run.map((l) => l.id))
  it('selected neighbours that abut form one run, in timeline order', () => {
    expect(ids(['c', 'a', 'b'])).toEqual([['a', 'b', 'c']])
  })
  it('an unselected clip or a gap between two selected clips breaks the run', () => {
    expect(ids(['a', 'c'])).toEqual([])
    expect(ids(['c', 'd'])).toEqual([])
  })
})
