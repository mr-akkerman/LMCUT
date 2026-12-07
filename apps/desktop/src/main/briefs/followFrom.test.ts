// A brief created with `follow_from` takes that brief's follow anchor instead
// of one read under its start (ADR 0165 § Place): the revert request follows
// the content its source follows, even when other work now lies on top.
import { describe, expect, it, vi } from 'vitest'
import { blankProject, rootComposition, type Project } from '../state/model'
import { seededGen } from '../state/ids'
import { applyAddLayer } from '../state/mutations/add'
import { applyGroupsCreate } from '../state/mutations/groups'
import { mediaItemTemplate, videoClipParams } from '../state/mutations/media'
import type { BriefFollow, BriefPlace, BriefRefusal } from '../../shared/brief'
import { BriefOperations } from './operations'
import { BriefStore } from './store'
import { followOf, resolveBrief } from './resolve'
import { runBriefIpc } from './ipc'
import { briefId } from './__tests__/fixtures'

const MEDIA = '00000000-0000-0000-0000-0000000000cc'
const S = 1_000_000

/** An 8 s clip on the bottom track, and briefs whose anchors are read from
 *  the project as it is when each is written. */
function setup() {
  const ids = seededGen()
  const p: Project = blankProject(ids, 'briefs')
  p.media_pool[MEDIA] = mediaItemTemplate(MEDIA, 'Video', 10 * S)
  const root = rootComposition(p)
  const clip = applyAddLayer(p, ids, root.tracks[0]!.id, videoClipParams(MEDIA, 0, 8 * S), 0, 8 * S)
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const anchors = vi.fn((place: Parameters<typeof followOf>[1]) => followOf(p, place))
  const ops = new BriefOperations({ store, followOf: anchors, newId: () => briefId(++n), compositionNow: b => resolveBrief(p, b).composition_id })
  /** Another clip on a new top track over [0, 4 s): work done since. */
  const coverWithNewClip = () => {
    const top = ids()
    root.tracks.push({ ...root.tracks[0]!, id: top, label: null, role: null, removable: true, layers: [] })
    return applyAddLayer(p, ids, top, videoClipParams(MEDIA, 5 * S, 9 * S), 0, 4 * S)
  }
  return { p, ids, root, clip, store, ops, anchors, coverWithNewClip }
}

const follow = (place: BriefPlace): BriefFollow | null | undefined => ('follow' in place ? place.follow : undefined)

describe('a brief created with follow_from', () => {
  it("takes the source's anchor, not the clip now on top of its place", () => {
    const s = setup()
    const source = s.ops.create({ text: 'Warm it', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    expect(follow(source.place)).toMatchObject({ layer: s.clip })
    const top = s.coverWithNewClip()
    s.anchors.mockClear()

    const request = s.ops.create({ text: 'Put it back', place: { kind: 'frame', composition_id: s.root.id, t_us: S }, reverts: source.id, follow_from: source.id })
    expect(s.anchors).not.toHaveBeenCalled()
    expect(follow(request.place)).toEqual(follow(source.place))
    // Without it the place would follow the new clip.
    const fresh = s.ops.create({ text: 'Elsewhere', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    expect(follow(fresh.place)).toMatchObject({ layer: top })
  })

  it('is lost when its source is, rather than pinned afresh at the stored times', () => {
    const s = setup()
    const source = s.ops.create({ text: 'Warm it', place: { kind: 'range', composition_id: s.root.id, t_us: S, end_t_us: 2 * S } })
    s.root.tracks[0]!.layers = []
    s.coverWithNewClip()
    expect(resolveBrief(s.p, s.store.get(source.id)!).placed).toBe(false)
    const request = s.ops.create({ text: 'Put it back', place: { kind: 'range', composition_id: s.root.id, t_us: S, end_t_us: 2 * S }, follow_from: source.id })
    expect(resolveBrief(s.p, s.store.get(request.id)!)).toMatchObject({ placed: false, t_us: S, end_t_us: 2 * S })
  })

  it('keeps a source without an anchor at its own times, not anchored on what lies there now', () => {
    const s = setup()
    s.root.tracks[0]!.layers = []
    const source = s.ops.create({ text: 'Add a title', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    expect(follow(source.place)).toBeNull()
    s.coverWithNewClip()
    const request = s.ops.create({ text: 'Put it back', place: { kind: 'frame', composition_id: s.root.id, t_us: S }, follow_from: source.id })
    expect(follow(request.place)).toBeNull()
  })

  it('stores a copy: the two briefs share no anchor object', () => {
    const s = setup()
    const source = s.ops.create({ text: 'Warm it', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    const request = s.ops.create({ text: 'Put it back', place: { kind: 'frame', composition_id: s.root.id, t_us: S }, follow_from: source.id })
    expect(follow(request.place)).not.toBe(follow(source.place))
  })

  it('refuses a clip place, a clip source and a missing source, writing nothing', () => {
    const s = setup()
    const timed = s.ops.create({ text: 'Warm it', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    const clip = s.ops.create({ text: 'Fix it', place: { kind: 'clip', composition_id: s.root.id, layer_id: s.clip } })
    const before = s.store.list().length
    const frame = { kind: 'frame', composition_id: s.root.id, t_us: S } as const
    expect(() => s.ops.create({ text: 'x', place: { kind: 'clip', composition_id: s.root.id, layer_id: s.clip }, follow_from: timed.id }))
      .toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    expect(() => s.ops.create({ text: 'x', place: frame, follow_from: clip.id })).toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    expect(() => s.ops.create({ text: 'x', place: frame, follow_from: briefId(99) })).toThrow(expect.objectContaining({ error: 'BriefNotFound' }))
    expect(s.store.list()).toHaveLength(before)
  })
})

describe('the place that takes a follow_from anchor', () => {
  it('must be of the source\'s kind: another kind is refused, writing nothing', () => {
    const s = setup()
    const frame = s.ops.create({ text: 'Warm it', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    const range = s.ops.create({ text: 'Trim it', place: { kind: 'range', composition_id: s.root.id, t_us: S, end_t_us: 2 * S } })
    expect(follow(frame.place)).not.toBeNull()
    const before = s.store.list().length
    expect(() => s.ops.create({ text: 'x', place: { kind: 'range', composition_id: s.root.id, t_us: S, end_t_us: 2 * S }, follow_from: frame.id }))
      .toThrow(expect.objectContaining({ error: 'InvalidArgument', message: expect.stringMatching(/follow_from/) }))
    expect(() => s.ops.create({ text: 'x', place: { kind: 'point', composition_id: s.root.id, t_us: S, x: 0.5, y: 0.5 }, follow_from: frame.id }))
      .toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    expect(() => s.ops.create({ text: 'x', place: { kind: 'frame', composition_id: s.root.id, t_us: S }, follow_from: range.id }))
      .toThrow(expect.objectContaining({ error: 'InvalidArgument' }))
    expect(s.store.list()).toHaveLength(before)
    // The same kind still takes it.
    const request = s.ops.create({ text: 'Put it back', place: { kind: 'range', composition_id: s.root.id, t_us: S, end_t_us: 2 * S }, follow_from: range.id })
    expect(follow(request.place)).toEqual(follow(range.place))
  })

  it("must be in the source's composition, as written or as it stands now", () => {
    const s = setup()
    const source = s.ops.create({ text: 'Warm it', place: { kind: 'frame', composition_id: s.root.id, t_us: S } })
    // Pre-composing the followed clip carries the source into the new Group's composition.
    const group = applyGroupsCreate(s.p, s.ids, [s.clip], null)
    const inGroup = resolveBrief(s.p, s.store.get(source.id)!)
    expect(inGroup.composition_id).toBe(group.compositionId)
    expect(inGroup.composition_id).not.toBe(s.root.id)
    const before = s.store.list().length
    const elsewhere = briefId(77)
    expect(() => s.ops.create({ text: 'x', place: { kind: 'frame', composition_id: elsewhere, t_us: S }, follow_from: source.id }))
      .toThrow(expect.objectContaining({ error: 'InvalidArgument', message: expect.stringMatching(/follow_from/) }))
    expect(s.store.list()).toHaveLength(before)
    const asWritten = s.ops.create({ text: 'Put it back', place: { kind: 'frame', composition_id: s.root.id, t_us: S }, follow_from: source.id })
    expect(follow(asWritten.place)).toEqual(follow(source.place))
    const asNow = s.ops.create({ text: 'Put it back', place: { kind: 'frame', composition_id: group.compositionId, t_us: inGroup.t_us! }, follow_from: source.id })
    expect(follow(asNow.place)).toEqual(follow(source.place))
  })

  it('refuses another composition through the renderer channel too', () => {
    const s = setup()
    const call = (args: Record<string, unknown>) => runBriefIpc({ store: s.store, operations: s.ops, project: () => s.p }, 'brief_create', args)
    const source = call({ text: 'Warm it', place: { kind: 'frame', composition_id: s.root.id, t_us: S } }) as { id: string }
    let refusal: BriefRefusal | null = null
    try { call({ text: 'x', place: { kind: 'frame', composition_id: briefId(77), t_us: S }, follow_from: source.id }) } catch (e) { refusal = JSON.parse((e as Error).message) as BriefRefusal }
    expect(refusal?.error).toBe('InvalidArgument')
    expect(s.store.list()).toHaveLength(1)
  })
})

describe('the create channel', () => {
  it('passes follow_from through and refuses one that is not a brief id', () => {
    const s = setup()
    const call = (args: Record<string, unknown>) => runBriefIpc({ store: s.store, operations: s.ops, project: () => s.p }, 'brief_create', args)
    const place = { kind: 'frame', composition_id: s.root.id, t_us: S }
    const source = call({ text: 'Warm it', place }) as { id: string; place: { follow: BriefFollow | null } }
    s.coverWithNewClip()
    const request = call({ text: 'Put it back', place, reverts: source.id, follow_from: source.id }) as { place: { follow: BriefFollow | null } }
    expect(request.place.follow).toEqual(source.place.follow)
    let refusal: BriefRefusal | null = null
    try { call({ text: 'x', place, follow_from: 'not-an-id' }) } catch (e) { refusal = JSON.parse((e as Error).message) as BriefRefusal }
    expect(refusal?.error).toBe('InvalidArgument')
  })
})
