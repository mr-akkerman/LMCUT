// Copy for the agent (ADR 0168): the one clipboard line naming a clip, the
// marked range, the frame under the playhead or a brief by ids. The pointer
// itself is `shared/pointer.ts`'s; this module picks the target from the
// stores and writes the description in front of it.
//
// Self-contained commands (`appCommands.ts`): each reads the stores it needs
// at the moment it runs, so the menus that show these rows lend them nothing.

import i18n from "../i18n";
import { formatTimecode, snapFrameFloor } from "../frames";
import type { CompositionSummary, LayerSummary, ProjectSummary } from "../ipc";
import { writePointer, type Pointer } from "../../shared/pointer";
import type { BriefView } from "../../shared/brief";
import { pathToComposition, previewRenderTargetId } from "../state/compositionAnchorStore";
import { previewClockUs } from "../state/playheadProjection";
import { useProjectStore } from "../state/projectStore";
import { rangeInUs, rangeOutUs } from "../state/rangeStore";
import { currentSelection, primaryLayerIdOf } from "../state/selectionStore";
import { selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { screeningRange } from "../state/screeningRangeStore";
import { anchorPlace, placePointerTarget } from "../shell/briefComposerModel";
import { useShell } from "../shell/shellStore";

/// A place to copy: the pointer, and the description key with its timecodes.
/// The description holds the kind and timecodes only, never a label or other
/// content, so the line leaks no more than the pointer (ADR 0168 § Clipboard).
export interface PointerTarget {
  pointer: Pointer;
  descriptionKey: string;
  values: Record<string, string>;
}

type Translate = (key: string, values: Record<string, string>) => string;

/// The clipboard line: `<description> · <pointer>`. Throws `writePointer`'s
/// `RangeError` on a place the format cannot hold.
export function pointerLine(
  target: PointerTarget,
  t: Translate = (key, values) => i18n.t(key, values),
): string {
  const pointer = writePointer(target.pointer);
  return `${t(target.descriptionKey, target.values)} · ${pointer}`;
}

function tc(us: number, comp: Pick<CompositionSummary, "fps_num" | "fps_den">): string {
  return formatTimecode(us, comp.fps_num, comp.fps_den);
}

function findLayer(
  summary: ProjectSummary,
  layerId: string,
): { layer: LayerSummary; comp: CompositionSummary } | null {
  for (const comp of Object.values(summary.compositions)) {
    for (const track of comp.tracks) {
      for (const layer of track.layers) {
        if (layer.id === layerId) return { layer, comp };
      }
    }
  }
  return null;
}

/// The primary selected clip, in whichever composition holds it; its
/// timecodes are on that composition's clock.
export function clipPointerTarget(): PointerTarget | null {
  const summary = useProjectStore.getState().summary;
  const layerId = primaryLayerIdOf(currentSelection());
  if (!summary || !layerId) return null;
  const found = findLayer(summary, layerId);
  if (!found) return null;
  const { layer, comp } = found;
  return {
    pointer: { project_id: summary.project_id, kind: "clip", layer_id: layer.id },
    descriptionKey: "pointer_line.clip",
    values: { start: tc(layer.t_start_us, comp), end: tc(layer.t_end_us, comp) },
  };
}

/// The range of the mode on screen: in Screening the one dragged on the lane
/// strip, which is that mode's In/Out (ADR 0169 § Keyboard); elsewhere the
/// timeline's marked in/out, which Screening does not show. Both are in root
/// time (`rangeStore.ts`, `screeningRangeStore.ts`), so the pointer names the
/// root and no placement. No range in the current mode, no target: the other
/// mode's range is not what the user is looking at.
export function rangePointerTarget(): PointerTarget | null {
  const summary = useProjectStore.getState().summary;
  if (!summary) return null;
  if (useShell.getState().doc.mode === "screening") return screeningRangePointerTarget(summary);
  const inUs = rangeInUs();
  const outUs = rangeOutUs();
  if (inUs === null || outUs === null) return null;
  const root = summary.compositions[summary.root_id];
  if (!root) return null;
  return {
    pointer: {
      project_id: summary.project_id,
      kind: "range",
      composition_id: root.id,
      t_us: inUs,
      end_t_us: outUs,
      placement: null,
    },
    descriptionKey: "pointer_line.range",
    values: { start: tc(inUs, root), end: tc(outUs, root) },
  };
}

/// The frame the preview shows: its render target, on that composition's
/// own clock, floored to the start of the frame on screen (`frames.ts`'s
/// `displayedFrameStartUs` rule; a Group's clock projected from the root's
/// need not sit on the Group's grid). Not clamped at zero: a moment before a
/// Group's own zero stays negative and `copyPointerLine` refuses it. A Group's
/// frame names the Group layer that places it — the anchor the preview reads
/// through — so the agent resolves the same placement the user is watching.
/// An orphan has no placement.
export function framePointerTarget(): PointerTarget | null {
  const summary = useProjectStore.getState().summary;
  const compositionId = previewRenderTargetId();
  if (!summary || compositionId === null) return null;
  const comp = summary.compositions[compositionId];
  if (!comp) return null;
  const tUs = snapFrameFloor(previewClockUs(), comp.fps_num, comp.fps_den);
  const path = pathToComposition(compositionId);
  const placement = path && path.length > 0 ? path[path.length - 1]!.layerId : null;
  return {
    pointer: {
      project_id: summary.project_id,
      kind: "frame",
      composition_id: comp.id,
      t_us: tUs,
      placement,
    },
    descriptionKey: "pointer_line.frame",
    values: { at: tc(tUs, comp) },
  };
}

/// A brief, described by where it stands now; one whose place is lost
/// (ADR 0165) is described by its kind alone.
export function briefPointerTarget(
  brief: Pick<BriefView, "id" | "placed" | "composition_id" | "t_us" | "end_t_us">,
): PointerTarget | null {
  const summary = useProjectStore.getState().summary;
  if (!summary) return null;
  const pointer: Pointer = { project_id: summary.project_id, kind: "brief", brief_id: brief.id };
  const comp = brief.composition_id === null ? undefined : summary.compositions[brief.composition_id];
  if (!brief.placed || !comp || brief.t_us === null) {
    return { pointer, descriptionKey: "pointer_line.brief", values: {} };
  }
  if (brief.end_t_us === null) {
    return { pointer, descriptionKey: "pointer_line.brief_at", values: { at: tc(brief.t_us, comp) } };
  }
  return {
    pointer,
    descriptionKey: "pointer_line.brief_range",
    values: { start: tc(brief.t_us, comp), end: tc(brief.end_t_us, comp) },
  };
}

/// The place the header's "Copy link for the agent" names: what the user is
/// looking at in the current mode. In Screening the selected brief, else the
/// range dragged on the lane strip, else the frame on the player; elsewhere
/// the selected clip, else the frame in the preview. A selected brief the
/// list no longer holds counts as none (`briefSelectionStore.ts`).
export function herePointerTarget(): PointerTarget | null {
  const summary = useProjectStore.getState().summary;
  if (!summary) return null;
  if (useShell.getState().doc.mode !== "screening") return clipPointerTarget() ?? framePointerTarget();
  const briefId = selectedBriefId();
  const brief = briefId === null ? undefined : useBriefs.getState().briefs.find((b) => b.id === briefId);
  if (brief) return briefPointerTarget(brief);
  return screeningRangePointerTarget(summary) ?? framePointerTarget();
}

/// The range dragged on Screening's lane strip, through the brief popover's
/// own place builder so the line matches its Copy link.
function screeningRangePointerTarget(summary: ProjectSummary): PointerTarget | null {
  const range = anchorPlace("range", { summary, playheadUs: 0, pending: null, range: screeningRange(), clipLayerId: null });
  return range ? placePointerTarget(range, summary) : null;
}

/// Whether `target`'s line can be written: the commands' `enabled` gate, so a
/// row for a place the format cannot hold shows disabled rather than copying
/// nothing.
export function canCopyPointer(target: PointerTarget | null): boolean {
  if (!target) return false;
  try {
    writePointer(target.pointer);
    return true;
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
}

/// Put `target`'s line on the clipboard. Nothing happens for no target, the
/// answer a palette entry built before the selection changed deserves. A
/// place the format cannot hold (a moment before a Group's own zero, a
/// non-UUID id) copies nothing and leaves one console line: a pointer bent to
/// fit would name another place.
export async function copyPointerLine(target: PointerTarget | null): Promise<void> {
  if (!target) return;
  let line: string;
  try {
    line = pointerLine(target);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    console.warn("copy for the agent: the place has no pointer:", e.message);
    return;
  }
  await navigator.clipboard.writeText(line);
}

/// Copy the line for `herePointerTarget`. Answers whether a line was written,
/// so the header can say so; a clipboard that refuses the write rejects.
export async function copyHerePointer(): Promise<boolean> {
  const target = herePointerTarget();
  if (!canCopyPointer(target)) return false;
  await copyPointerLine(target);
  return true;
}

/// Copy the line for a brief; for the surface that lists briefs.
export function copyBriefPointer(
  brief: Pick<BriefView, "id" | "placed" | "composition_id" | "t_us" | "end_t_us">,
): Promise<void> {
  return copyPointerLine(briefPointerTarget(brief));
}

/// The preview menu's gate for its frame row: hidden with no project, like the
/// rows above it that have nothing to act on.
export function useCanCopyFramePointer(): boolean {
  return useProjectStore((s) => s.summary !== null);
}
