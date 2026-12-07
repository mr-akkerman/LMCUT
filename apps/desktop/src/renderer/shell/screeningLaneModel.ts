// What Screening's lane strip draws for the root (ADR 0169 § What each mode
// shows) and how a press on it maps to time. Pure; `ScreeningLanes.tsx` draws.
import { frameIndexFloor, lastFrameAnchorUs, snapFrameCeil, snapFrameFloor, timeUsAtFrame } from "../frames";
import type { CompositionSummary, LayerSummary, MarkerSummary, ProjectSummary, TrackRole, TrackSummary } from "../ipc";
import type { TackKind, TackView } from "../../shared/agent-activity";
import type { BriefView } from "../../shared/brief";
import type { ReviewRangeMark } from "../agent/reviewHighlight";
import { groupInstances, placeOnInstance } from "../render/groupInstances";
import { briefNumber } from "../preview/briefFrameMarks";
import { placedMarkers, type PlacedMarker } from "../timeline/rulerModel";

type Grid = Pick<CompositionSummary, "fps_num" | "fps_den" | "duration_us">;

/** A brief on the Briefs row, numbered by `briefNumber` as the player's pins
 *  and the brief column number it. `endUs` is null for a mark (frame, point).
 *  `instance` names the Group instance a brief inside a Group is drawn at
 *  (`GroupInstance.key`); null on the brief's own composition. */
export interface LaneBrief {
  brief: BriefView;
  n: number;
  startUs: number;
  endUs: number | null;
  instance: string | null;
}

/** An open tack on the Briefs row, at its own times on the row's composition
 *  or at one instance of the Group holding it (`instance`, as on `LaneBrief`). */
export interface LaneTack {
  tack: TackView;
  startUs: number;
  endUs: number | null;
  instance: string | null;
}

/** Where a place on `compositionId`'s clock is drawn on `rootId`'s: there at
 *  its own times, or at each playing instance of the Group holding it (ADR
 *  0165 § Places), cut to the instance's window and left out where the window
 *  leaves it out. Without a summary, the row's own places only. */
function placesOn(
  summary: ProjectSummary | null,
  rootId: string,
  compositionId: string,
  tUs: number,
  endUs: number | null,
): Array<{ startUs: number; endUs: number | null; instance: string | null }> {
  const end = endUs !== null && endUs > tUs ? endUs : null;
  if (compositionId === rootId) return [{ startUs: tUs, endUs: end, instance: null }];
  if (summary === null) return [];
  return groupInstances(summary, rootId, compositionId).flatMap((inst) => {
    const at = placeOnInstance(inst.frame, tUs, end);
    return at === null ? [] : [{ startUs: at.t_us, endUs: at.end_t_us, instance: inst.key }];
  });
}

/** The briefs drawn on `rootId`'s row: marks for frames and points, spans
 *  for ranges and clips; with a `summary`, a brief inside a Group once per
 *  instance. A lost place is not drawn: its times are a hint, not where the
 *  brief is (ADR 0165); its card says so. */
export function laneBriefs(briefs: readonly BriefView[], rootId: string, summary: ProjectSummary | null = null): LaneBrief[] {
  const out: LaneBrief[] = [];
  briefs.forEach((brief, i) => {
    if (!brief.placed || brief.composition_id === null || brief.t_us === null) return;
    for (const at of placesOn(summary, rootId, brief.composition_id, brief.t_us, brief.end_t_us)) {
      out.push({ brief, n: briefNumber(i), ...at });
    }
  });
  return out;
}

/** The root's markers the Markers row draws, read-only, by the rules every
 *  marker surface shares (`placedMarkers`). Only what the strip shows: a
 *  marker at or past `extentUs` has no place on it and is left out, and a
 *  range running past it ends there, so no mark sits at the right edge
 *  naming a time the strip does not reach. Editing's "show markers" toggle
 *  is not read: it sets how Editing's timeline shows (ADR 0169), and
 *  Screening has no other view of markers. */
export function laneMarkers(markers: readonly MarkerSummary[], extentUs: number): PlacedMarker<MarkerSummary>[] {
  return placedMarkers(markers)
    .filter((m) => m.startUs < extentUs)
    .map((m) => (m.endUs !== null && m.endUs > extentUs ? { ...m, endUs: extentUs } : m));
}

/** Drawing order of the tack kinds: later kinds paint over earlier ones where
 *  marks overlap. A question waits on the user, so it is never hidden. */
const TACK_PAINT_ORDER: Record<TackKind, number> = { note: 0, issue: 1, question: 2 };

/** The agent's open tacks drawn on `rootId`'s row, of every kind (ADR 0117):
 *  those placed there and, with a `summary`, those inside a Group at each of
 *  its instances. In drawing order: notes, then issues, then questions;
 *  creation order within a kind. Closed tacks and those whose composition is
 *  gone are listed in the Activity tab only. */
export function laneTacks(tacks: readonly TackView[], rootId: string, summary: ProjectSummary | null = null): LaneTack[] {
  const out: LaneTack[] = [];
  for (const tack of tacks) {
    if (tack.status !== "open" || tack.composition_id === null || tack.t_us === null) continue;
    for (const at of placesOn(summary, rootId, tack.composition_id, tack.t_us, tack.end_t_us)) out.push({ tack, ...at });
  }
  return out.sort((a, b) => TACK_PAINT_ORDER[a.tack.kind] - TACK_PAINT_ORDER[b.tack.kind]);
}

/** The track the Edit row compresses: the root's A roll, the reserved track
 *  the film's main picture sits on. While the A roll holds no clip, the
 *  lowest video track that does: the film's picture is somewhere. */
export function mainTrack(root: Pick<CompositionSummary, "tracks">): TrackSummary | null {
  return (
    root.tracks.find((t) => t.role === "a-roll" && t.layers.length > 0) ??
    root.tracks.find((t) => t.kind === "Video" && t.enabled && t.role !== "caption" && t.layers.length > 0) ??
    null
  );
}

/** A clip on the Film or Audio row, with the role of the track it sits on. */
export interface LaneLayer {
  layer: LayerSummary;
  role: TrackRole | null;
}

/** The Film row's clips: the main track's, then every other enabled video
 *  track's over them (the B roll, cutaways), as the picture shows them.
 *  Captions are words, not picture: they stay off the row. */
export function filmLayers(root: Pick<CompositionSummary, "tracks">): LaneLayer[] {
  const main = mainTrack(root);
  if (main === null) return [];
  const out: LaneLayer[] = main.layers.map((layer) => ({ layer, role: main.role }));
  for (const track of root.tracks) {
    if (track === main || track.kind !== "Video" || track.role === "caption" || !track.enabled) continue;
    for (const layer of track.layers) out.push({ layer, role: track.role });
  }
  return out;
}

/** The Audio row's clips: every enabled audio track's, in track order. */
export function audioLayers(root: Pick<CompositionSummary, "tracks">): LaneLayer[] {
  const out: LaneLayer[] = [];
  for (const track of root.tracks) {
    if (track.kind !== "Audio" || !track.enabled) continue;
    for (const layer of track.layers) out.push({ layer, role: track.role });
  }
  return out;
}

/** Room left after the last removal footprint past the film's end, as a
 *  fraction of its time. */
const BEYOND_END_PAD = 0.02;

/** The strip's time scale: the film, stretched past its end when a removal's
 *  baseline footprint lies there (a ripple shortened the film), so where it
 *  was is still on the strip. */
export function laneExtentUs(durationUs: number, changes: readonly Pick<ReviewRangeMark, "tEndUs" | "historical">[]): number {
  const end = changes.reduce((e, c) => (c.historical ? Math.max(e, c.tEndUs) : e), durationUs);
  return end > durationUs ? Math.round(end * (1 + BEYOND_END_PAD)) : durationUs;
}

/** `tUs` as a fraction of the strip, clamped to it. */
export function laneFraction(tUs: number, extentUs: number): number {
  if (!(extentUs > 0)) return 0;
  return Math.min(1, Math.max(0, tUs / extentUs));
}

/** The time under strip x `x` (px from its left edge) of a strip `widthPx` wide. */
export function laneTimeAt(x: number, widthPx: number, extentUs: number): number {
  if (!(widthPx > 0) || !(extentUs > 0)) return 0;
  return (Math.min(widthPx, Math.max(0, x)) / widthPx) * extentUs;
}

/** Pointer travel under which a press on the rows is a click, not a range. */
export const LANE_DRAG_SLOP_PX = 3;

/** A change bar narrower than this takes the press from a little around it:
 *  a wider one is target enough, and the rows around it stay free for a drag. */
export const LANE_NARROW_CHANGE_PX = 8;

/** The frame a seek to `tUs` lands on: the frame holding it, inside the film. */
export function laneSeekUs(tUs: number, grid: Grid): number {
  const last = lastFrameAnchorUs(grid.duration_us, grid.fps_num, grid.fps_den);
  return Math.min(last, snapFrameFloor(Math.max(0, tUs), grid.fps_num, grid.fps_den));
}

/** The range a drag between `aUs` and `bUs` selects, in either direction:
 *  whole frames covering both ends, at least one frame, inside the film.
 *  Null for a film with no frame. */
export function laneRange(aUs: number, bUs: number, grid: Grid): { t_us: number; end_t_us: number } | null {
  const { fps_num: num, fps_den: den, duration_us: duration } = grid;
  if (!(duration > 0) || num <= 0 || den <= 0) return null;
  const t = laneSeekUs(Math.min(aUs, bUs), grid);
  const ceil = snapFrameCeil(Math.min(duration, Math.max(0, Math.max(aUs, bUs))), num, den);
  const end = Math.min(duration, Math.max(ceil, timeUsAtFrame(frameIndexFloor(t, num, den) + 1, num, den)));
  return end > t ? { t_us: t, end_t_us: end } : null;
}

/** The range after I (`end: "in"`) or O (`"out"`) at `tUs`: that end moves to
 *  the frame holding `tUs`, with the out end covering it, and the other end
 *  is kept while the two still bound a range. Otherwise the range is that one
 *  frame: an end marked past the other drops it rather than inventing a
 *  boundary, as the timeline's in/out points do (`state/rangeStore.ts`). */
export function laneMark(
  held: { t_us: number; end_t_us: number } | null,
  end: "in" | "out",
  tUs: number,
  grid: Grid,
): { t_us: number; end_t_us: number } | null {
  const frame = laneRange(tUs, tUs, grid);
  if (frame === null || held === null) return frame;
  if (end === "in") return held.end_t_us > frame.t_us ? { t_us: frame.t_us, end_t_us: held.end_t_us } : frame;
  return held.t_us < frame.end_t_us ? { t_us: held.t_us, end_t_us: frame.end_t_us } : frame;
}
