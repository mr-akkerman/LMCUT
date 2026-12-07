// Whether the new-brief popover (`shell/BriefComposer.tsx`) is open. Opened by
// the `newBrief` action (N, the palette), Screening's "+ Brief" button and the
// selection bar's `newBriefOnClip`;
// session UI state. A project switch or close shuts it: its anchors belong to
// the project they were taken in.
import { create } from 'zustand'

import type { BriefAnchorKind } from '../shell/briefComposerModel'
import { useProjectStore } from './projectStore'

interface BriefComposerState {
  open: boolean
  /** The place the opener asked for, used when it exists; null leaves the
   *  choice to `defaultAnchorKind`. */
  anchor: BriefAnchorKind | null
}

export const useBriefComposer = create<BriefComposerState>(() => ({ open: false, anchor: null }))

/** Where focus was when the popover opened: N has no trigger to return to. */
let returnFocus: HTMLElement | null = null

/** Open the popover; nothing without a project to place a brief in.
 *  `anchor` asks for a place, as the selection bar asks for the selected
 *  clip. */
export function openBriefComposer(options: { anchor?: BriefAnchorKind } = {}): void {
  if (useProjectStore.getState().summary === null) return
  if (useBriefComposer.getState().open) return
  const active = typeof document === 'undefined' ? null : document.activeElement
  returnFocus = active instanceof HTMLElement && active !== document.body ? active : null
  useBriefComposer.setState({ open: true, anchor: options.anchor ?? null })
}

/** The element focus goes back to on close, if it is still in the page. */
export function composerReturnFocus(): HTMLElement | null {
  return returnFocus?.isConnected ? returnFocus : null
}

export function closeBriefComposer(): void {
  if (useBriefComposer.getState().open) useBriefComposer.setState({ open: false })
}

useProjectStore.subscribe((s, prev) => {
  if (s.summary?.project_id !== prev.summary?.project_id) closeBriefComposer()
})
