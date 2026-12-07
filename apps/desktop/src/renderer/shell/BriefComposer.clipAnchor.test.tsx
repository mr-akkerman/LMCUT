// @vitest-environment jsdom
// The selection bar opens the new-brief popover on the selected clip; every
// other opener keeps the default, which is never Clip.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import type { LayerSummary, TrackSummary } from "../ipc";
import { closeBriefComposer, openBriefComposer } from "../state/briefComposerStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { summaryFixture } from "../testing/summaryFixture";
import { BriefComposer } from "./BriefComposer";

const CLIP = {
  id: "v1", label: "v1", kind: "Color", enabled: true, locked: false, effects: [], color_hint: "",
  t_start_us: 0, t_end_us: 2_000_000, params: { kind: "Color" },
} as unknown as LayerSummary;

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  const tracks = [{ id: "t1", label: null, enabled: true, locked: false, layers: [CLIP] }] as TrackSummary[];
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ root: { tracks, duration_us: 10_000_000 } }));
    setPlayheadTimeUs(0);
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    closeBriefComposer();
    clearLayerSelection();
    useProjectStore.getState().apply(null);
  });
});

const checked = (name: string) =>
  screen.getByRole("radio", { name: new RegExp(`^${name}`) }).getAttribute("aria-checked");

describe("the new-brief popover's requested place", () => {
  it("opens on the clip it was asked for", () => {
    act(() => setLayerSelection("v1", ["v1"]));
    render(<BriefComposer />);
    act(() => openBriefComposer({ anchor: "clip" }));
    expect(checked("Clip")).toBe("true");
  });

  it("keeps the default for an opener that asks for nothing, even with a clip selected", () => {
    act(() => setLayerSelection("v1", ["v1"]));
    render(<BriefComposer />);
    act(() => openBriefComposer());
    expect(checked("Clip")).toBe("false");
    expect(checked("Frame")).toBe("true");
  });

  it("falls back to the default when the asked place does not exist", () => {
    render(<BriefComposer />);
    act(() => openBriefComposer({ anchor: "clip" }));
    expect(checked("Frame")).toBe("true");
  });
});
