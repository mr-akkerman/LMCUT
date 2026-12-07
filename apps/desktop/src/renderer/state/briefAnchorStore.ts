// The point a new brief is being written at (ADR 0165 `point` place): set by
// a click on Screening's player, read by the brief popover. Session UI state;
// nothing is written to the project until the brief is.
//
// `armed` is the anchor state: while it is up a plain click on the frame sets
// the point, and setting one lowers it. A modified click sets a point
// without arming (`BriefMarks.tsx`). A project switch or close drops both:
// a point belongs to the project it was set in.
import { create } from 'zustand'

import { useProjectStore } from './projectStore'

/** A point place awaiting its brief: fractions of the composition frame,
 *  origin top left, on the frame `t_us` starts. */
export interface PendingPoint {
  composition_id: string
  t_us: number
  x: number
  y: number
}

interface BriefAnchorState {
  armed: boolean
  pending: PendingPoint | null
}

export const useBriefAnchor = create<BriefAnchorState>(() => ({ armed: false, pending: null }))

export function armPointAnchor(armed = true): void {
  if (useBriefAnchor.getState().armed === armed) return
  useBriefAnchor.setState({ armed })
}

export function setPendingPoint(point: PendingPoint): void {
  useBriefAnchor.setState({ pending: point, armed: false })
}

/** Drop the pending point and lower the anchor state. */
export function clearPendingPoint(): void {
  const s = useBriefAnchor.getState()
  if (s.pending === null && !s.armed) return
  useBriefAnchor.setState({ pending: null, armed: false })
}

export function pendingPoint(): PendingPoint | null {
  return useBriefAnchor.getState().pending
}

useProjectStore.subscribe((s, prev) => {
  if (s.summary?.project_id !== prev.summary?.project_id) clearPendingPoint()
})
