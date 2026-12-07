// Where the agent's presence lands on one shown timeline (ADR 0167 § Groups):
// its own composition's timeline at its own times, an outer timeline at the
// first instance of the Group holding it. Pure; the drawing is
// `timeline/AgentPresence.tsx`'s.
//
// The time arithmetic is `render/timeProjection.ts`'s anchor walk, run from the
// shown composition instead of the root, so a mark lands exactly where the
// user playhead would read the same moment inside that Group.
import type { ProjectSummary } from '../ipc'
import { instancePaths } from '../render/groupInstances'
import { anchorFrame, localToRootIn } from '../render/timeProjection'
import type { AgentPresencePlace } from './presence'

/** The agent playhead on the shown timeline, on that timeline's clock. */
export interface PresenceMark {
  t_us: number
  /** End of the focus span, when the place has one and it is visible there. */
  t_end_us?: number
  /** Further instances of the Group holding the place on this timeline. */
  others: number
}

/** The agent playhead for `place` on the timeline of `shownId`, or null when
 *  it has no time or shows nowhere on that timeline. On the place's own
 *  timeline, its own times; on an outer one, the earliest visible instance of
 *  the Group holding it, nested Groups resolved through their outermost
 *  instance there, with the other visible instances counted. */
export function presenceMarkOn(summary: ProjectSummary | null, shownId: string | null, place: AgentPresencePlace | null): PresenceMark | null {
  if (!summary || shownId === null || !place || place.t_us === undefined) return null
  if (!summary.compositions[shownId] || !summary.compositions[place.composition_id]) return null
  if (place.composition_id === shownId) {
    return { t_us: place.t_us, ...(place.t_end_us !== undefined ? { t_end_us: place.t_end_us } : {}), others: 0 }
  }
  // `anchorFrame` walks from `root_id`; rooted at the shown composition it
  // reads that composition's clock instead of the film's.
  const rooted = { ...summary, root_id: shownId }
  const hits: PresenceMark[] = []
  for (const path of instancePaths(summary, shownId, place.composition_id)) {
    const frame = anchorFrame(rooted, path)
    if (!frame) continue
    const t = localToRootIn(frame, place.t_us)
    // A time the instance trims away is not on this timeline.
    if (t < frame.windowStartUs || t >= frame.windowEndUs) continue
    const end = place.t_end_us === undefined ? undefined : Math.min(localToRootIn(frame, place.t_end_us), frame.windowEndUs)
    hits.push({ t_us: t, ...(end !== undefined && end > t ? { t_end_us: end } : {}), others: 0 })
  }
  if (hits.length === 0) return null
  hits.sort((a, b) => a.t_us - b.t_us)
  return { ...hits[0]!, others: hits.length - 1 }
}
