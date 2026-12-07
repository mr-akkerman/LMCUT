// The live clip drag (move / trim-start / trim-end): the gesture's types, and
// the ARMED half of its state. `hooks/useLayerDrag.ts` is its only writer, and
// it publishes nothing until the gesture arms — so a subscriber that sees a
// drag is seeing one the user can see too.
//
// A module-level store for the reason `marqueeStore.ts` states: nothing at
// event rate may live in React state above a leaf, because one `useState` on
// the timeline root re-renders every lane, sub-lane and chip per pointermove.
//
// What this module does NOT own: the drag's rules. Snapping, the causality
// gates, the arm delay, the projection and the commit all stay in
// `hooks/useLayerDrag.ts`; this is where their result is published.

import { create } from "zustand";
import type { LayerParamsView } from "../ipc";
import { SPAWN_TRACK_ID, type PlacementValidity } from "./placement";
import {
  floorShiftAtZero,
  gridForLayerKind,
  shiftOnGrids,
  snapOnGrid,
  type RateLike,
  type ShiftMember,
} from "../grid";

export type DragKind = "move" | "trim-start" | "trim-end";

/// The gesture's subjects as the shared move arithmetic wants them
/// (`renderer/grid.ts`), so `moveLandings` reads no field the arithmetic does
/// not.
export function shiftMembersOf(
  subjects: readonly DragSubject[],
): ShiftMember[] {
  return subjects.map((subject) => ({
    id: subject.layerId,
    kind: subject.kind,
    tStartUs: subject.originalTStart,
    tEndUs: subject.originalTEnd,
  }));
}

/// Where a live move's subject set lands, on the gesture's own axis.
export interface MoveLandings {
  /// Each subject's landed span, keyed by layer id. Every subject is present.
  byLayerId: ReadonlyMap<string, { tStartUs: number; tEndUs: number }>;
  /// The anchor's landed head — the ONE number that positions the whole set,
  /// which is what both the commit and the strip's hint say out loud.
  anchorTStartUs: number;
}

/// `applyMoveLayer`'s three steps (`main/state/mutations/move.ts`), assembled
/// once for every surface that has to PROMISE its result: the projection the
/// lanes draw and hold the project to, and the drop strip's own ghost. The
/// mutation runs the same three on the other side of the commit, so a promise
/// computed any other way is one the project can never satisfy — see
/// `shiftOnGrids` for the two rules a hand-written copy gets wrong.
///
/// The anchor's REQUESTED head goes through its own lattice first, then the set
/// is floored at zero as one body (`floorShiftAtZero`, never per member), then
/// every member snaps on ITS lattice. `deltaUs` is the gesture's raw shift; the
/// landings are what the user is being shown.
export function moveLandings(
  drag: DragState,
  deltaUs: number,
  fps: RateLike,
): MoveLandings {
  const movers = shiftMembersOf(drag.subjects);
  const anchor = drag.subjects.find(
    (subject) => subject.layerId === drag.layerId,
  );
  const anchorGrid = gridForLayerKind(anchor?.kind ?? "VideoClip", fps);
  const requestedDeltaUs =
    snapOnGrid(drag.originalTStart + deltaUs, anchorGrid) - drag.originalTStart;
  const actualDeltaUs = floorShiftAtZero(movers, requestedDeltaUs);
  const byLayerId = shiftOnGrids(movers, actualDeltaUs, fps);
  return {
    byLayerId,
    // `buildDragSubjects` always carries the seed, so the fallback is reached
    // only when the summary has lost the layer the gesture names — the same
    // case its own fallback subject covers.
    anchorTStartUs:
      byLayerId.get(drag.layerId)?.tStartUs ??
      snapOnGrid(drag.originalTStart + actualDeltaUs, anchorGrid),
  };
}

/// One clip the gesture carries — a DESCRIPTION of it, never a mirror. The two
/// display fields are here because the drop strip draws a raise's ghost and has
/// no summary to look them up in; nothing else is carried, so a keyframe track
/// or an effect chain never rides a pointermove.
export interface DragSubject {
  layerId: string;
  trackId: string;
  originalTStart: number;
  originalTEnd: number;
  /// Picks the grid the subject snaps on (`gridForLayerKind`) and the type
  /// colour of the strip's ghost (`timelineLayerTheme`).
  kind: LayerParamsView["kind"];
  /// The clip's display name, resolved by `lib/layerName.ts` at pointerdown —
  /// the same string its own block shows.
  name: string;
}

export interface DragSeed {
  kind: DragKind;
  layerId: string;
  trackId: string;
  /// Originating track's kind. Not consulted when picking a drop target —
  /// tracks are kind-agnostic (`trackAcceptsForLayer` accepts any track).
  trackKind: string;
  startX: number;
  startY: number;
  originalTStart: number;
  originalTEnd: number;
  deltaUs: number;
  /// During cross-track drag, which track is the pointer currently over.
  overTrackId: string | null;
  /// Alt+body-drag duplicates the layer at the drop position. This is a fixed
  /// timeline gesture rather than a configurable keyboard shortcut.
  duplicate: boolean;
  /// Link escape remains available to trim gestures. Body-drag reserves Alt
  /// for duplicate, so ordinary moves continue to fan out across the link.
  escapeLink: boolean;
  /// Selection state before this pointerdown. An unselected clip body gets a
  /// short temporal arm delay so a selection click cannot become a move;
  /// selected clips and explicit trim handles respond immediately.
  wasSelectedAtPointerDown: boolean;
  /// The selection as it stood BEFORE this pointerdown's own click applied.
  /// A body move carries this set if it contains the seed. A duplicate's
  /// subject set reads it (`buildDragSubjects`): the whole link,
  /// unless the user had already narrowed the selection to some of its members
  /// — an `Alt`+click first. The selection is the escape, because `Alt` on the
  /// body already means duplicate and the click itself always Alt-selects.
  selectedAtPointerDown: ReadonlySet<string>;
}

export interface DragState extends DragSeed {
  /// An explicit multi-selection moves across lanes as one arrangement.
  selectionMove?: boolean;
  destinationByLayerId?: ReadonlyMap<string, string>;
  /// The composition whose axis the gesture is expressed on, stamped by
  /// `useLayerDrag` rather than carried on the seed — the block that mints a
  /// seed has no reason to know.
  ///
  /// LANDMINE: this store is module-level and outlives the Timeline, which
  /// remounts per composition (`EditingMode`'s `key`). A switch can land
  /// mid-gesture (an agent's `locate` needs no pointer), and the new Timeline
  /// renders against the old gesture before the old one's unmount ends it
  /// (`useLayerDrag`'s cleanup is a passive effect). Subscribers keyed on a
  /// layer or track id are safe, those being project-unique; a subscriber that
  /// asks "is a drag happening" must ask "is one on MY composition happening"
  /// against this field, or for that render it arms the drop strip and seeks
  /// the trim monitor on a grid that is not its own.
  compositionId: string | null;
  subjects: DragSubject[];
  validity: PlacementValidity;
  conflictingLayerIds: string[];
  /// Subjects on lanes the display filter hides. A move fans out to them with
  /// nothing on screen to show it, so the dragged member's ghost carries this
  /// count as a badge for the duration of the gesture.
  hiddenSubjectCount: number;
}

interface LayerDragStore {
  /// The ARMED gesture, or null. A gesture still inside its temporal arm delay,
  /// or one that has not yet caused a frame or track change, is not here —
  /// `useLayerDrag` holds that in a ref, where it cannot render anything.
  drag: DragState | null;
  begin: (state: DragState) => void;
  publish: (state: DragState) => void;
  end: () => void;
}

/// Whether a pointermove produced any change worth re-rendering for. Only these
/// four fields move within a gesture — everything else in `DragState` comes
/// from the seed or from `buildDragSubjects` and is fixed once — and `subjects`
/// identity stands in for all of it, being minted once per gesture.
function sameDragValue(a: DragState, b: DragState): boolean {
  if (
    a.subjects !== b.subjects ||
    a.deltaUs !== b.deltaUs ||
    a.overTrackId !== b.overTrackId ||
    a.validity !== b.validity ||
    a.conflictingLayerIds.length !== b.conflictingLayerIds.length
  ) {
    return false;
  }
  for (let i = 0; i < a.conflictingLayerIds.length; i += 1) {
    if (a.conflictingLayerIds[i] !== b.conflictingLayerIds[i]) return false;
  }
  return true;
}

export const useLayerDragStore = create<LayerDragStore>((set) => ({
  drag: null,
  /// The gesture arms: this is the first frame anything is drawn for it.
  begin: (drag) => set({ drag }),
  /// Every subsequent pointermove. Guarded on VALUE, not identity, the way
  /// `setMarqueeBox` is: `useLayerDrag` rebuilds the state object per event, so
  /// a pointer that wiggled inside one frame would otherwise wake every
  /// subscriber with nothing to show them.
  publish: (drag) =>
    set((s) => (s.drag !== null && sameDragValue(s.drag, drag) ? s : { drag })),
  /// Release, Escape, or a gesture whose Timeline went away. Safe to call on
  /// a gesture that never armed; that is a no-op, not a write.
  end: () => set((s) => (s.drag === null ? s : { drag: null })),
}));

// ---- Subscribers ----
//
// Profiling note — what a pointermove wakes, and why the hooks are shaped the
// way they are. Each one is GATED on the caller's own id and then hands back
// `s.drag` itself, a reference this module never rebuilds mid-event; callers
// the event does not concern read a `null` that never changes. So one
// pointermove re-renders exactly:
//
//   - every `LayerBlock` the drag carries (`useLayerDragFor`) — the delta IS
//     their geometry, so they have to;
//   - the lanes holding those blocks, the lane under the pointer, and the lane
//     the pointer just left (`useLayerDragForTrack`) — the last of those
//     renders once more, to drop the chrome it was drawing, and then goes quiet;
//   - the drop strip, but only while the pointer is over it, and then only if
//     the clip head moves — a raise takes a landing, so the head does move and
//     the strip renders at the rate its ghost and hint slide.
//
// Every other lane, block, chip and sub-lane sees an unchanged `null` and does
// not render. `Timeline.tsx` subscribes only to booleans and to `subjects`,
// none of which a pointermove can change — which is the point: a `useState` up
// there would re-render all of the above regardless of what these return.

/// Whether a lane is one this gesture concerns. A lane the pointer merely
/// passed over stops matching the moment it leaves, which is what limits the
/// per-event render set to "changed lanes" rather than "all lanes".
function laneParticipates(drag: DragState, trackId: string): boolean {
  if (drag.overTrackId === trackId) return true;
  if (drag.destinationByLayerId && [...drag.destinationByLayerId.values()].includes(trackId)) return true;
  return drag.subjects.some((subject) => subject.trackId === trackId);
}

/// The timeline root's own read: the grabbing cursor while a clip drag on THIS
/// composition is live. Flips twice per gesture, so it costs the root two
/// renders in total. Composition-gated for the reason on
/// `DragState.compositionId`.
export const useIsLayerDragging = (compositionId: string | null): boolean =>
  useLayerDragStore((s) => s.drag !== null && s.drag.compositionId === compositionId);

/// The live gesture as one lane sees it, or null when this lane has nothing to
/// draw for it. Trims are excluded deliberately: nothing a lane renders is
/// derived from a trim (`TrackLane` guards every use on `kind === "move"`), and
/// the trimmed clip's own block subscribes for itself.
export const useLayerDragForTrack = (trackId: string): DragState | null =>
  useLayerDragStore((s) =>
    s.drag !== null && s.drag.kind === "move" && laneParticipates(s.drag, trackId)
      ? s.drag
      : null,
  );

/// The live gesture as one clip sees it, or null when the drag does not carry
/// this layer. A block that is not a subject reads the same `null` all gesture
/// and never re-renders.
export const useLayerDragFor = (layerId: string): DragState | null =>
  useLayerDragStore((s) =>
    s.drag !== null &&
    s.drag.subjects.some((subject) => subject.layerId === layerId)
      ? s.drag
      : null,
  );

/// The subject set of a live MOVE, or null. Atomic on purpose: `subjects` is
/// minted once per gesture and every `{ ...state, … }` downstream preserves its
/// identity, so this reference survives the whole drag. `useLayerDrag`'s
/// `dragLayerById` memo hangs off that identity — rebuild `subjects` per event
/// and every lane re-renders again.
export const useLayerMoveDragSubjects = (): DragSubject[] | null =>
  useLayerDragStore((s) =>
    s.drag !== null && s.drag.kind === "move" ? s.drag.subjects : null,
  );

/// Whether a body-move gesture on THIS composition is live. The drop strip arms
/// on it — the row shows itself only while something could be released on it.
export const useIsLayerMoveDragging = (compositionId: string | null): boolean =>
  useLayerDragStore(
    (s) => s.drag?.kind === "move" && s.drag.compositionId === compositionId,
  );

/// The live gesture while the drop strip is its resolved destination — null
/// otherwise, which is also the strip's answer to "is a clip drag over me".
/// Gated so a drag that never reaches the strip does not re-render it.
///
/// The whole state rather than a head, because the strip DRAWS this drop: a
/// raise's preview belongs to the strip and to no lane (`previewTrackId`), so
/// the row needs every subject's landing and the verdict on them, and it puts
/// them through `moveLandings` — the projection's own arithmetic — rather than
/// being handed a number computed some other way.
///
/// The composition gate is what makes those landings this composition's µs: they
/// are on the DRAG's axis (`DragState.compositionId`).
export const useLayerDragForStrip = (
  compositionId: string | null,
): DragState | null =>
  useLayerDragStore((s) =>
    s.drag !== null &&
    s.drag.kind === "move" &&
    s.drag.compositionId === compositionId &&
    s.drag.overTrackId === SPAWN_TRACK_ID
      ? s.drag
      : null,
  );
