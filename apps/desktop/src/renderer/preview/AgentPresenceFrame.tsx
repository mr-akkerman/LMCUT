// The agent's frame on the preview (ADR 0167): a dashed outline in
// `--agent-presence` around each layer it is editing that the frame on screen
// shows, with its client name on the first. Paint only — aria-hidden and
// `pointer-events: none`, so it takes no press from the gizmo or the canvas.
//
// Screen-space SVG over the canvas for the reason `TransformGizmo.tsx` gives,
// mapped through the same geometry (`layerFrameAt`, `layerQuad`, `containFit`),
// so the outline follows the preview's zoom, pan and fit and a layer's crop
// exactly as the selection box does. Which layers, and when, is
// `agent/presencePreview.ts`'s.

import { useEffect, useMemo, useRef } from "react";

import { useAgentPresence, useAgentPresenceStore } from "../agent/presence";
import { presenceOutlinesOn, type PresenceOutline } from "../agent/presencePreview";
import type { CompositionSummary } from "../ipc";
import { usePreviewRenderTargetId } from "../state/compositionAnchorStore";
import { playheadClockUsIn, usePreviewTargetFrame } from "../state/playheadProjection";
import { useComposition, useProjectStore } from "../state/projectStore";
import { layerFrameAt } from "./centerInFrame";
import { transformOverrideFor } from "../render/transformOverrides";
import { compToClient, containFit, layerQuad, withGestureDelta, type Pt } from "./gizmoGeometry";
import { getGizmoProbe } from "./gizmoProbeRegistry";
import { observeClientRect } from "./layoutRectCache";

/// The draw loop's signature for "nothing is on screen" — a word, so it can
/// never collide with a geometry signature.
const HIDDEN = "hidden";

/// Mounted by the preview only while it is shown, so the presence feed runs
/// only then. Draws for a `working` agent only, like the timeline's clip
/// outline: a read names what the agent looked at, not what it is changing.
export function AgentPresenceFrame() {
  // Holds the feed; the drawing reads the fields it needs through its own
  // selectors, and the outlines below are memoised on them.
  useAgentPresence(true);
  const working = useAgentPresenceStore((s) => s.presence?.state === "working");
  const place = useAgentPresenceStore((s) => s.presence?.place ?? null);
  const client = useAgentPresenceStore((s) => s.presence?.client ?? "");
  const summary = useProjectStore((s) => s.summary);
  // The RENDER TARGET: the outline belongs to the frame on screen, which is
  // whatever the preview was pointed at (ADR 0053 decision 3).
  const targetId = usePreviewRenderTargetId();
  const composition = useComposition(targetId);
  const outlines = useMemo(
    () => (working ? presenceOutlinesOn(summary, targetId, place) : []),
    [working, summary, targetId, place],
  );
  if (!composition || outlines.length === 0) return null;
  return <Outlines composition={composition} targetId={targetId} outlines={outlines} client={client} />;
}

function Outlines({
  composition, targetId, outlines, client,
}: {
  composition: CompositionSummary;
  targetId: string | null;
  outlines: PresenceOutline[];
  client: string;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);
  const polyRefs = useRef<Array<SVGGElement | null>>([]);
  // The anchor walk hoisted out of the per-frame path; the loop re-reads it
  // through the ref, so a re-anchor does not restart the loop.
  const frame = usePreviewTargetFrame();
  const latest = useRef({ composition, targetId, outlines, frame, client });
  latest.current = { composition, targetId, outlines, frame, client };

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    let raf = 0;
    // Cached: a per-frame layout read reflows the document (`layoutRectCache.ts`).
    const ownRect = observeClientRect(svgEl);
    let drawn: string | null = null;
    // The label's own size, measured once per name and overlay size: a layout
    // read per drawn frame would reflow during playback of an animated layer.
    let labelSize: { key: string; w: number; h: number } | null = null;
    const draw = (): void => {
      raf = requestAnimationFrame(draw);
      const { composition: comp, targetId: shownId, outlines: list, frame: f, client: name } = latest.current;
      const probe = getGizmoProbe();
      const rect = probe?.canvasRect() ?? null;
      const fit = rect ? containFit(rect, comp.width, comp.height) : null;
      const tUs = playheadClockUsIn(shownId, f);
      const own = ownRect.rect();
      const quads: Array<Pt[] | null> = list.map((o) => {
        if (!probe || !fit || !o.activeAt(tUs)) return null;
        const size = probe.naturalSizeOf(o.layer.id);
        if (!size || size.w <= 0 || size.h <= 0) return null;
        const geom = withGestureDelta(layerFrameAt(o.layer, tUs, size), transformOverrideFor(o.layer.id));
        return layerQuad(geom).map((c) => {
          const p = compToClient(c, fit);
          return { x: p.x - own.left, y: p.y - own.top };
        });
      });
      const signature = quads.every((q) => q === null)
        ? HIDDEN
        : `${own.width}x${own.height}|${name}|` +
          quads.map((q, i) => `${list[i]!.layer.id}:${q ? q.map((p) => `${p.x},${p.y}`).join(" ") : "-"}`).join(";");
      if (signature === drawn) return;
      drawn = signature;
      let labelAt: Pt | null = null;
      for (const [i, q] of quads.entries()) {
        const el = polyRefs.current[i];
        if (!el) continue;
        el.style.display = q ? "" : "none";
        if (!q) continue;
        const points = q.map((p) => `${p.x},${p.y}`).join(" ");
        for (const poly of el.children) poly.setAttribute("points", points);
        // The name sits above the first outline shown — the layer nearest the
        // agent playhead — so a dozen outlines carry one label, not twelve.
        labelAt ??= { x: Math.min(...q.map((p) => p.x)), y: Math.min(...q.map((p) => p.y)) };
      }
      const label = labelRef.current;
      if (label) {
        label.style.display = labelAt ? "" : "none";
        if (labelAt) {
          // Kept inside the overlay, which clips: a full-frame layer's top edge
          // is the canvas's, often the panel's, and a label above it would be
          // cut away.
          const key = `${name}|${own.width}x${own.height}`;
          if (labelSize?.key !== key) labelSize = { key, w: label.offsetWidth, h: label.offsetHeight };
          const { w, h } = labelSize;
          const x = Math.max(0, Math.min(labelAt.x, own.width - w));
          const y = Math.max(0, Math.min(labelAt.y - h, own.height - h));
          label.style.transform = `translate(${x}px, ${y}px)`;
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ownRect.dispose();
    };
  }, []);

  return (
    <div
      data-testid="agent-presence-frame"
      aria-hidden="true"
      className="pointer-events-none"
      style={{ position: "absolute", inset: 0, overflow: "hidden" }}
    >
      <svg ref={svgRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
        {outlines.map((o, i) => (
          <g
            key={o.layer.id}
            ref={(el) => { polyRefs.current[i] = el; }}
            data-testid="agent-preview-outline"
            data-layer-id={o.layer.id}
            style={{ display: "none" }}
          >
            <polygon className="agent-preview-outline-under" fill="none" />
            <polygon className="agent-preview-outline" fill="none" />
          </g>
        ))}
      </svg>
      <span
        ref={labelRef}
        data-testid="agent-preview-label"
        className="agent-preview-label"
        style={{ position: "absolute", left: 0, top: 0, display: "none" }}
      >
        {client}
      </span>
    </div>
  );
}
