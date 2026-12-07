// Where a place inside a Group plays on an outer composition: one entry per
// instance of the Group there, nested Groups followed down each chain. The
// time arithmetic is `timeProjection.ts`'s anchor walk run from the outer
// composition, so a projected mark lands where the playhead reads that moment
// inside the instance. The picture-space twin is `preview/instancePoint.ts`.
//
// Users: the agent's presence (`agent/presenceTimeline.ts`,
// `agent/presencePreview.ts`) and Screening's brief and tack marks
// (`shell/screeningLaneModel.ts`, `preview/briefFrameMarks.ts`).
import type { CompositionCrumb } from '../state/compositionAnchorStore'
import type { ProjectSummary } from '../ipc'
import { adjacentFrameBoundaryUs } from '../frames'
import { MAX_COMPOSITION_DEPTH } from './compositionWalk'
import { anchorFrame, localToRootIn, type AnchorFrame } from './timeProjection'

/** Instance paths enumerated per walk, so a Group placed hundreds of times
 *  costs a bounded walk; a count past it is a lower bound. */
export const MAX_INSTANCE_PATHS = 256
/** Group layers one walk looks at. A playing-only walk skips disabled
 *  instances without counting them as paths, so this, not the path limit,
 *  bounds a walk through a project that holds the target mostly through
 *  disabled ones. */
const MAX_WALK_STEPS = 4096
/** Instances one brief or tack is drawn at: the same bound a pointer's
 *  placement list keeps (`main/state/pointerResolve.ts`, POINTER_LIST_LIMIT),
 *  so a Group placed many times costs a bounded set of marks per place. */
export const MARK_INSTANCE_LIMIT = 50

/** The compositions that hold `targetId` at some depth, `targetId` included. */
function holdersOf(summary: ProjectSummary, targetId: string): Set<string> {
  const parents = new Map<string, string[]>()
  for (const [hostId, host] of Object.entries(summary.compositions)) {
    for (const track of host.tracks) {
      for (const layer of track.layers) {
        if (layer.params.kind !== 'CompositionRef') continue
        const list = parents.get(layer.params.composition_id) ?? []
        list.push(hostId)
        parents.set(layer.params.composition_id, list)
      }
    }
  }
  const out = new Set([targetId])
  const queue = [targetId]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const p of parents.get(id) ?? []) if (!out.has(p)) { out.add(p); queue.push(p) }
  }
  return out
}

/** Every Group-instance path from `shownId` down to `targetId`, at most
 *  `limit`, as deep as the Compositor draws (`MAX_COMPOSITION_DEPTH`). Only
 *  Groups that hold the target are entered. `playing`: only paths whose every
 *  Group layer plays (enabled, on an enabled track); a disabled instance
 *  anywhere down the chain shows nothing of what it holds, and the walk does
 *  not enter it, so the limit counts playing paths only. */
export function instancePaths(
  summary: ProjectSummary,
  shownId: string,
  targetId: string,
  limit = MAX_INSTANCE_PATHS,
  playing = false,
): CompositionCrumb[][] {
  const out: CompositionCrumb[][] = []
  const holders = holdersOf(summary, targetId)
  let steps = 0
  const done = () => out.length >= limit || steps >= MAX_WALK_STEPS
  const walk = (hostId: string, path: CompositionCrumb[], onPath: Set<string>) => {
    if (done() || path.length >= MAX_COMPOSITION_DEPTH) return
    const host = summary.compositions[hostId]
    if (!host) return
    for (const track of host.tracks) {
      if (playing && !track.enabled) continue
      for (const layer of track.layers) {
        if (layer.params.kind !== 'CompositionRef') continue
        const child = layer.params.composition_id
        if (onPath.has(child) || !holders.has(child)) continue
        steps++
        if (playing && !layer.enabled) {
          if (done()) return
          continue
        }
        const next = [...path, { layerId: layer.id, compositionId: child }]
        if (child === targetId) out.push(next)
        else {
          onPath.add(child)
          walk(child, next, onPath)
          onPath.delete(child)
        }
        if (done()) return
      }
    }
  }
  walk(shownId, [], new Set([shownId]))
  return out
}

/** One instance of a Group on the shown composition. */
export interface GroupInstance {
  /** The Group layers from the shown composition down, joined by `/`: the
   *  instance's id, stable while the chain stands. */
  key: string
  path: CompositionCrumb[]
  /** The instance's clock and visible window on the shown composition's. */
  frame: AnchorFrame
}

/** Per summary, per shown composition, the playing instances of each
 *  composition: marks read them on every playhead tick, and the walk changes
 *  only with the project. */
const cache = new WeakMap<ProjectSummary, Map<string, GroupInstance[]>>()

/** The playing instances of `compositionId` on `shownId`, at most
 *  `MARK_INSTANCE_LIMIT`, in track order. Empty for the shown composition
 *  itself and for a composition it does not play. */
export function groupInstances(summary: ProjectSummary, shownId: string, compositionId: string): GroupInstance[] {
  if (compositionId === shownId || !summary.compositions[shownId] || !summary.compositions[compositionId]) return []
  let bySummary = cache.get(summary)
  if (!bySummary) cache.set(summary, bySummary = new Map())
  const cacheKey = `${shownId}\u0000${compositionId}`
  const hit = bySummary.get(cacheKey)
  if (hit) return hit
  // `anchorFrame` walks from `root_id`; rooted at the shown composition it
  // reads that composition's clock.
  const rooted = shownId === summary.root_id ? summary : { ...summary, root_id: shownId }
  const out: GroupInstance[] = []
  for (const path of instancePaths(summary, shownId, compositionId, MARK_INSTANCE_LIMIT, true)) {
    const frame = anchorFrame(rooted, path)
    if (frame) out.push({ key: path.map(c => c.layerId).join('/'), path, frame })
  }
  bySummary.set(cacheKey, out)
  return out
}

/** A place on the Group's clock as `frame` plays it on the shown one: an
 *  instant (`end_t_us` null) where the instance's window shows it, a range cut
 *  to that window. Null when the window leaves it out. A range that starts in
 *  the window keeps at least one frame of the shown clock: an instance played
 *  faster packs several of its frames into one, and both ends rounding onto
 *  the same frame would lose a range the instance does show. */
export function placeOnInstance(frame: AnchorFrame, tUs: number, endUs: number | null): { t_us: number; end_t_us: number | null } | null {
  const t = localToRootIn(frame, tUs)
  const inWindow = t >= frame.windowStartUs && t < frame.windowEndUs
  if (endUs === null) return inWindow ? { t_us: t, end_t_us: null } : null
  const lo = Math.max(t, frame.windowStartUs)
  const hi = Math.min(localToRootIn(frame, endUs), frame.windowEndUs)
  if (hi > lo) return { t_us: lo, end_t_us: hi }
  if (!inWindow || !(endUs > tUs)) return null
  const next = Math.min(adjacentFrameBoundaryUs(lo, 1, frame.fpsNum, frame.fpsDen), frame.windowEndUs)
  return next > lo ? { t_us: lo, end_t_us: next } : null
}
