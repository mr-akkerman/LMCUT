// Which layers of the composition the preview shows carry the agent's frame
// (ADR 0167 § Where, § Groups), and at which of that composition's times. Pure;
// the drawing is `preview/AgentPresenceFrame.tsx`'s.
//
// A place on the shown composition outlines its own layers. A place inside a
// Group outlines the Group's instance on the shown composition, at the moments
// that instance plays one of the place's layers; nested Groups resolve to their
// outermost instance there, the same walk the timeline mark takes
// (`presenceTimeline.ts`).
import type { LayerSummary, ProjectSummary } from '../ipc'
import { TRANSFORMABLE_KINDS } from '../preview/centerInFrame'
import { MAX_INSTANCE_PATHS, instancePaths } from '../render/groupInstances'
import { anchorFrame, localClockUs, localToRootIn, type AnchorFrame } from '../render/timeProjection'
import type { AgentPresencePlace } from './presence'

/** One layer of the shown composition to outline. */
export interface PresenceOutline {
  layer: LayerSummary
  /** Whether the outline shows at `tUs` on the shown composition's clock. */
  activeAt: (tUs: number) => boolean
}

interface Span { t_start_us: number; t_end_us: number }

const within = (s: Span, tUs: number) => tUs >= s.t_start_us && tUs < s.t_end_us

/** The enabled layers of `compositionId` on enabled tracks, by id. A disabled
 *  layer draws nothing, so it has nothing to frame. */
function enabledLayers(summary: ProjectSummary, compositionId: string): Map<string, LayerSummary> {
  const out = new Map<string, LayerSummary>()
  for (const track of summary.compositions[compositionId]?.tracks ?? []) {
    if (!track.enabled) continue
    for (const layer of track.layers) if (layer.enabled) out.set(layer.id, layer)
  }
  return out
}

/** The outlines `place` gives on the composition `shownId`, nearest the agent
 *  playhead first; empty when the place is in a composition the shown one
 *  does not hold. */
export function presenceOutlinesOn(
  summary: ProjectSummary | null,
  shownId: string | null,
  place: AgentPresencePlace | null,
): PresenceOutline[] {
  const ids = place?.layer_ids ?? []
  if (!summary || shownId === null || !place || ids.length === 0) return []
  if (!summary.compositions[shownId] || !summary.compositions[place.composition_id]) return []
  const shown = enabledLayers(summary, shownId)
  const framable = (l: LayerSummary | undefined): l is LayerSummary => l !== undefined && TRANSFORMABLE_KINDS.has(l.params.kind)
  if (place.composition_id === shownId) {
    return ids.map(id => shown.get(id)).filter(framable).map(layer => ({ layer, activeAt: t => within(layer, t) }))
  }
  const placed = enabledLayers(summary, place.composition_id)
  const inner = ids.flatMap(id => placed.get(id) ?? [])
  if (inner.length === 0) return []
  // `anchorFrame` walks from `root_id`; rooted at the shown composition it
  // reads that composition's clock, which is the preview's.
  const rooted = { ...summary, root_id: shownId }
  const frames = new Map<string, AnchorFrame[]>()
  // A disabled Group instance further down the path draws nothing, so the
  // outer instance shows nothing of the place through it: playing paths only.
  for (const path of instancePaths(summary, shownId, place.composition_id, MAX_INSTANCE_PATHS, true)) {
    const outer = path[0]?.layerId
    const frame = anchorFrame(rooted, path)
    if (!outer || !frame) continue
    frames.set(outer, [...(frames.get(outer) ?? []), frame])
  }
  const plays = (frame: AnchorFrame, tUs: number) => {
    if (tUs < frame.windowStartUs || tUs >= frame.windowEndUs) return false
    const local = localClockUs(frame, tUs)
    return inner.some(l => within(l, local))
  }
  // Nearest the agent playhead first, as on the place's own composition: the
  // instance that shows its time earliest, then the rest in track order.
  const at = place.t_us
  const firstShows = (fs: AnchorFrame[]) => Math.min(...fs.map(f => {
    if (at === undefined) return Number.POSITIVE_INFINITY
    const t = localToRootIn(f, at)
    return t >= f.windowStartUs && t < f.windowEndUs ? t : Number.POSITIVE_INFINITY
  }))
  return [...frames]
    .map(([id, fs]) => ({ id, fs, key: firstShows(fs) }))
    .sort((a, b) => (a.key === b.key ? 0 : a.key < b.key ? -1 : 1))
    .flatMap(({ id, fs }) => {
      const layer = shown.get(id)
      return framable(layer) ? [{ layer, activeAt: (t: number) => fs.some(f => plays(f, t)) }] : []
    })
}

/** The ids of the layers outlined at `tUs` on the shown composition. */
export function presenceOutlinedAt(
  summary: ProjectSummary | null,
  shownId: string | null,
  place: AgentPresencePlace | null,
  tUs: number,
): string[] {
  return presenceOutlinesOn(summary, shownId, place).filter(o => o.activeAt(tUs)).map(o => o.layer.id)
}
