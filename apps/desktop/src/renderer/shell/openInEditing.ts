// "Open in Editing" (ADR 0169 § What each mode shows): Screening's player
// holds the root, so a place it cannot open — a Group's timeline, a clip to
// select — is Editing's. A brief card, a tack row, an Activity row and a
// change row offer the way there;
// pressing it is navigation, never an edit, so Screening's no-edit rule
// (`commandAvailable`) does not grey it.
//
// One navigation serves every way into Editing at a place: an `lmcut://` link
// opened from the operating system (`pointerLinks/showPointerPlace.ts`), a
// brief card, a tack row and an Activity row go through `showInEditing`; a
// change row goes through
// Locate (`agent/locate.ts`), the Changes tab's own way to its object in
// Editing, after opening a Group the change sits in through the instance the
// player is in, as a brief card does. Each checks the place first and switches
// the mode only when the place is there, so a press on a place gone since
// moves nothing.

import type { AgentActivity, TackView } from "../../shared/agent-activity";
import type { BriefView } from "../../shared/brief";
import type { Change } from "../../shared/review";
import { locate, locateTarget } from "../agent/locate";
import { snapFrameFloor } from "../frames";
import type { ProjectSummary } from "../ipc";
import { groupInstances, placeOnInstance } from "../render/groupInstances";
import {
  isInstancePath,
  markCompositionFocusChosen,
  openComposition,
  openCompositionAt,
  type CompositionCrumb,
} from "../state/compositionAnchorStore";
import { jumpToLayer, selectLayer } from "../state/navigation";
import { seekLocalUs } from "../state/playheadProjection";
import { playheadTimeUs } from "../state/playheadStore";
import { useProjectStore, type ProjectStoreState } from "../state/projectStore";
import { setShellMode, useShell } from "./shellStore";

/** How Editing enters a place's composition: through a whole instance path
 *  (root excluded, `openCompositionAt`), through one Group layer with the
 *  outer levels resolved as `openComposition` resolves them, or by id (null:
 *  the composition as it is anchored now, else the shortest path). */
type Via = { path: readonly CompositionCrumb[] } | { layer: string } | null;

/** A place Editing shows:
 *  - `clip`: the clip selected on its composition's timeline, the playhead at
 *    its start, as a search hit shows it;
 *  - `moment`: a time on a composition's own clock, its timeline opened
 *    `via` the placement that puts it in the film, and `select`, a clip on
 *    that composition, selected there. */
type EditingPlace =
  | { kind: "clip"; layer_id: string; via: { path: readonly CompositionCrumb[] } | null }
  | { kind: "moment"; composition_id: string; t_us: number; via: Via; select?: string };

type PlaceIndex = Pick<
  ProjectStoreState,
  "summary" | "layerById" | "compositionIdByLayerId" | "compositionIdByTrackId"
>;

/** Whether `place` exists in the project `index` describes. Pure. */
function editingPlaceExists(place: EditingPlace, index: PlaceIndex): boolean {
  const { summary } = index;
  if (!summary) return false;
  if (place.kind === "clip") {
    // Everything `jumpToLayer` needs: the layer, and the composition its
    // timeline opens on, through the path chosen for it.
    const compositionId = index.compositionIdByLayerId.get(place.layer_id);
    if (!index.layerById.has(place.layer_id) || compositionId === undefined || !summary.compositions[compositionId]) return false;
    return place.via === null || isInstancePath(index, compositionId, place.via.path);
  }
  if (!summary.compositions[place.composition_id]) return false;
  if (place.select !== undefined && index.compositionIdByLayerId.get(place.select) !== place.composition_id) return false;
  if (place.via === null) return true;
  if ("path" in place.via) return isInstancePath(index, place.composition_id, place.via.path);
  const via = index.layerById.get(place.via.layer);
  return via?.params.kind === "CompositionRef" && via.params.composition_id === place.composition_id;
}

/** Switch to Editing and show `place` there. False, moving nothing and
 *  leaving the mode, when the place is not in the project; false too when the
 *  navigation was refused. */
export function showInEditing(place: EditingPlace): boolean {
  const index = useProjectStore.getState();
  if (!editingPlaceExists(place, index)) return false;
  return enterEditing(() => {
    if (place.kind === "clip") return jumpToLayer(place.layer_id, place.via?.path);
    const comp = index.summary!.compositions[place.composition_id]!;
    const via = place.via;
    const opened = via !== null && "path" in via
      ? openCompositionAt(comp.id, via.path)
      : openComposition(comp.id, via?.layer ?? null);
    if (!opened) return false;
    seekLocalUs(comp.id, snapFrameFloor(place.t_us, comp.fps_num, comp.fps_den));
    // After the open: entering another composition clears the selection.
    return place.select === undefined || selectLayer(place.select);
  });
}

/** Switch to Editing and run `go` there, returning what it returns. It runs
 *  at once, before Editing mounts: the stores it writes are what Editing
 *  mounts on, and the navigation keeps the session's first restore from
 *  re-applying the stored focus over it (`markCompositionFocusChosen`). A
 *  refused `go` puts the mode and that mark back, so a place found gone only
 *  at the press moves nothing, the mode included. */
function enterEditing(go: () => boolean): boolean {
  const mode = useShell.getState().doc.mode;
  // Editing has not mounted, and its first restore is still to come.
  const unmark = mode !== "editing" ? markCompositionFocusChosen() : null;
  setShellMode("editing");
  if (go()) return true;
  unmark?.();
  setShellMode(mode);
  return false;
}

/** The instance path to open `compositionId` through, as the film shows it on
 *  the root. Among the playing instances whose window shows `place` on the
 *  composition's clock (`placeOnInstance`; null for an item with no time),
 *  the one whose window holds root time `atUs` — where a press on a lane mark
 *  seeked — else the first; with no instance showing it, the one at `atUs`,
 *  else the first. Null for the root and for a composition no instance plays
 *  (opened by id). Pure. */
function instancePath(
  summary: ProjectSummary,
  compositionId: string,
  place: { t_us: number; end_t_us: number | null } | null,
  atUs: number,
): readonly CompositionCrumb[] | null {
  if (compositionId === summary.root_id) return null;
  const all = groupInstances(summary, summary.root_id, compositionId);
  const shown = place === null ? all : all.filter((i) => placeOnInstance(i.frame, place.t_us, place.end_t_us) !== null);
  const pool = shown.length > 0 ? shown : all;
  const at = pool.find((i) => atUs >= i.frame.windowStartUs && atUs < i.frame.windowEndUs) ?? pool[0];
  return at?.path ?? null;
}

const viaPath = (path: readonly CompositionCrumb[] | null) => (path === null ? null : { path });

/** Where Editing shows brief `brief`, or null for a lost place: a clip brief
 *  selects its clip; any other opens the composition its place stands on now
 *  at its start. Either opens a Group through the instance `instancePath`
 *  picks for the film at root time `atUs`. Pure. */
export function briefEditingPlace(
  brief: Pick<BriefView, "place" | "placed" | "composition_id" | "t_us" | "end_t_us">,
  index: PlaceIndex,
  atUs: number,
): EditingPlace | null {
  const { summary } = index;
  if (!summary || !brief.placed) return null;
  let place: EditingPlace | null = null;
  if (brief.place.kind === "clip") {
    const layer = index.layerById.get(brief.place.layer_id);
    const compositionId = index.compositionIdByLayerId.get(brief.place.layer_id);
    if (layer === undefined || compositionId === undefined) return null;
    const span = { t_us: layer.t_start_us, end_t_us: layer.t_end_us };
    place = { kind: "clip", layer_id: layer.id, via: viaPath(instancePath(summary, compositionId, span, atUs)) };
  } else if (brief.composition_id !== null && brief.t_us !== null) {
    if (!summary.compositions[brief.composition_id]) return null;
    const span = { t_us: brief.t_us, end_t_us: brief.end_t_us };
    place = {
      kind: "moment",
      composition_id: brief.composition_id,
      t_us: brief.t_us,
      via: viaPath(instancePath(summary, brief.composition_id, span, atUs)),
    };
  }
  return place !== null && editingPlaceExists(place, index) ? place : null;
}

/** A brief card's Open in Editing. False, moving nothing, for a lost place. */
export function openBriefInEditing(
  brief: Pick<BriefView, "place" | "placed" | "composition_id" | "t_us" | "end_t_us">,
): boolean {
  const place = briefEditingPlace(brief, useProjectStore.getState(), playheadTimeUs());
  return place !== null && showInEditing(place);
}

/** Where Editing shows tack `tack`, or null once its composition is gone: its
 *  start on its composition, a Group's entered through the instance
 *  `instancePath` picks for the film at root time `atUs`, with the clip it
 *  follows selected while that clip stands on the same composition. Pure. */
export function tackEditingPlace(
  tack: Pick<TackView, "composition_id" | "t_us" | "end_t_us" | "follows">,
  index: PlaceIndex,
  atUs: number,
): EditingPlace | null {
  const { summary } = index;
  if (!summary || tack.composition_id === null || tack.t_us === null) return null;
  if (!summary.compositions[tack.composition_id]) return null;
  const followed = tack.follows?.layer_id;
  const span = { t_us: tack.t_us, end_t_us: tack.end_t_us };
  const place: EditingPlace = {
    kind: "moment",
    composition_id: tack.composition_id,
    t_us: tack.t_us,
    via: viaPath(instancePath(summary, tack.composition_id, span, atUs)),
    ...(followed !== undefined && index.compositionIdByLayerId.get(followed) === tack.composition_id
      ? { select: followed }
      : {}),
  };
  return editingPlaceExists(place, index) ? place : null;
}

/** A tack row's Open in Editing. False, moving nothing, once it has no place. */
export function openTackInEditing(tack: Pick<TackView, "composition_id" | "t_us" | "end_t_us" | "follows">): boolean {
  const place = tackEditingPlace(tack, useProjectStore.getState(), playheadTimeUs());
  return place !== null && showInEditing(place);
}

/** Where Editing shows an Activity row's call, or null when it touched
 *  nothing Editing can open: the first clip of its `affected` that still
 *  exists, selected; else the first composition that still exists, at its
 *  start. A track, a marker, a media file or a transition alone names no
 *  place of its own here; the Changes tab lists the call's edits with theirs.
 *  A Group is entered as a brief's is. Pure. */
export function activityEditingPlace(
  activity: Pick<AgentActivity, "affected">,
  index: PlaceIndex,
  atUs: number,
): EditingPlace | null {
  const { summary } = index;
  if (!summary) return null;
  for (const ref of activity.affected) {
    if (ref.kind !== "Layer") continue;
    const layer = index.layerById.get(ref.id);
    const compositionId = index.compositionIdByLayerId.get(ref.id);
    if (layer === undefined || compositionId === undefined) continue;
    const span = { t_us: layer.t_start_us, end_t_us: layer.t_end_us };
    const place: EditingPlace = { kind: "clip", layer_id: layer.id, via: viaPath(instancePath(summary, compositionId, span, atUs)) };
    if (editingPlaceExists(place, index)) return place;
  }
  for (const ref of activity.affected) {
    if (ref.kind !== "Composition" || !summary.compositions[ref.id]) continue;
    const place: EditingPlace = { kind: "moment", composition_id: ref.id, t_us: 0, via: viaPath(instancePath(summary, ref.id, null, atUs)) };
    if (editingPlaceExists(place, index)) return place;
  }
  return null;
}

/** An Activity row's Open in Editing. False, moving nothing, when the call
 *  left nothing Editing can open. */
export function openActivityInEditing(activity: Pick<AgentActivity, "affected">): boolean {
  const place = activityEditingPlace(activity, useProjectStore.getState(), playheadTimeUs());
  return place !== null && showInEditing(place);
}

/** Where a change row's Open in Editing enters a Group before Locate runs:
 *  the composition Locate's target stands on and the instance path to it,
 *  picked as a brief's is from the change's footprint there (its clip's span
 *  when it has none). Null when Locate has no target; `path` null when the
 *  target is on the root or in a composition no instance plays. Pure. */
export function changeEditingEntry(
  change: Change,
  index: PlaceIndex,
  atUs: number,
): { composition_id: string; path: readonly CompositionCrumb[] | null } | null {
  const { summary } = index;
  const target = locateTarget({ kind: "change", change }, index);
  if (!summary || target === null) return null;
  const compositionId =
    target.kind === "layer" ? index.compositionIdByLayerId.get(target.layer_id)
    : target.kind === "track" ? index.compositionIdByTrackId.get(target.track_id)
    : target.composition_id;
  if (compositionId === undefined) return null;
  const ranges = change.ranges.length ? change.ranges : change.before_ranges ?? [];
  const range = ranges.find((r) => r.composition_id === compositionId);
  const layer = target.kind === "layer" ? index.layerById.get(target.layer_id) : undefined;
  const span = range ? { t_us: range.t_start_us, end_t_us: range.t_end_us }
    : layer ? { t_us: layer.t_start_us, end_t_us: layer.t_end_us }
    : null;
  return { composition_id: compositionId, path: instancePath(summary, compositionId, span, atUs) };
}

/** A change row's Open in Editing: Locate's target, in Editing, a Group's
 *  entered through the instance the player is in. False, moving nothing,
 *  when the change has no place left in the project; false too when the
 *  navigation, run at once, was refused. */
export function openChangeInEditing(change: Change): boolean {
  const entry = changeEditingEntry(change, useProjectStore.getState(), playheadTimeUs());
  if (entry === null) return false;
  return enterEditing(() => {
    // Locate opens a composition by id only when it is not the focused one,
    // so the instance it is entered through is set here first; a target that
    // is the composition itself needs nothing more.
    if (entry.path !== null) {
      if (!openCompositionAt(entry.composition_id, entry.path)) return false;
      if (locateTarget({ kind: "change", change }, useProjectStore.getState())?.kind === "composition") return true;
    }
    return locate({ kind: "change", change });
  });
}
