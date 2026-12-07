// Keyboard over Editing's zones (ADR 0169 § Keyboard focus): Ctrl+Shift+. and
// Ctrl+Shift+, move the keyboard to the next or previous zone, and the
// maximise key fills Editing with the zone under the pointer (else the one
// holding the keyboard) until it is pressed again or Esc restores it. A zone is a focus-region root inside `.editing-shell`
// (ADR 0041); DOM order is the cycle order. Maximise is session state: it is
// not written to shell.json and a mode switch drops it.
import { create } from 'zustand'
import { FOCUS_REGION_ATTR, regionNameOf } from '../focus/focusRegion'

const ZONE_SELECTOR = `.editing-shell [${FOCUS_REGION_ATTR}]`

/** The zones on screen: a zone hidden behind a maximised one is skipped. */
function zones(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(ZONE_SELECTOR))
    .filter(zone => zone.closest('[data-zone-hidden]') === null)
}

/** Move the keyboard to the zone after (1) or before (-1) the one holding it;
 *  from outside every zone, to the first (1) or the last (-1). */
export function focusAdjacentZone(direction: 1 | -1): void {
  const all = zones()
  if (all.length === 0) return
  const at = all.findIndex(zone => zone.contains(document.activeElement))
  const next = at === -1
    ? (direction === 1 ? all[0] : all[all.length - 1])
    : all[(at + direction + all.length) % all.length]
  next?.focus({ preventScroll: true })
}

interface MaximizeState {
  /** The focus region filling Editing, or null. */
  region: string | null
}

export const useMaximizedZone = create<MaximizeState>(() => ({ region: null }))

/** Fill Editing with the zone under the pointer, else the one holding the
 *  keyboard, or restore when one already fills it. Nothing happens with
 *  neither inside a zone. */
export function toggleMaximizeZone(): void {
  if (useMaximizedZone.getState().region !== null) {
    restoreMaximizedZone()
    return
  }
  const hovered = zones().filter(zone => zone.matches(':hover')).pop()
  const active = document.activeElement
  const source = hovered ?? (active instanceof Element && active.closest('.editing-shell') ? active : null)
  const region = source ? regionNameOf(source) : null
  if (region !== null) useMaximizedZone.setState({ region })
}

export function restoreMaximizedZone(): void {
  if (useMaximizedZone.getState().region !== null) useMaximizedZone.setState({ region: null })
}
