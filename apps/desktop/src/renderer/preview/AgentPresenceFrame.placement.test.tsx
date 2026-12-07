// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

import { initEval } from "../eval";
import { useAgentPresenceStore } from "../agent/presence";
import type { AnimTrack, LayerParamsView, LayerSummary, TrackSummary } from "../ipc";
import { clearTransformOverride, setTransformOverride } from "../render/transformOverrides";
import { useProjectStore } from "../state/projectStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { AgentPresenceFrame } from "./AgentPresenceFrame";
import { clearGizmoProbe, registerGizmoProbe, type GizmoProbe } from "./gizmoProbeRegistry";

vi.mock("../agent/presence", async (importOriginal) => {
  const real = await importOriginal<typeof import("../agent/presence")>();
  return { ...real, useAgentPresence: () => real.useAgentPresenceStore((s) => s.presence) };
});

beforeAll(initEval);

const S = 1_000_000;
const stat = (value: number): AnimTrack<number> => ({ mode: "Static", value });
/// A full-frame 1280×720 clip: its top edge is the canvas's.
const clip: LayerSummary = {
  id: "l1", label: null, t_start_us: 0, t_end_us: 4 * S, kind: "VideoClip", color_hint: "", enabled: true, locked: false, effects: [],
  params: {
    kind: "VideoClip", media_id: "m1", media_label: "a.mp4", src_in_us: 0, src_out_us: 4 * S,
    x: stat(640), y: stat(360), scale_x: stat(1), scale_y: stat(1), scale_linked: true, rotation_deg: stat(0),
    anchor_x: stat(0.5), anchor_y: stat(0.5), opacity: stat(1), speed: 1, flip_h: false, flip_v: false,
    fade_in_us: 0, fade_out_us: 0,
  } as unknown as LayerParamsView,
};
const track: TrackSummary = {
  id: "t1", kind: "Video", label: "t1", enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers: [clip],
};
/// The canvas fills the 640×360 overlay: one composition pixel is half a client pixel.
const probe: GizmoProbe = {
  canvasRect: () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360 }) as DOMRect,
  naturalSizeOf: (id) => (id === "l1" ? { w: 1280, h: 720 } : null),
  textFitOf: () => null,
};
const overlayRect = { left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360, x: 0, y: 0 } as DOMRect;

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(overlayRect);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(80);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  registerGizmoProbe(probe);
  useProjectStore.getState().apply(summaryFixture({ root: { width: 1280, height: 720, duration_us: 10 * S, tracks: [track] } }));
  act(() => setPlayheadTimeUs(1 * S));
  act(() => useAgentPresenceStore.setState({ presence: {
    state: "working", session_id: "sess-1", client: "Example Agent", connection_id: "conn-1",
    place: { composition_id: ROOT_ID, t_us: 0, layer_ids: ["l1"] },
  } }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearTransformOverride("l1");
  clearGizmoProbe(probe);
  useAgentPresenceStore.setState({ presence: null });
  useProjectStore.getState().apply(null);
  act(() => setPlayheadTimeUs(0));
});

/// The label's top-left inside the overlay, read off its transform.
const labelAt = (): { x: number; y: number } => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(screen.getByTestId("agent-preview-label").style.transform);
  return { x: Number(m?.[1]), y: Number(m?.[2]) };
};

describe("AgentPresenceFrame placement", () => {
  it("keeps the label inside the overlay for a layer whose top is the canvas's", async () => {
    render(<AgentPresenceFrame />);
    await waitFor(() => expect(screen.getByTestId("agent-preview-label").style.transform).not.toBe(""));
    const { x, y } = labelAt();
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + 80).toBeLessThanOrEqual(640);
    expect(y + 16).toBeLessThanOrEqual(360);
  });

  it("follows a layer mid-drag, as the selection box does", async () => {
    render(<AgentPresenceFrame />);
    const poly = () => screen.getByTestId("agent-preview-outline").querySelector(".agent-preview-outline")!;
    await waitFor(() => expect(poly().getAttribute("points")).toBe("0,0 640,0 640,360 0,360"));
    // A live 100 px move in composition space is 50 px on screen.
    act(() => setTransformOverride("l1", { dx: 100, dy: 0 }));
    await waitFor(() => expect(poly().getAttribute("points")).toBe("50,0 690,0 690,360 50,360"));
  });
});
