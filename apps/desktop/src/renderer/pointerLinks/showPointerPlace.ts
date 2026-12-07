// Shows the place an `lmcut://` link names in the open project (ADR 0168
// § Opening a pointer from the operating system), through the navigation the
// app's own surfaces use: a brief as a press on its lane mark does, a moment
// on the film's clock as a ruler press does, and a clip or a moment on a
// Group's clock as a brief card's "Open in Editing" does
// (`shell/openInEditing.ts`). It moves the view only: the playhead, the
// selection, the open timeline and the mode, never the project.

import type { Pointer } from "../../shared/pointer";
import type { BriefView } from "../../shared/brief";
import { jumpToTimeUs, seekToClamped } from "../state/navigation";
import { useProjectStore } from "../state/projectStore";
import { revealBrief } from "../state/briefSelectionStore";
import { setScreeningRange } from "../state/screeningRangeStore";
import { seekTargetUs } from "../shell/briefColumnModel";
import { laneRange, laneSeekUs } from "../shell/screeningLaneModel";
import { showInEditing } from "../shell/openInEditing";
import { setShellMode, useShell } from "../shell/shellStore";

export interface ShowPlaceDeps {
  /** The open project's briefs as main resolves them now. */
  briefs: () => Promise<readonly BriefView[]>;
}

/** Show `p` in the project on screen. False when the project on screen is not
 *  the pointer's or the place is gone from it; nothing moves then. */
export async function showPointerPlace(p: Pointer, deps: ShowPlaceDeps): Promise<boolean> {
  const summary = useProjectStore.getState().summary;
  if (!summary || summary.project_id !== p.project_id) return false;
  const root = summary.compositions[summary.root_id];
  if (!root) return false;

  // A clip is a thing to edit: Editing shows it on its timeline.
  if (p.kind === "clip") return showInEditing({ kind: "clip", layer_id: p.layer_id, via: null });

  if (p.kind === "brief") {
    const brief = (await deps.briefs()).find((b) => b.id === p.brief_id);
    // The list was read across an await: the project may have changed.
    if (!brief || useProjectStore.getState().summary?.project_id !== p.project_id) return false;
    // Briefs live in Screening; the column selects and scrolls to the card,
    // the player goes to its place as a press on its mark does.
    setShellMode("screening");
    revealBrief(brief.id);
    const tUs = seekTargetUs(brief, root.id);
    if (tUs !== null) seekToClamped(laneSeekUs(tUs, root));
    return true;
  }

  const comp = summary.compositions[p.composition_id];
  if (!comp) return false;
  if (comp.id === root.id && p.placement === null) {
    // The film's own clock, which both modes show: the mode stays.
    const tUs = laneSeekUs(p.t_us, root);
    jumpToTimeUs(tUs);
    if (p.kind === "range" && useShell.getState().doc.mode === "screening") {
      const range = laneRange(p.t_us, Math.max(p.t_us, p.end_t_us - 1), root);
      if (range) setScreeningRange({ composition_id: root.id, ...range });
    }
    return true;
  }

  // A Group's own clock: only Editing shows it, through the placement the
  // pointer names (or the shortest path from the root when it names none).
  return showInEditing({
    kind: "moment",
    composition_id: comp.id,
    t_us: p.t_us,
    via: p.placement === null ? null : { layer: p.placement },
  });
}
