// @vitest-environment jsdom
// Editing's inspector (ADR 0169): sections Frame, Time and Effects, the last
// holding the fades and the effect chain together.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "../i18n";
import type { LayerSummary, TrackSummary } from "../ipc";

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    addEffect: vi.fn().mockResolvedValue(undefined),
    updateLayerParams: vi.fn().mockResolvedValue(undefined),
  };
});

// jsdom has no PointerEvent constructor for Base UI's switch; the wiring is
// what these tests are about.
vi.mock("../components/AppSwitch", () => ({
  AppSwitch: ({ checked, onCheckedChange, ariaLabel, disabled }: {
    checked: boolean;
    onCheckedChange: (v: boolean) => void;
    ariaLabel?: string;
    disabled?: boolean;
  }) => (
    <button role="switch" aria-checked={checked} aria-label={ariaLabel} disabled={disabled} onClick={() => onCheckedChange(!checked)} />
  ),
}));

import { AttributePanel } from "../panels/AttributePanel";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import { endCrop, useCropEditingStore } from "../state/cropEditingStore";
import { summaryFixture } from "../testing/summaryFixture";
import { clearPropSectionMemory } from "./PropSection";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useProjectStore.getState().apply(null);
  clearLayerSelection();
  clearPropSectionMemory();
  endCrop();
});

const BLUR = { id: "effect-1", kind: "blur", enabled: true, params: {} };

function track(layer: LayerSummary, locked = false): TrackSummary {
  return {
    id: "track-v",
    kind: layer.kind === "Audio" ? "Audio" : "Video",
    label: "V1",
    enabled: true,
    locked,
    muted: false,
    solo: false,
    role: null,
    transient: false,
    layers: [layer],
  };
}

const transform = {
  x: { mode: "Static", value: 0 },
  y: { mode: "Static", value: 0 },
  scale_x: { mode: "Static", value: 1 },
  scale_y: { mode: "Static", value: 1 },
  scale_linked: true,
  rotation_deg: { mode: "Static", value: 0 },
  anchor_x: { mode: "Static", value: 0.5 },
  anchor_y: { mode: "Static", value: 0.5 },
  opacity: { mode: "Static", value: 1 },
};

function videoLayer(effects = [BLUR]): LayerSummary {
  return {
    id: "layer-v1",
    kind: "VideoClip",
    label: "Clip",
    t_start_us: 0,
    t_end_us: 2_000_000,
    enabled: true,
    locked: false,
    color_hint: "#000000",
    effects,
    params: {
      kind: "VideoClip",
      media_id: "m1",
      media_label: "clip.mp4",
      src_in_us: 0,
      src_out_us: 2_000_000,
      ...transform,
      speed: 1,
      flip_h: false,
      flip_v: false,
      fade_in_us: 0,
      fade_out_us: 0,
    },
  } as LayerSummary;
}

function colorLayer(): LayerSummary {
  return {
    id: "layer-c1",
    kind: "Color",
    label: "Card",
    t_start_us: 0,
    t_end_us: 2_000_000,
    enabled: true,
    locked: false,
    color_hint: "#000000",
    effects: [BLUR],
    params: {
      kind: "Color",
      ...transform,
      color: { mode: "Static", value: { r: 0, g: 0, b: 0, a: 255 } },
      width: 1920,
      height: 1080,
    },
  } as LayerSummary;
}

function renderInspector(tr: TrackSummary) {
  const onMutated = vi.fn().mockResolvedValue(undefined);
  render(
    <AttributePanel
      tracks={[tr]}
      selectedLayerId={tr.layers[0]!.id}
      onMutated={onMutated}
      fpsNum={30}
      fpsDen={1}
      currentTimeUs={1_000_000}
    />,
  );
  return onMutated;
}

/** The panel's top-level section titles, in order. */
function sectionTitles(): string[] {
  const panel = screen.getByRole("complementary");
  return [...panel.querySelectorAll(":scope > .prop-section")].map((s) => s.getAttribute("aria-label") ?? "");
}

describe("the inspector", () => {
  it("shows a video clip as Frame, Time and Effects, the chain beside the fades", () => {
    renderInspector(track(videoLayer()));

    const titles = sectionTitles();
    expect(titles.slice(0, 3)).toEqual(["Frame", "Time", "Effects"]);
    expect(titles).not.toContain("Transform");
    expect(titles).not.toContain("Timing");

    const effects = screen.getByRole("region", { name: "Effects" });
    expect(within(effects).getByLabelText("Fade-in duration")).toBeTruthy();
    expect(within(effects).getByLabelText("Fade-out duration")).toBeTruthy();
    expect(within(effects).getByRole("button", { name: "Collapse Blur" })).toBeTruthy();
    expect(within(effects).getByRole("button", { name: "Add effect" })).toBeTruthy();
    // One Effects section: the fades are not also shown on their own.
    expect(screen.getAllByRole("region", { name: "Effects" })).toHaveLength(1);
  });

  it("gives a clip without fades the chain alone", () => {
    renderInspector(track(colorLayer()));

    const effects = screen.getByRole("region", { name: "Effects" });
    expect(within(effects).queryByLabelText("Fade-in duration")).toBeNull();
    expect(within(effects).getByRole("button", { name: "Collapse Blur" })).toBeTruthy();
    expect(within(effects).getByRole("button", { name: "Add effect" })).toBeTruthy();
  });

  // The chain guards its own controls: a locked clip's effect cards still
  // open and close for reading, while the fades and Add are read-only.
  it("keeps a locked clip's effect cards inspectable", () => {
    renderInspector(track(videoLayer(), true));

    const effects = screen.getByRole("region", { name: "Effects" });
    const card = within(effects).getByRole("button", { name: "Collapse Blur" });
    expect(card).toHaveProperty("disabled", false);
    fireEvent.click(card);
    expect(within(effects).getByRole("button", { name: "Expand Blur" })).toBeTruthy();
    expect(within(effects).getByRole("button", { name: "Add effect" })).toHaveProperty("disabled", true);
    expect(within(effects).getByLabelText("Fade-in duration").closest("fieldset")).toHaveProperty("disabled", true);
  });

  it("starts cropping the clip from the Frame section", () => {
    const tr = track(videoLayer([]));
    useProjectStore.getState().apply(summaryFixture({ root: { tracks: [tr] } }));
    setLayerSelection("layer-v1", ["layer-v1"]);
    renderInspector(tr);

    const frame = screen.getByRole("region", { name: "Frame" });
    const crop = within(frame).getByRole("button", { name: "Crop in preview" });
    expect(crop).toHaveProperty("disabled", false);
    // Nothing to reset on an uncropped clip.
    expect(within(frame).getByRole("button", { name: "Reset crop" })).toHaveProperty("disabled", true);

    fireEvent.click(crop);
    expect(useCropEditingStore.getState().layerId).toBe("layer-v1");
    expect(crop.getAttribute("aria-pressed")).toBe("true");
  });

  it("offers no crop where the clip cannot be cropped", () => {
    renderInspector(track(videoLayer([])));
    // Not in the preview's composition: nothing is open.
    expect(screen.getByRole("button", { name: "Crop in preview" })).toHaveProperty("disabled", true);
  });
});
