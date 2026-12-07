// What a dragged clip looks like where it is GOING: the ghost the drop strip
// draws for a raise (`DropStrip.tsx`), filling that row's height.
//
// The rendition is a chip mid-drag, deliberately — `LayerBlock`'s own dragging
// branch is `rounded`, `border-white/25` and that shadow. A ghost promising a
// chip should look like the chip it promises. It carries no text: the strip is
// too thin to set a legible label, and the row's own hint says what a release
// does there, refusal included.

import { formatTimecode } from "../frames";
import type { LayerParamsView } from "../ipc";
import { timelineLayerTheme } from "./layerTheme";
import { placementRefuses, type PlacementValidity } from "./placement";

/// The colour hint `timelineLayerTheme` consults for a `Color` layer only. A
/// ghost is not a mirror of the clip — no filmstrip, no waveform, no link
/// chrome, because none of those answer a question the drop asks — so it carries
/// no fill to offer, and every kind reads as its type colour.
const GHOST_NEUTRAL_SURFACE = "#22262b";

/// How opaque the fill is. On the FILL rather than on the element, which is the
/// whole point: `opacity` multiplies everything inside the box, so the 15 % it
/// takes off the surface it also takes off the border, the head cap and the
/// refusal outline — every part of the ghost that is supposed to be a crisp line
/// over a dark row. Fading only what is being faded leaves them all
/// at full strength. The `color-mix` convention is `app.css`'s.
const GHOST_FILL_PERCENT = 85;

/// The head marker's width. The head is THE number a drop sends — every other
/// edge on the ghost is derived from it (the tail is a duration away, a sibling
/// is a phase away) — and a chip bordered uniformly says none of that: it reads
/// as a box, and a box has two ends that look alike.
///
/// `border-box` sizing is what makes this exact rather than approximate: the cap
/// grows INWARD from the element's left edge, so its outer edge is still the
/// landing time itself and not two pixels after it.
export const GHOST_HEAD_CAP_PX = 2;

/// Near-white, and it does NOT follow a refusal. A refused ghost is already red
/// or amber on every other edge, so a cap that joined in would leave the head
/// indistinguishable exactly when the user most needs to read it — "where would
/// this land, and why is that wrong" are two questions, and the chrome answers
/// them in two places.
const GHOST_HEAD_CAP_COLOR = "rgb(255 255 255 / 0.92)";

export interface DragGhostChipProps {
  layerId: string;
  /// The clip's display name, for the tooltip. Null when nobody could resolve
  /// one — a promise redrawn after the gesture ended.
  name: string | null;
  kind: LayerParamsView["kind"];
  tStartUs: number;
  tEndUs: number;
  validity: PlacementValidity;
  pxPerSec: number;
  fpsNum: number;
  fpsDen: number;
}

export function DragGhostChip({
  layerId,
  name,
  kind,
  tStartUs,
  tEndUs,
  validity,
  pxPerSec,
  fpsNum,
  fpsDen,
}: DragGhostChipProps): React.ReactNode {
  const theme = timelineLayerTheme(kind, GHOST_NEUTRAL_SURFACE);
  // Not `!== "valid"`: over the drop strip the verdict is `"spawn"`, a
  // destination being created rather than a refusal.
  const refused = placementRefuses(validity);
  const timecodes = `${formatTimecode(tStartUs, fpsNum, fpsDen)} → ${formatTimecode(tEndUs, fpsNum, fpsDen)}`;
  return (
    <div
      data-testid="timeline-drop-strip-clip-ghost"
      data-layer-id={layerId}
      data-validity={validity}
      data-start-us={tStartUs}
      data-end-us={tEndUs}
      aria-hidden="true"
      // Square at the head, rounded at the tail — the two ends of a ghost are
      // not the same kind of thing, and a corner radius is the cheapest way to
      // stop them looking alike. `rounded-r-[4px]` is what `rounded` would have
      // given both ends.
      className="pointer-events-none absolute inset-y-0 z-[5] rounded-l-[1px] rounded-r-[4px] border border-white/25 shadow-[0_4px_10px_rgba(0,0,0,0.45)]"
      style={{
        left: (tStartUs / 1_000_000) * pxPerSec,
        width: Math.max(4, ((tEndUs - tStartUs) / 1_000_000) * pxPerSec),
        backgroundColor: `color-mix(in srgb, ${theme.surface} ${GHOST_FILL_PERCENT}%, transparent)`,
        // The red / amber every lane wears, so one vocabulary covers every
        // surface a drop can be refused on.
        //
        // LANDMINE: this shorthand sets all four sides, so it must stay ABOVE
        // the head cap's longhands. Below them, a refusal would silently repaint
        // the cap and take the head marker away at the one moment the user is
        // hunting for it.
        borderColor:
          validity === "collision"
            ? "rgb(252 165 165)"
            : validity === "locked"
              ? "rgb(252 211 77)"
              : undefined,
        borderLeftWidth: GHOST_HEAD_CAP_PX,
        borderLeftColor: GHOST_HEAD_CAP_COLOR,
        outline:
          validity === "collision"
            ? "2px solid rgb(248 113 113)"
            : validity === "locked"
              ? "2px solid rgb(251 191 36)"
              : undefined,
        outlineOffset: refused ? -2 : undefined,
      }}
      title={name === null ? timecodes : `${name}: ${timecodes}`}
    />
  );
}
