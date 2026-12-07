// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { DragGhostChip, GHOST_HEAD_CAP_PX } from "./DragGhostChip";
import type { PlacementValidity } from "./placement";

afterEach(cleanup);

/// One ghost, as the drop strip renders it.
function mountChip(validity: PlacementValidity = "spawn") {
  const view = render(
    <DragGhostChip
      layerId="l-1"
      name="Beach"
      kind="VideoClip"
      tStartUs={1_000_000}
      tEndUs={2_000_000}
      validity={validity}
      pxPerSec={80}
      fpsNum={30}
      fpsDen={1}
    />,
  );
  return view.getByTestId("timeline-drop-strip-clip-ghost");
}

describe("DragGhostChip", () => {
  it("carries no text, and keeps the name and span on the tooltip", () => {
    // The strip is too thin for legible type; the row's own hint carries the
    // message there.
    const strip = mountChip();
    expect(strip.textContent).toBe("");
    expect(strip.title).toBe("Beach: 00:00:01:00 → 00:00:02:00");
  });

  it("wears the refusal a lane wears", () => {
    // `data-validity` is what a test reads, and the row's chrome says it in full.
    const strip = mountChip("collision");
    expect(strip.dataset.validity).toBe("collision");
    expect(strip.style.outline).toBe("2px solid rgb(248 113 113)");
  });

  it("draws no refusal chrome for a spawn — a lane being created is not one", () => {
    const strip = mountChip();
    expect(strip.style.outline).toBe("");
    // The head cap is the one border side that is always painted, so `borderColor`
    // is never blank; the other three are the class's `border-white/25`.
    expect(strip.style.borderRightColor).toBe("");
    expect(strip.style.borderLeftColor).toBe("rgba(255, 255, 255, 0.92)");
  });

  it("marks the head, at the landing itself and through a refusal", () => {
    // The head is the number a drop SENDS; every other edge is derived from it.
    // A uniformly bordered box says none of that, which is why the cap exists.
    const ghost = mountChip();
    expect(ghost.style.borderLeftWidth).toBe(`${GHOST_HEAD_CAP_PX}px`);
    // `border-box`, so the cap grows inward and its OUTER edge is still the
    // landing time — 1 s at 80 px/s. A cap that pushed the box right would put
    // the marker two pixels after the frame it names.
    expect(ghost.style.left).toBe("80px");
    cleanup();

    // The refusal repaints three sides and leaves the head alone. `borderColor`
    // is a shorthand, so it has to be assigned ABOVE the cap's longhands — below
    // them, this assertion is what fails.
    const refused = mountChip("collision");
    expect(refused.style.borderLeftColor).toBe("rgba(255, 255, 255, 0.92)");
    expect(refused.style.borderTopColor).toBe("rgb(252, 165, 165)");
  });

  it("fades the FILL, never the element", () => {
    // `opacity` on the box would take 15 % off the head cap and the refusal
    // outline too — every part of a ghost that has to read as a crisp line over
    // a dark row. This is the assertion that a fix for "the edge is hard to see"
    // cannot be undone by reaching for `opacity` again.
    const ghost = mountChip();
    expect(ghost.style.opacity).toBe("");
    expect(ghost.style.backgroundColor).toContain("color-mix");
  });
});
