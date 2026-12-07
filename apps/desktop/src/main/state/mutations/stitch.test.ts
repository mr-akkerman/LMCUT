import { describe, it, expect } from 'vitest'
import { seededGen } from '../ids'
import { blankProject, type Project, type Uuid } from '../model'
import { isCommandFailure } from '../errors'
import { applyAddLayer } from './add'
import { applyLinksCreate } from './links'
import { audioParams, videoClipParams } from './media'
import { applySplitLayer } from './split'
import { applyStitchLayers, applyUnstitchLayers, stitchIdOf } from './stitch'
import { root } from '../__tests__/fixtures/project'

const MID = '00000000-0000-0000-0000-0000000000aa'

/** A clip with paired audio, cut in two: what a split of an imported clip leaves. */
function cutPair() {
  const idGen = seededGen()
  const p: Project = blankProject(idGen, 'stitch')
  const track = root(p).tracks[1].id
  const video = applyAddLayer(p, idGen, track, videoClipParams(MID, 0, 4_000_000), 0, 4_000_000)
  const audio = applyAddLayer(p, idGen, track, audioParams(MID, 0, 4_000_000), 0, 4_000_000)
  applyLinksCreate(p, idGen, [video, audio], false)
  const halves = applySplitLayer(p, idGen, video, 2_000_000, false)
  const linkOf = (id: Uuid) => root(p).links.find((l) => l.members.includes(id))
  const audioRight = linkOf(halves.right)!.members.find((m) => m !== halves.right)!
  return { p, idGen, track, v1: halves.left, v2: halves.right, a1: audio, a2: audioRight, linkOf }
}
function refusal(fn: () => void): string {
  try { fn() } catch (e) { if (isCommandFailure(e) && e.err.error === 'InvalidArgument') return e.err.detail; throw e }
  throw new Error('expected a refusal')
}

describe('stitch', () => {
  it('stitching two cut pieces puts them and their paired audio in one link', () => {
    const t = cutPair()
    const link = applyStitchLayers(t.p, t.idGen, [t.v1, t.v2])
    expect(root(t.p).links).toEqual([{ id: link, members: [t.v1, t.v2, t.a1, t.a2].sort() }])
    for (const id of [t.v1, t.v2, t.a1, t.a2]) expect(stitchIdOf(root(t.p), id)).toBe(link)
  })
  it('a plain cut carries no stitch id', () => {
    const t = cutPair()
    for (const id of [t.v1, t.v2, t.a1, t.a2]) expect(stitchIdOf(root(t.p), id)).toBeNull()
  })
  it('stitching what is already stitched keeps the link', () => {
    const t = cutPair()
    const link = applyStitchLayers(t.p, t.idGen, [t.v1, t.v2])
    expect(applyStitchLayers(t.p, t.idGen, [t.v1, t.v2, t.a1, t.a2])).toBe(link)
  })
  it('clips that do not sit end to start are refused and no link changes', () => {
    const t = cutPair()
    const before = structuredClone(root(t.p).links)
    expect(refusal(() => applyStitchLayers(t.p, t.idGen, [t.v1, t.a1]))).toMatch(/nothing to stitch/)
    expect(root(t.p).links).toEqual(before)
  })
  it('unstitching returns each piece to its own audio pair', () => {
    const t = cutPair()
    applyStitchLayers(t.p, t.idGen, [t.v1, t.v2])
    applyUnstitchLayers(t.p, t.idGen, [t.v1])
    expect(t.linkOf(t.v1)!.members).toEqual([t.v1, t.a1].sort())
    expect(t.linkOf(t.v2)!.members).toEqual([t.v2, t.a2].sort())
    expect(stitchIdOf(root(t.p), t.v1)).toBeNull()
  })
  it('unstitching a clip that is in no stitch is refused', () => {
    const t = cutPair()
    expect(refusal(() => applyUnstitchLayers(t.p, t.idGen, [t.v1]))).toMatch(/nothing to unstitch/)
  })
  it('a new cut through a stitched fragment divides the stitch at that cut', () => {
    const t = cutPair()
    applyStitchLayers(t.p, t.idGen, [t.v1, t.v2])
    const { right } = applySplitLayer(t.p, t.idGen, t.v2, 3_000_000, false)
    expect(stitchIdOf(root(t.p), t.v1)).toBe(stitchIdOf(root(t.p), t.v2))
    expect(stitchIdOf(root(t.p), t.v2)).not.toBeNull()
    expect(stitchIdOf(root(t.p), right)).toBeNull()
  })
})
