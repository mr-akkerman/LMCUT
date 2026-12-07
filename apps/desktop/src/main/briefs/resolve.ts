// Where a brief stands in the current project (ADR 0165 § Place). Nothing is
// stored: every read derives the place again, so undo, a split or a
// pre-compose moves a brief without any reconcile.
import type { BriefFollow, BriefPlace, BriefView, Brief } from '../../shared/brief'
import type { Composition, Layer, Project } from '../state/model'
import { hasSourceWindow } from '../state/mutations/helpers'
import { sourceInstantAt } from '../state/mutations/markers'
import { sourceInstantHibernating, sourceInstantTimelineUs } from '../state/summary'
import { snapFrameRound } from '../state/snap'

type TimedPlace = Exclude<BriefPlace, { kind: 'clip' }>
interface Located { composition: Composition; layer: Layer; trackIndex: number; trackEnabled: boolean }
type Source = BriefFollow['source']

function sourceOf(layer: Layer): Source | null {
  const params = layer.params
  if (params.kind === 'VideoClip') return { kind: 'video', id: params.media }
  if (params.kind === 'Audio') return { kind: 'audio', id: params.media }
  if (params.kind === 'CompositionRef') return { kind: 'composition', id: params.composition }
  return null
}

const sourceKey = (compositionId: string, s: Source) => `${compositionId}|${s.kind}|${s.id}`

/** Every layer by id, and every layer by composition and source, built once
 *  per snapshot: a read resolves up to `BRIEF_CAPACITY` briefs against it. */
interface ProjectIndex { byId: Map<string, Located>; bySource: Map<string, Located[]> }
const indexes = new WeakMap<Project, ProjectIndex>()

function indexOf(p: Project): ProjectIndex {
  let index = indexes.get(p)
  if (index !== undefined) return index
  index = { byId: new Map(), bySource: new Map() }
  for (const composition of Object.values(p.compositions)) {
    composition.tracks.forEach((track, trackIndex) => {
      for (const layer of track.layers) {
        const at: Located = { composition, layer, trackIndex, trackEnabled: track.enabled }
        index!.byId.set(layer.id, at)
        const source = sourceOf(layer)
        if (source === null) continue
        const key = sourceKey(composition.id, source)
        const list = index!.bySource.get(key)
        if (list === undefined) index!.bySource.set(key, [at])
        else list.push(at)
      }
    })
  }
  indexes.set(p, index)
  return index
}

/** The follow anchor for a place the user is setting: the topmost enabled
 *  visual layer with a source window under its start (tracks run bottom to
 *  top), or for a range, failing that, the topmost enabled audio one. Null
 *  when there is none, or the composition does not exist. */
export function followOf(p: Project, place: { kind: TimedPlace['kind']; composition_id: string; t_us: number }): BriefFollow | null {
  const composition = p.compositions[place.composition_id]
  if (composition === undefined) return null
  const under = (kinds: readonly Source['kind'][]): { layer: Layer; track: string; source: Source } | null => {
    for (let i = composition.tracks.length - 1; i >= 0; i--) {
      const track = composition.tracks[i]!
      if (!track.enabled) continue
      for (const layer of track.layers) {
        const source = sourceOf(layer)
        if (source === null || !kinds.includes(source.kind) || !layer.enabled || !hasSourceWindow(layer.params)) continue
        if (layer.t_start_us <= place.t_us && place.t_us < layer.t_end_us) return { layer, track: track.id, source }
      }
    }
    return null
  }
  const found = under(['video', 'composition']) ?? (place.kind === 'range' ? under(['audio']) : null)
  if (found === null) return null
  return { layer: found.layer.id, track: found.track, source: found.source, ...sourceInstantAt(found.layer, place.t_us) }
}

/** The layer of `composition` that shows `follow`'s source instant now: the
 *  followed one, else another of the same source and kind, enabled first,
 *  then nearest the track the brief was placed on, then nearest its stored
 *  time. */
function showing(p: Project, composition: Composition, follow: BriefFollow, storedUs: number): Layer | null {
  const index = indexOf(p)
  const followed = index.byId.get(follow.layer)
  if (followed !== undefined && followed.composition === composition && !sourceInstantHibernating(follow, followed.layer)) return followed.layer
  const near = composition.tracks.findIndex(t => t.id === follow.track)
  const nearTrack = near >= 0 ? near : followed?.trackIndex ?? composition.tracks.length - 1
  let best: { at: Located; rank: [number, number, number] } | null = null
  for (const at of index.bySource.get(sourceKey(composition.id, follow.source)) ?? []) {
    if (sourceInstantHibernating(follow, at.layer)) continue
    const rank: [number, number, number] = [
      at.trackEnabled && at.layer.enabled ? 0 : 1,
      Math.abs(at.trackIndex - nearTrack),
      Math.abs(at.layer.t_start_us - storedUs),
    ]
    if (best === null || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && (rank[1] < best.rank[1] || (rank[1] === best.rank[1] && rank[2] < best.rank[2])))) {
      best = { at, rank }
    }
  }
  return best?.at.layer ?? null
}

function snap(composition: Composition, t: number): number {
  return snapFrameRound(t, composition.fps.num, composition.fps.den)
}

type Resolved = Pick<BriefView, 'placed' | 'composition_id' | 't_us' | 'end_t_us'>

/** Times on `composition`'s grid. A range keeps its length, ends no later
 *  than the composition while placed (a lost hint keeps its whole length),
 *  and never at or before its start. */
function timed(composition: Composition, start: number, length: number | null, placed: boolean): Resolved {
  const t = snap(composition, start)
  if (length === null) return { placed, composition_id: composition.id, t_us: t, end_t_us: null }
  const frameUs = Math.ceil((1_000_000 * composition.fps.den) / composition.fps.num)
  let end = snap(composition, placed ? Math.min(t + length, composition.duration_us) : t + length)
  if (end <= t) end = snap(composition, t + frameUs)
  return { placed, composition_id: composition.id, t_us: t, end_t_us: end }
}

/** A lost place: the stored times as a hint, on the stored composition, or
 *  with no composition once that is gone too. */
function lost(p: Project, place: TimedPlace): Resolved {
  const stored = p.compositions[place.composition_id]
  const length = place.kind === 'range' ? place.end_t_us - place.t_us : null
  if (stored === undefined) return { placed: false, composition_id: null, t_us: place.t_us, end_t_us: place.kind === 'range' ? place.end_t_us : null }
  return timed(stored, place.t_us, length, false)
}

function resolveTimed(p: Project, place: TimedPlace): Resolved {
  const length = place.kind === 'range' ? place.end_t_us - place.t_us : null
  const follow = place.follow
  if (follow === null) {
    const stored = p.compositions[place.composition_id]
    return stored === undefined ? lost(p, place) : timed(stored, place.t_us, length, true)
  }
  // The composition is the one that holds the followed layer now, so a
  // pre-compose or a move to another composition carries the brief along.
  const composition = indexOf(p).byId.get(follow.layer)?.composition ?? p.compositions[place.composition_id]
  if (composition === undefined) return lost(p, place)
  const layer = showing(p, composition, follow, place.t_us)
  if (layer === null) return lost(p, place)
  return timed(composition, sourceInstantTimelineUs(layer, follow, composition.fps), length, true)
}

function resolveClip(p: Project, place: Extract<BriefPlace, { kind: 'clip' }>): Resolved {
  const at = indexOf(p).byId.get(place.layer_id)
  if (at !== undefined) {
    return { placed: true, composition_id: at.composition.id, t_us: snap(at.composition, at.layer.t_start_us), end_t_us: snap(at.composition, at.layer.t_end_us) }
  }
  const stored = p.compositions[place.composition_id]
  return { placed: false, composition_id: stored === undefined ? null : stored.id, t_us: null, end_t_us: null }
}

/** A brief as read against `p`. */
export function resolveBrief(p: Project, brief: Readonly<Brief>): BriefView {
  const resolved = brief.place.kind === 'clip' ? resolveClip(p, brief.place) : resolveTimed(p, brief.place)
  return { ...(brief as Brief), ...resolved }
}

/** Where a brief stands, in the MCP surface's names. */
export interface BriefStanding { placed: boolean; composition_id: string | null; t_us: number | null; t_end_us: number | null }

/** A brief a commit moved, lost or carried to another composition: where it
 *  stands after the commit, and where it stood before (`was`). */
export interface AffectedBrief extends BriefStanding { brief_id: string; status: Brief['status']; was: BriefStanding }

function standing(r: Resolved): BriefStanding {
  return { placed: r.placed, composition_id: r.composition_id, t_us: r.t_us, t_end_us: r.end_t_us }
}

function sameStanding(a: BriefStanding, b: BriefStanding): boolean {
  return a.placed === b.placed && a.composition_id === b.composition_id && a.t_us === b.t_us && a.t_end_us === b.t_end_us
}

/** The briefs, closed ones aside, whose resolved place differs between
 *  `before` and `after`, in the order given. Each brief resolves against
 *  both projects as it stands now, so a brief the user edited meanwhile
 *  reports only what the project change did to it. Nothing to resolve when
 *  the project did not change. */
export function affectedBriefs(before: Project, after: Project, briefs: Iterable<Readonly<Brief>>): AffectedBrief[] {
  if (before === after) return []
  const out: AffectedBrief[] = []
  for (const brief of briefs) {
    if (brief.status === 'closed') continue
    const resolve = (p: Project) => standing(brief.place.kind === 'clip' ? resolveClip(p, brief.place) : resolveTimed(p, brief.place))
    const was = resolve(before)
    const now = resolve(after)
    if (!sameStanding(was, now)) out.push({ brief_id: brief.id, status: brief.status, ...now, was })
  }
  return out
}
