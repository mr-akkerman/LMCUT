// The new-brief popover's anchors (ADR 0165 places): which of Frame, Point,
// Range and Clip the session state can fill, the place each one writes and
// the `lmcut://` pointer each one copies (ADR 0168). Pure: the popover
// (`BriefComposer.tsx`) reads the stores and hands their values in.
import { formatTimecode, snapFrameFloor } from "../frames";
import type { CompositionSummary, LayerSummary, ProjectSummary } from "../ipc";
import type { PointerTarget } from "../commands/pointerCommands";
import type { PendingPoint } from "../state/briefAnchorStore";
import type { ScreeningRange } from "../state/screeningRangeStore";
import { pointerFraction } from "../../shared/pointer";
import type { BriefPlaceInput } from "../../shared/brief";

export const BRIEF_ANCHOR_KINDS = ["frame", "point", "range", "clip"] as const;
export type BriefAnchorKind = (typeof BRIEF_ANCHOR_KINDS)[number];

/** What a new brief can be placed at right now. `playheadUs` is root time. */
export interface BriefAnchorSources {
  summary: ProjectSummary | null;
  playheadUs: number;
  pending: PendingPoint | null;
  range: ScreeningRange | null;
  /** The primary selected clip (Editing's selection); Screening's lane strip
   *  selects none. */
  clipLayerId: string | null;
}

function findLayer(summary: ProjectSummary, layerId: string): { layer: LayerSummary; comp: CompositionSummary } | null {
  for (const comp of Object.values(summary.compositions)) {
    for (const track of comp.tracks) {
      for (const layer of track.layers) {
        if (layer.id === layerId) return { layer, comp };
      }
    }
  }
  return null;
}

/** The place `kind` writes, or null when the session holds nothing for it.
 *  Frame, point and range are on the root, which Screening shows. */
export function anchorPlace(kind: BriefAnchorKind, s: BriefAnchorSources): BriefPlaceInput | null {
  const summary = s.summary;
  if (!summary) return null;
  switch (kind) {
    case "frame": {
      const root = summary.compositions[summary.root_id];
      if (!root) return null;
      return { kind: "frame", composition_id: root.id, t_us: snapFrameFloor(Math.max(0, s.playheadUs), root.fps_num, root.fps_den) };
    }
    case "point": {
      const p = s.pending;
      if (!p || !summary.compositions[p.composition_id]) return null;
      return { kind: "point", composition_id: p.composition_id, t_us: p.t_us, x: pointerFraction(p.x), y: pointerFraction(p.y) };
    }
    case "range": {
      const r = s.range;
      if (!r || !summary.compositions[r.composition_id] || !(r.end_t_us > r.t_us)) return null;
      return { kind: "range", composition_id: r.composition_id, t_us: r.t_us, end_t_us: r.end_t_us };
    }
    case "clip": {
      const found = s.clipLayerId === null ? null : findLayer(summary, s.clipLayerId);
      return found ? { kind: "clip", composition_id: found.comp.id, layer_id: found.layer.id } : null;
    }
  }
}

/** The anchor the popover opens on: the range the user just dragged, else
 *  the point they just set, else the frame on screen. Never Clip: a clip
 *  selected in Editing is rarely what a press in Screening is about. */
export function defaultAnchorKind(s: BriefAnchorSources): BriefAnchorKind {
  if (anchorPlace("range", s) !== null) return "range";
  if (anchorPlace("point", s) !== null) return "point";
  return "frame";
}

/** The clipboard target for a place: the pointer names the place by ids, the
 *  description its kind and timecodes (`pointerCommands.ts`). */
export function placePointerTarget(place: BriefPlaceInput, summary: ProjectSummary): PointerTarget | null {
  const project_id = summary.project_id;
  if (place.kind === "clip") {
    const found = findLayer(summary, place.layer_id);
    if (!found) return null;
    const { layer, comp } = found;
    return {
      pointer: { project_id, kind: "clip", layer_id: layer.id },
      descriptionKey: "pointer_line.clip",
      values: { start: tc(layer.t_start_us, comp), end: tc(layer.t_end_us, comp) },
    };
  }
  const comp = summary.compositions[place.composition_id];
  if (!comp) return null;
  switch (place.kind) {
    case "frame":
      return {
        pointer: { project_id, kind: "frame", composition_id: comp.id, t_us: place.t_us, placement: null },
        descriptionKey: "pointer_line.frame",
        values: { at: tc(place.t_us, comp) },
      };
    case "point":
      return {
        pointer: { project_id, kind: "point", composition_id: comp.id, t_us: place.t_us, x: place.x, y: place.y, placement: null },
        descriptionKey: "pointer_line.point",
        values: { at: tc(place.t_us, comp) },
      };
    case "range":
      return {
        pointer: { project_id, kind: "range", composition_id: comp.id, t_us: place.t_us, end_t_us: place.end_t_us, placement: null },
        descriptionKey: "pointer_line.range",
        values: { start: tc(place.t_us, comp), end: tc(place.end_t_us, comp) },
      };
  }
}

function tc(us: number, comp: Pick<CompositionSummary, "fps_num" | "fps_den">): string {
  return formatTimecode(us, comp.fps_num, comp.fps_den);
}
