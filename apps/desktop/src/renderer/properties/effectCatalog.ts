import type { LayerSummary } from "../ipc";
import { listEffects, type UiEffectDescriptor } from "../render/effects/effectRegistry";
import { audioCatalogForUi } from "./EffectsSection";

/// Which catalog a layer's chain edits, decided once for every surface showing
/// it: an Audio layer's effects are offline bakes (`src/shared/audioEffects`,
/// ADR 0063) and a visual layer's are realtime Pixi filters. Two lifecycles,
/// and a layer only ever has one of them.
export function effectCatalogFor(layer: LayerSummary): UiEffectDescriptor[] {
  return layer.params.kind === "Audio" ? audioCatalogForUi : listEffects();
}
