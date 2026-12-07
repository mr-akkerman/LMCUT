// The retime gesture as a command: open the inspector's rate field on the
// primary selected clip.
//
// Only OPENS, as `pauseCommands.ts` does for its section: the rate is a number
// someone types, and the field, its preview and its refusals live in
// `properties/RetimeFields.tsx`. This module owns which clips can be retimed
// and the request the field answers.
import { create } from "zustand";

import type { LayerSummary, MediaSummary } from "../ipc";
import { requestPropSectionExpand } from "../properties/PropSection";
import { currentOpenComposition, useProjectStore } from "../state/projectStore";
import { currentSelection, primaryLayerIdOf, useSelectionStore } from "../state/selectionStore";

/// The section `RetimeFields` is mounted in (`PropertyPanel.tsx`).
export const TIMING_SECTION_ID = "timing";

/// Whether a clip has a content clock to retime: the kinds `retime_layers`
/// accepts, a still image excluded (only an animated one plays content).
export function retimeSupported(layer: LayerSummary, media: MediaSummary | undefined): boolean {
  switch (layer.params.kind) {
    case "VideoClip":
    case "Audio":
    case "Motif":
    case "CompositionRef":
      return true;
    case "ImageOverlay":
      return (media?.duration_us ?? 0) > 0;
    default:
      return false;
  }
}

/// The primary selected clip of the open composition, when it can be retimed.
export function retimeTarget(): LayerSummary | null {
  const id = primaryLayerIdOf(currentSelection());
  if (id === null) return null;
  for (const track of currentOpenComposition()?.tracks ?? []) {
    const layer = track.layers.find((l) => l.id === id);
    if (!layer) continue;
    const mediaId = layer.params.kind === "ImageOverlay" ? layer.params.media_id : null;
    const media = mediaId === null ? undefined : useProjectStore.getState().mediaById.get(mediaId);
    return retimeSupported(layer, media) ? layer : null;
  }
  return null;
}

export function canRetimeSelection(): boolean {
  return retimeTarget() !== null;
}

/// A pending "open the rate field" for one clip. A store and not a callback:
/// the field may mount only after the request (the inspector slides in, the
/// section expands), and it consumes the request on mount.
export const useRateEditRequest = create<{ layerId: string | null; nonce: number }>(() => ({
  layerId: null,
  nonce: 0,
}));

/// A request lasts while its clip stays the primary selection. The field may
/// not be on screen to consume it (the inspector hidden by a maximised zone,
/// or Screening up), and a request left pending would open the rate field the next time that clip's
/// inspector mounts, long after the user moved on. A deleted clip and a project
/// switch both leave the selection, so they drop it here too.
useSelectionStore.subscribe((s) => {
  const pending = useRateEditRequest.getState().layerId;
  if (pending !== null && primaryLayerIdOf(s.selection) !== pending) consumeRateEditRequest();
});

/// Called by the field that opened itself for the request.
export function consumeRateEditRequest(): void {
  if (useRateEditRequest.getState().layerId !== null) useRateEditRequest.setState({ layerId: null });
}

/// Expand the timing section of the primary selected clip and open its rate
/// field. Read live: the gate is, and a stale palette entry doing nothing is
/// the honest answer to "no target".
export function openRetimeForSelection(): void {
  const layer = retimeTarget();
  if (!layer) return;
  requestPropSectionExpand(layer.kind, TIMING_SECTION_ID);
  useRateEditRequest.setState((s) => ({ layerId: layer.id, nonce: s.nonce + 1 }));
}
