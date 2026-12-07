// A zone's size along its splitter, shared by both modes' fixed layouts
// (ADR 0169): the room a layout measures, the size a zone shows (a drag in
// progress, else the stored one fitted to the room), and the splitter that
// drags it or steps it with the arrow keys. Sizes are baseline px in
// shell.json (`editingLayoutModel.ts`).
import {
  useCallback,
  useLayoutEffect,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";

import { usePointerGesture } from "../hooks/usePointerGesture";
import { getUiScale } from "../settings/layoutTheme";
import { isEditableTarget } from "../shortcuts/match";
import { draggedZoneSize, fitZoneSize, SPLITTER_KEY_STEP, type ZoneBounds } from "./editingLayoutModel";
import { setShellZone, useShellZone } from "./shellStore";

/** The window's room for the layout, in baseline px. */
export function useRoom(ref: RefObject<HTMLElement | null>, scale: number): { width: number; height: number } {
  const [px, setPx] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      setPx((p) => (p.width === r.width && p.height === r.height ? p : { width: r.width, height: r.height }));
    };
    read();
    // jsdom has no ResizeObserver; the one read above is the room there.
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return { width: px.width / scale, height: px.height / scale };
}

export interface Zone {
  id: string;
  bounds: ZoneBounds;
  /** Which side of its splitter the zone is on: the drawer before (left of)
   *  it, the inspector and the timeline after it. */
  side: "before" | "after";
  /** Baseline px the zone shows now: a drag in progress, else the stored size
   *  fitted to the room. */
  size: number;
  room: number;
  /** Show `size` while a gesture runs, without writing it. */
  preview(size: number | null): void;
  /** Keep `size` in shell.json. */
  commit(size: number): void;
}

export function useZone(id: string, bounds: ZoneBounds, room: number, side: Zone["side"] = "after"): Zone {
  const stored = useShellZone(id)?.size;
  const [dragging, setDragging] = useState<number | null>(null);
  // Before the first measurement the room is 0, which would pin every zone to
  // its floor for one frame: fit only against a real room.
  const fitted = room > 0 ? fitZoneSize(stored, bounds, room) : (stored ?? bounds.defaultSize);
  const commit = useCallback((size: number) => setShellZone(id, { size }), [id]);
  return { id, bounds, side, size: dragging ?? fitted, room, preview: setDragging, commit };
}

/** A zone's splitter: drag it, or focus it and use the arrow keys. A drag
 *  writes shell.json once, on release; Escape puts the zone back. */
export function Splitter({ zone, axis, label }: { zone: Zone; axis: "x" | "y"; label: string }) {
  const beginGesture = usePointerGesture();
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    // A press outside a field releases it (ADR 0041), but `useFocusRegions`
    // stands aside for this focusable splitter and the `preventDefault` above
    // keeps Chromium from moving focus, so the field is released here.
    const active = document.activeElement;
    if (isEditableTarget(active)) active.blur();
    const start = axis === "x" ? e.clientX : e.clientY;
    const startSize = zone.size;
    const sizeAt = (ev: PointerEvent) => {
      const delta = ((axis === "x" ? ev.clientX : ev.clientY) - start) / getUiScale();
      return draggedZoneSize(startSize, delta, zone.bounds, zone.room, zone.side);
    };
    zone.preview(startSize);
    beginGesture(e.pointerId, {
      move: (ev) => zone.preview(sizeAt(ev)),
      release: (ev) => {
        zone.preview(null);
        zone.commit(sizeAt(ev));
      },
      cancel: () => zone.preview(null),
    });
  };
  // The arrow toward the zone shrinks it and the one away grows it.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const before = zone.side === "before";
    const grow = axis === "x" ? (before ? "ArrowRight" : "ArrowLeft") : before ? "ArrowDown" : "ArrowUp";
    const shrink = axis === "x" ? (before ? "ArrowLeft" : "ArrowRight") : before ? "ArrowUp" : "ArrowDown";
    const step = e.key === grow ? SPLITTER_KEY_STEP : e.key === shrink ? -SPLITTER_KEY_STEP : 0;
    if (step === 0 || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey) return;
    // Stopped here so the window's arrow seeks do not also fire.
    e.preventDefault();
    e.stopPropagation();
    zone.commit(fitZoneSize(zone.size + step, zone.bounds, zone.room));
  };
  const max = Math.max(zone.bounds.min, Math.round(zone.room - zone.bounds.otherMin));
  return (
    <div
      role="separator"
      // A separator between columns is vertical, between rows horizontal.
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(zone.size)}
      aria-valuemin={zone.bounds.min}
      aria-valuemax={max}
      tabIndex={0}
      data-zone={zone.id}
      className={axis === "x" ? "editing-splitter is-x" : "editing-splitter is-y"}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
