// The range the user dragged on Screening's lane strip: the `range` place a
// new brief can take (ADR 0165), read by the brief popover. Session UI state;
// nothing is written to the project until the brief is. A project switch or
// close drops it: a range belongs to the project it was dragged in. A film
// that gets shorter clips it (`fitScreeningRange`).
import { create } from 'zustand'

import type { ProjectSummary } from '../ipc'
import { useProjectStore } from './projectStore'

/** Root times on its composition's frame grid; `end_t_us` exclusive. */
export interface ScreeningRange {
  composition_id: string
  t_us: number
  end_t_us: number
}

interface ScreeningRangeState {
  range: ScreeningRange | null
}

export const useScreeningRange = create<ScreeningRangeState>(() => ({ range: null }))

/** `range` inside its composition's film: the end cut back to the film's
 *  end, the range dropped when nothing of it is left. The film's end is where
 *  a drag's end stops too (`laneRange`), so the cut end is one a drag could
 *  make; the start is already a frame anchor and does not move. A composition
 *  the summary does not hold says nothing about the range's length, so it
 *  passes unchanged. */
export function fitScreeningRange(range: ScreeningRange | null, summary: ProjectSummary | null): ScreeningRange | null {
  const comp = range === null ? undefined : summary?.compositions[range.composition_id]
  if (range === null || comp === undefined || range.end_t_us <= comp.duration_us) return range
  return range.t_us < comp.duration_us ? { ...range, end_t_us: comp.duration_us } : null
}

export function setScreeningRange(range: ScreeningRange | null): void {
  const held = useScreeningRange.getState().range
  if (held === range) return
  if (held !== null && range !== null && held.composition_id === range.composition_id && held.t_us === range.t_us && held.end_t_us === range.end_t_us) return
  useScreeningRange.setState({ range })
}

export function screeningRange(): ScreeningRange | null {
  return useScreeningRange.getState().range
}

// The range stays inside its film: every summary of the same project refits
// it (`fitScreeningRange` passes a range that already fits), so no reader
// (the lane strip, the brief popover, the header pointer) sees a place past
// the end, whatever edit, the agent's or an undo, moved the end.
useProjectStore.subscribe((s, prev) => {
  if (s.summary === prev.summary) return
  if (s.summary?.project_id !== prev.summary?.project_id) {
    setScreeningRange(null)
    return
  }
  setScreeningRange(fitScreeningRange(useScreeningRange.getState().range, s.summary))
})
