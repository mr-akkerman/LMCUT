import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import { createActor } from '../state/actor'
import { blankProject, rootComposition, type Project } from '../state/model'
import { seededGen } from '../state/ids'
import { applyAddLayer, colorParams } from '../state/mutations/add'
import { audioParams, mediaItemTemplate, videoClipParams } from '../state/mutations/media'
import { snapFrameRound } from '../state/snap'
import { withGroup } from '../state/__tests__/fixtures/project'
import type { Brief, BriefPlace } from '../../shared/brief'
import { followOf, resolveBrief } from './resolve'
import { briefId } from './__tests__/fixtures'

const MEDIA = '00000000-0000-0000-0000-0000000000cc'
const S = 1_000_000

/** One 8 s clip of a 10 s media at [0, 8 s) on the bottom track, under an actor. */
function setup() {
  const ids = seededGen()
  const p = blankProject(ids, 'briefs')
  p.media_pool[MEDIA] = mediaItemTemplate(MEDIA, 'Video', 10 * S)
  const track = rootComposition(p).tracks[0]!.id
  const clip = applyAddLayer(p, ids, track, videoClipParams(MEDIA, 0, 8 * S), 0, 8 * S)
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  const mcp = (name: string, args: Record<string, unknown>) => {
    const r = actor.mcpCall(name, JSON.stringify(args))
    if (!r.ok) throw new Error(r.error.message)
  }
  return { actor, ids, clip, track, mcp, root: () => actor.snapshot().root_id }
}

function brief(p: Project, place: Omit<Extract<BriefPlace, { kind: 'range' }>, 'follow'> | Omit<Extract<BriefPlace, { kind: 'frame' }>, 'follow'>): Brief {
  return {
    id: briefId(1), text: 'x', status: 'open', revision: 0, reply: null, reply_to: null, reverts: null,
    created_at: 'a', updated_at: 'a', place: { ...place, follow: followOf(p, place) } as BriefPlace,
  }
}

describe('the follow anchor taken when a place is set', () => {
  it('takes the topmost visual layer under the start, not a lower one', () => {
    const s = setup()
    const p: Project = JSON.parse(JSON.stringify(s.actor.snapshot()))
    const c = rootComposition(p)
    const top = s.ids()
    c.tracks.push({ ...c.tracks[0]!, id: top, label: null, role: null, removable: true, layers: [] })
    const topClip = applyAddLayer(p, s.ids, top, videoClipParams(MEDIA, 2 * S, 6 * S), 0, 4 * S)
    expect(followOf(p, { kind: 'frame', composition_id: s.root(), t_us: S })).toMatchObject({ layer: topClip, src_us: 3 * S })
  })

  it('has none where nothing with a source window plays, and none for a missing composition', () => {
    const s = setup()
    expect(followOf(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 9 * S })).toBeNull()
    expect(followOf(s.actor.snapshot(), { kind: 'frame', composition_id: briefId(99), t_us: 0 })).toBeNull()
  })

  it('ignores a layer with no source window, such as a colour', () => {
    const s = setup()
    const p: Project = JSON.parse(JSON.stringify(s.actor.snapshot()))
    applyAddLayer(p, s.ids, s.track, colorParams({ r: 0, g: 0, b: 0, a: 255 }, 1920, 1080), 9 * S, 10 * S)
    expect(followOf(p, { kind: 'frame', composition_id: s.root(), t_us: 9 * S + 1 })).toBeNull()
  })
})

describe('where a brief stands now', () => {
  it('stays put while its content does', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'range', composition_id: s.root(), t_us: 2 * S, end_t_us: 3 * S })
    expect(resolveBrief(s.actor.snapshot(), b)).toMatchObject({ placed: true, composition_id: s.root(), t_us: 2 * S, end_t_us: 3 * S })
  })

  it('moves with its content and keeps its length', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'range', composition_id: s.root(), t_us: 2 * S, end_t_us: 3 * S })
    s.mcp('move_layers', { layer_ids: [s.clip], t_start_us: S, track_id: s.track })
    expect(resolveBrief(s.actor.snapshot(), b)).toMatchObject({ placed: true, t_us: 3 * S, end_t_us: 4 * S })
  })

  it('follows the far half of a split, which kept the media but not the id', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 6 * S })
    s.mcp('split_layer', { layer_id: s.clip, t_cut_us: [4 * S] })
    s.mcp('move_layers', { layer_ids: rootComposition(s.actor.snapshot()).tracks[0]!.layers.filter(l => l.id !== s.clip).map(l => l.id), t_start_us: 5 * S, track_id: s.track })
    expect(resolveBrief(s.actor.snapshot(), b)).toMatchObject({ placed: true, t_us: 7 * S })
  })

  it('goes with its layer into a Group', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 2 * S })
    const { p, groupId } = withGroup(s.actor.snapshot(), s.ids)
    const moved = produce(p, d => {
      const from = rootComposition(d).tracks[0]!
      const layer = from.layers.find(l => l.id === s.clip)!
      from.layers = from.layers.filter(l => l.id !== s.clip)
      d.compositions[groupId]!.tracks[0]!.layers.push(layer)
    })
    expect(resolveBrief(moved, b)).toMatchObject({ placed: true, composition_id: groupId, t_us: 2 * S })
  })

  it('is lost when its content is gone, keeping the stored times as a hint', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'range', composition_id: s.root(), t_us: 2 * S, end_t_us: 3 * S })
    s.mcp('delete_layers', { layer_ids: [s.clip] })
    expect(resolveBrief(s.actor.snapshot(), b)).toMatchObject({ placed: false, composition_id: s.root(), t_us: 2 * S, end_t_us: 3 * S })
  })

  it('lands on the current frame grid after an fps change, followed or not', () => {
    const s = setup()
    const followed = brief(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 2 * S })
    const free = brief(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 9 * S + 10_000 })
    expect(free.place).toMatchObject({ follow: null })
    const at24 = produce(s.actor.snapshot(), d => {
      rootComposition(d).fps = { num: 24, den: 1 }
      rootComposition(d).tracks[0]!.layers[0]!.t_start_us += 10_000
    })
    for (const b of [followed, free]) {
      const t = resolveBrief(at24, b).t_us!
      expect(t).toBe(snapFrameRound(t, 24, 1))
    }
  })

  it('after a split whose near half is deleted, takes the far half over a copy on another track', () => {
    const s = setup()
    const p: Project = JSON.parse(JSON.stringify(s.actor.snapshot()))
    const c = rootComposition(p)
    const overlay = s.ids()
    c.tracks.push({ ...c.tracks[0]!, id: overlay, label: null, role: null, removable: true, layers: [] })
    applyAddLayer(p, s.ids, overlay, videoClipParams(MEDIA, 0, 8 * S), 20 * S, 28 * S)
    const b = brief(p, { kind: 'frame', composition_id: s.root(), t_us: 6 * S })
    const actor = createActor({ initial: p, idGen: s.ids, clock: () => '<TS>' })
    const call = (name: string, args: Record<string, unknown>) => { const r = actor.mcpCall(name, JSON.stringify(args)); if (!r.ok) throw new Error(r.error.message) }
    call('split_layer', { layer_id: s.clip, t_cut_us: [4 * S] })
    call('delete_layers', { layer_ids: [s.clip] })
    expect(resolveBrief(actor.snapshot(), b)).toMatchObject({ placed: true, t_us: 6 * S })
  })

  it('a frame never falls back to the audio of the same media', () => {
    const s = setup()
    const p: Project = JSON.parse(JSON.stringify(s.actor.snapshot()))
    const c = rootComposition(p)
    const audioTrack = s.ids()
    c.tracks.unshift({ ...c.tracks[0]!, id: audioTrack, label: null, role: null, removable: true, layers: [] })
    applyAddLayer(p, s.ids, audioTrack, audioParams(MEDIA, 0, 10 * S), 30 * S, 40 * S)
    const b = brief(p, { kind: 'frame', composition_id: s.root(), t_us: 2 * S })
    const gone = produce(p, d => { rootComposition(d).tracks[1]!.layers = [] })
    expect(resolveBrief(gone, b).placed).toBe(false)
  })

  it('a range over audio alone follows the audio', () => {
    const s = setup()
    const p: Project = JSON.parse(JSON.stringify(s.actor.snapshot()))
    const c = rootComposition(p)
    const audioTrack = s.ids()
    c.tracks.unshift({ ...c.tracks[0]!, id: audioTrack, label: null, role: null, removable: true, layers: [] })
    const audio = applyAddLayer(p, s.ids, audioTrack, audioParams(MEDIA, 0, 10 * S), 10 * S, 20 * S)
    const b = brief(p, { kind: 'range', composition_id: s.root(), t_us: 12 * S, end_t_us: 13 * S })
    expect(b.place).toMatchObject({ follow: { layer: audio, source: { kind: 'audio' } } })
    const moved = produce(p, d => { const l = rootComposition(d).tracks[0]!.layers[0]!; l.t_start_us += S; l.t_end_us += S })
    expect(resolveBrief(moved, b)).toMatchObject({ placed: true, t_us: 13 * S, end_t_us: 14 * S })
  })

  it('a lost place keeps its hint on the stored composition, and none once that is gone', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'frame', composition_id: briefId(77), t_us: 0 })
    expect(resolveBrief(s.actor.snapshot(), b)).toMatchObject({ placed: false, composition_id: null, t_us: 0 })
  })

  it('a clip brief follows its layer anywhere, and is lost with it', () => {
    const s = setup()
    const clipBrief: Brief = { ...brief(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 0 }), place: { kind: 'clip', composition_id: s.root(), layer_id: s.clip } }
    s.mcp('move_layers', { layer_ids: [s.clip], t_start_us: S, track_id: s.track })
    expect(resolveBrief(s.actor.snapshot(), clipBrief)).toMatchObject({ placed: true, t_us: S, end_t_us: 9 * S })
    s.mcp('delete_layers', { layer_ids: [s.clip] })
    expect(resolveBrief(s.actor.snapshot(), clipBrief)).toMatchObject({ placed: false, composition_id: s.root(), t_us: null, end_t_us: null })
  })

  it('a brief with no follow anchor keeps its own times, snapped', () => {
    const s = setup()
    const b = brief(s.actor.snapshot(), { kind: 'frame', composition_id: s.root(), t_us: 9 * S })
    expect(b.place).toMatchObject({ follow: null })
    expect(resolveBrief(s.actor.snapshot(), b)).toMatchObject({ placed: true, t_us: 9 * S })
  })
})
