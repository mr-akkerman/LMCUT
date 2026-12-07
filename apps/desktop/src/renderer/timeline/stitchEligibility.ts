// What the Stitch / Unstitch toggle would do to the current selection
// (docs/features.md#stitches). Imperative and hook forms for the reason
// `linkEligibility.ts` gives: a command gate runs outside React, a rendered
// row needs a subscription.

import type { CompositionSummary } from "../ipc";
import { stitchSeams, stitchableRuns } from "../../shared/stitch";
import { useCompositionAnchorStore } from "../state/compositionAnchorStore";
import {
  compositionOrRoot,
  currentOpenComposition,
  useProjectStore,
} from "../state/projectStore";
import {
  currentSelection,
  layerIdsOf,
  useSelectedLayerIds,
} from "../state/selectionStore";

/// `stitch` / `unstitch` are the two live directions; `none` is disabled:
/// the selection holds no two clips end to start and no stitched clip.
export type StitchToggleState = "stitch" | "unstitch" | "none";

type StitchComposition = Pick<CompositionSummary, "tracks" | "links" | "fps_num" | "fps_den">;

/// Stitching wins while the selection still holds an unstitched pair, so
/// adding a third piece to a stitched two reads as "stitch", not "unstitch".
export function stitchToggleState(
  selected: ReadonlySet<string>,
  composition: StitchComposition | null | undefined,
): StitchToggleState {
  if (!composition || selected.size === 0) return "none";
  const fps = { num: composition.fps_num, den: composition.fps_den };
  const links = composition.links.map((l) => ({ id: l.id, members: l.layer_ids }));
  const seams = stitchSeams(composition.tracks, links, fps);
  const stitched = new Set(seams.map((s) => `${s.left}>${s.right}`));
  for (const run of stitchableRuns(composition.tracks, selected, fps)) {
    const ids = run.map((piece) => piece.id);
    if (ids.slice(1).some((id, i) => !stitched.has(`${ids[i]}>${id}`))) return "stitch";
  }
  return seams.some((s) => selected.has(s.left) || selected.has(s.right))
    ? "unstitch"
    : "none";
}

/// Imperative form, for `CommandDef.enabled` and the Timeline handler.
export function stitchToggleForSelection(): StitchToggleState {
  return stitchToggleState(layerIdsOf(currentSelection()), currentOpenComposition());
}

export function canToggleStitchSelection(): boolean {
  return stitchToggleForSelection() !== "none";
}

/// Subscription form: yields a string, so an unrelated project mutation
/// re-runs the predicate and bails out instead of re-rendering.
export const useStitchToggleState = (): StitchToggleState => {
  const selected = useSelectedLayerIds();
  const focusedId = useCompositionAnchorStore((s) => s.focusedId);
  return useProjectStore((s) =>
    stitchToggleState(selected, compositionOrRoot(s.summary, focusedId)),
  );
};
