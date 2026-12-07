// Briefs on Screening's player (ADR 0165, ADR 0169): a numbered pin for each
// point brief on the frame on screen, a corner badge listing the frame and
// range briefs that cover it, and the hollow pin of a point being placed. A
// point inside a Group has a pin at each instance showing it, placed through
// the instance's transforms (`instancePoint.ts`).
// Which briefs is `briefFrameMarks.ts`'s; the pending point is
// `state/briefAnchorStore.ts`'s; a pin press selects through
// `state/briefSelectionStore.ts`.
//
// Screen-space over the canvas, mapped through the same geometry as the
// gizmo (`containFit` on the probe's canvas rect), so the marks follow zoom,
// pan and letterboxing. The overlay itself takes no pointer; only the pins
// and the badge do.

import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";

import { AppIcon } from "@/components/AppIcon";

import type { CompositionSummary } from "../ipc";
import { snapFrameFloor } from "../frames";
import { groupInstances } from "../render/groupInstances";
import { isEditableTarget, isInTransientWidget } from "../shortcuts/match";
import { clearPendingPoint, setPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { useBriefComposer } from "../state/briefComposerStore";
import { revealBrief, useSelectedBriefId } from "../state/briefSelectionStore";
import { useBriefs, useBriefsConsumer } from "../state/briefsStore";
import { playheadTimeUs, usePlayheadStore } from "../state/playheadStore";
import { compositionOrRoot, useProjectStore } from "../state/projectStore";
import { markId, marksAt, marksKey, onFrameAt, truncateBriefText, type MarkedBrief } from "./briefFrameMarks";
import { instancePointOn } from "./instancePoint";
import { containFit, type ContainFit } from "./gizmoGeometry";
import { getGizmoProbe } from "./gizmoProbeRegistry";
import { observeClientRect } from "./layoutRectCache";

/// Marks a press on the overlay's own controls, which the anchor click leaves
/// alone.
const MARK_ATTR = "data-brief-mark";

/// The draw loop's signature for "no frame to draw on".
const HIDDEN = "hidden";

/// The root's frame fit on screen, or null before the canvas is laid out.
function rootFit(root: CompositionSummary): ContainFit | null {
  const rect = getGizmoProbe()?.canvasRect() ?? null;
  return rect ? containFit(rect, root.width, root.height) : null;
}

export function BriefMarks() {
  useBriefsConsumer();
  const root = useProjectStore((s) => compositionOrRoot(s.summary, s.summary?.root_id ?? null));
  if (!root) return null;
  return <Marks root={root} />;
}

function Marks({ root }: { root: CompositionSummary }) {
  const { t } = useTranslation();
  const briefs = useBriefs((s) => s.briefs);
  const selectedId = useSelectedBriefId();
  const armed = useBriefAnchor((s) => s.armed);
  const pending = useBriefAnchor((s) => s.pending);
  const composing = useBriefComposer((s) => s.open);
  // Briefs inside a Group are marked through the instances playing now.
  const summary = useProjectStore((s) => s.summary);
  // A key, not the time: playback ticks every frame, the marked set rarely.
  const key = usePlayheadStore((s) => marksKey(marksAt(briefs, root, s.timeUs, summary)));
  const pendingShown = usePlayheadStore(
    (s) => pending !== null && pending.composition_id === root.id && onFrameAt(pending.t_us, root, s.timeUs),
  );
  // Recomputed when the key, list, root or project moves; the key carries the time.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const marks = useMemo(() => marksAt(briefs, root, playheadTimeUs(), summary), [key, briefs, root, summary]);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const pinRefs = useRef(new Map<string, HTMLElement>());
  const badgeRef = useRef<HTMLDivElement | null>(null);
  const pendingRef = useRef<HTMLDivElement | null>(null);
  const pendingRemoveRef = useRef<HTMLButtonElement | null>(null);
  const latest = useRef({ root, marks, summary, pending: pendingShown ? pending : null, composing });
  latest.current = { root, marks, summary, pending: pendingShown ? pending : null, composing };

  // Geometry: the canvas moves under zoom, pan and resize without a React
  // render, so a frame loop places the marks, writing only on a change.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    let raf = 0;
    const ownRect = observeClientRect(overlay);
    let drawn: string | null = null;
    const draw = (): void => {
      raf = requestAnimationFrame(draw);
      const { root: comp, marks: m, summary: s, pending: p, composing: c } = latest.current;
      const fit = rootFit(comp);
      const own = ownRect.rect();
      const at = (x: number, y: number): { x: number; y: number } | null =>
        fit ? { x: fit.offX + x * comp.width * fit.scale - own.left, y: fit.offY + y * comp.height * fit.scale - own.top } : null;
      const pins = m.points.map((mark) => {
        const place = mark.brief.place.kind === "point" ? mark.brief.place : null;
        // A point inside a Group goes through its instance's transforms at
        // the frame on screen: they may be animated.
        const spot = place === null ? null
          : mark.instance === null ? place
          : s === null ? null
          : instancePointOn(s, comp.id, mark.instance.path, place.x, place.y, playheadTimeUs());
        return { id: markId(mark), at: spot ? at(spot.x, spot.y) : null };
      });
      const corner = at(1, 0);
      const pend = p ? at(p.x, p.y) : null;
      const signature = fit === null
        ? HIDDEN
        // The marked set is in it: a pin or badge that just mounted is hidden
        // until a draw places it; so is the pending point's remove button.
        : `${own.width}x${own.height}|${marksKey(m)}|${p ? (c ? "p" : "px") : ""}|` +
          pins.map((q) => `${q.id}:${q.at ? `${q.at.x},${q.at.y}` : "-"}`).join(";") +
          `|${corner ? `${corner.x},${corner.y}` : "-"}|${pend ? `${pend.x},${pend.y}` : "-"}`;
      if (signature === drawn) return;
      drawn = signature;
      for (const q of pins) {
        const el = pinRefs.current.get(q.id);
        if (!el) continue;
        place(el, q.at);
      }
      const badge = badgeRef.current;
      if (badge) {
        // Kept inside the overlay, which clips: a frame filling the panel
        // has its corner on the panel's edge.
        const c = corner ? { x: Math.min(corner.x, own.width), y: Math.max(corner.y, 0) } : null;
        place(badge, c);
      }
      if (pendingRef.current) place(pendingRef.current, pend);
      if (pendingRemoveRef.current) place(pendingRemoveRef.current, pend);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ownRect.dispose();
    };
  }, []);

  // The anchor click: a plain click while armed, or an Alt click, on the
  // frame sets the pending point. Capture on the preview surface, so it lands
  // before the gizmo and the text tool, which take the press otherwise. A
  // press in the letterbox or on a mark is left to them.
  useEffect(() => {
    const surface = overlayRef.current?.parentElement;
    if (!surface) return;
    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0) return;
      if (!(useBriefAnchor.getState().armed || e.altKey)) return;
      if (e.target instanceof Element && e.target.closest(`[${MARK_ATTR}]`)) return;
      const { root: comp } = latest.current;
      const fit = rootFit(comp);
      if (!fit) return;
      const x = (e.clientX - fit.offX) / (comp.width * fit.scale);
      const y = (e.clientY - fit.offY) / (comp.height * fit.scale);
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingPoint({
        composition_id: comp.id,
        t_us: snapFrameFloor(Math.max(0, playheadTimeUs()), comp.fps_num, comp.fps_den),
        x,
        y,
      });
    };
    surface.addEventListener("pointerdown", onDown, true);
    return () => surface.removeEventListener("pointerdown", onDown, true);
  }, []);

  // Esc drops the pending point and lowers the anchor state. Not an Esc that
  // a text field, dialog or menu owns: one Esc undoes one level.
  const anchoring = armed || pending !== null;
  useEffect(() => {
    if (!anchoring) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (isEditableTarget(e.target) || isInTransientWidget(e.target)) return;
      e.preventDefault();
      clearPendingPoint();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anchoring]);

  const label = ({ brief, n }: MarkedBrief): string =>
    t("shell.marks.pin", { n, text: truncateBriefText(brief.text) });
  // A pin per instance: each names its instance, so a screen reader tells
  // apart the pins of one brief on one frame.
  const pinLabel = (m: MarkedBrief): string => {
    if (m.instance === null || summary === null || m.brief.composition_id === null) return label(m);
    const all = groupInstances(summary, root.id, m.brief.composition_id);
    if (all.length < 2) return label(m);
    return t("shell.marks.pin_instance", {
      n: m.n,
      i: all.indexOf(m.instance) + 1,
      count: all.length,
      text: truncateBriefText(m.brief.text),
    });
  };
  // One Tab stop per brief: its other pins on the frame do what the first
  // does.
  const firstPins = new Set<string>();
  const seenBriefs = new Set<string>();
  for (const m of marks.points) {
    if (seenBriefs.has(m.brief.id)) continue;
    seenBriefs.add(m.brief.id);
    firstPins.add(markId(m));
  }

  return (
    <div
      ref={overlayRef}
      data-testid="brief-marks"
      data-anchor-armed={armed ? "true" : undefined}
      role="group"
      aria-label={t("shell.marks.label")}
      className="brief-marks"
    >
      {marks.points.map((m) => (
        <button
          key={markId(m)}
          ref={(el) => {
            if (el) pinRefs.current.set(markId(m), el);
            else pinRefs.current.delete(markId(m));
          }}
          type="button"
          {...{ [MARK_ATTR]: "" }}
          data-testid="brief-pin"
          data-brief-id={m.brief.id}
          data-instance={m.instance?.key}
          className="brief-pin"
          aria-label={pinLabel(m)}
          tabIndex={firstPins.has(markId(m)) ? undefined : -1}
          aria-pressed={selectedId === m.brief.id}
          title={truncateBriefText(m.brief.text)}
          style={{ visibility: "hidden" }}
          onClick={() => revealBrief(m.brief.id)}
        >
          {m.n}
        </button>
      ))}
      {marks.covering.length > 0 && (
        <div
          ref={badgeRef}
          {...{ [MARK_ATTR]: "" }}
          data-testid="brief-marks-here"
          className="brief-marks-here"
          role="group"
          aria-label={t("shell.marks.here")}
          style={{ visibility: "hidden" }}
        >
          <div className="brief-marks-here-list">
            {marks.covering.map((m) => (
              <button
                key={m.brief.id}
                type="button"
                data-brief-id={m.brief.id}
                className="brief-marks-here-item"
                aria-label={label(m)}
                aria-pressed={selectedId === m.brief.id}
                title={truncateBriefText(m.brief.text)}
                onClick={() => revealBrief(m.brief.id)}
              >
                {m.n}
              </button>
            ))}
          </div>
        </div>
      )}
      {pendingShown && (
        <div
          ref={pendingRef}
          data-testid="brief-pin-pending"
          className="brief-pin brief-pin-pending"
          role="img"
          aria-label={t("shell.marks.pending")}
          style={{ visibility: "hidden" }}
        />
      )}
      {/* The way out of a point the user no longer wants, where they look.
          Not while the popover writes a brief at it: there its Cancel drops
          the point. */}
      {pendingShown && !composing && (
        <button
          ref={pendingRemoveRef}
          type="button"
          className="brief-pin-pending-remove"
          {...{ [MARK_ATTR]: "" }}
          aria-label={t("shell.marks.pending_remove")}
          title={t("shell.marks.pending_remove")}
          style={{ visibility: "hidden" }}
          onClick={() => clearPendingPoint()}
        >
          <AppIcon icon={XIcon} size="fine" aria-hidden />
        </button>
      )}
    </div>
  );
}

/// Put a mark at `at` (overlay pixels), or hide it. Pins and the pending
/// point center on it through their CSS; the badge's list hangs left of it.
function place(el: HTMLElement, at: { x: number; y: number } | null): void {
  el.style.visibility = at ? "" : "hidden";
  if (at) el.style.transform = `translate(${at.x}px, ${at.y}px)`;
}
