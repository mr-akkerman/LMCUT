// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

import { initEval } from "../eval";
import type { AgentPresence } from "../agent/presence";
import { useAgentPresenceStore } from "../agent/presence";
import type { AnimTrack, LayerParamsView, LayerSummary, TrackSummary } from "../ipc";
import { useProjectStore } from "../state/projectStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { ROOT_ID, compositionFixture, summaryFixture } from "../testing/summaryFixture";
import { AgentPresenceFrame } from "./AgentPresenceFrame";
import { clearGizmoProbe, registerGizmoProbe, type GizmoProbe } from "./gizmoProbeRegistry";

// The presence store is the test's to set: the real feed would derive it from
// activity rows and overwrite it.
vi.mock("../agent/presence", async (importOriginal) => {
  const real = await importOriginal<typeof import("../agent/presence")>();
  return { ...real, useAgentPresence: () => real.useAgentPresenceStore((s) => s.presence) };
});

beforeAll(initEval);

const S = 1_000_000;
const stat = (value: number): AnimTrack<number> => ({ mode: "Static", value });
/// A 640×360 clip centred at (320, 180) on [2 s, 4 s): its footprint is the
/// composition's top-left quarter, (0, 0)–(640, 360).
const clip = (id: string): LayerSummary => ({
  id, label: null, t_start_us: 2 * S, t_end_us: 4 * S, kind: "VideoClip", color_hint: "", enabled: true, locked: false, effects: [],
  params: {
    kind: "VideoClip", media_id: "m1", media_label: "a.mp4", src_in_us: 0, src_out_us: 2 * S,
    x: stat(320), y: stat(180), scale_x: stat(1), scale_y: stat(1), scale_linked: true, rotation_deg: stat(0),
    anchor_x: stat(0.5), anchor_y: stat(0.5), opacity: stat(1), speed: 1, flip_h: false, flip_v: false,
    fade_in_us: 0, fade_out_us: 0,
  } as unknown as LayerParamsView,
});
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({
  id, kind: "Video", label: id, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers,
});

/// The canvas box is HALF the 1280×720 composition at the panel origin, so every
/// composition pixel is half a client pixel.
const probe: GizmoProbe = {
  canvasRect: () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360 }) as DOMRect,
  naturalSizeOf: (id) => (id === "l1" || id === "o1" ? { w: 640, h: 360 } : null),
  textFitOf: () => null,
};

const presence = (patch: Partial<AgentPresence> = {}): AgentPresence => ({
  state: "working", session_id: "sess-1", client: "Example Agent", connection_id: "conn-1",
  place: { composition_id: ROOT_ID, t_us: 2 * S, t_end_us: 4 * S, layer_ids: ["l1"], track_id: "t1" },
  ...patch,
});
const setPresence = (p: AgentPresence | null) => act(() => useAgentPresenceStore.setState({ presence: p }));

const outline = () => screen.queryByTestId("agent-preview-outline");
const shown = (el: HTMLElement | SVGElement | null) => el !== null && el.style.display !== "none";

beforeEach(() => {
  registerGizmoProbe(probe);
  useProjectStore.getState().apply(summaryFixture({
    root: { width: 1280, height: 720, duration_us: 10 * S, tracks: [track("t1", [clip("l1")])] },
    groups: [compositionFixture({ id: "other", width: 1280, height: 720, duration_us: 10 * S, tracks: [track("o-t", [clip("o1")])] })],
  }));
  act(() => setPlayheadTimeUs(3 * S));
  useAgentPresenceStore.setState({ presence: null });
});

afterEach(() => {
  cleanup();
  clearGizmoProbe(probe);
  useAgentPresenceStore.setState({ presence: null });
  useProjectStore.getState().apply(null);
  act(() => setPlayheadTimeUs(0));
});

describe("AgentPresenceFrame", () => {
  it("outlines the layer at its bounds in preview space, labelled with the client", async () => {
    render(<AgentPresenceFrame />);
    setPresence(presence());
    const g = outline()!;
    await waitFor(() => expect(shown(g)).toBe(true));
    expect(g.dataset.layerId).toBe("l1");
    // Composition (0,0)–(640,360), halved by the canvas box.
    expect(g.querySelector(".agent-preview-outline")!.getAttribute("points")).toBe("0,0 320,0 320,180 0,180");
    const label = screen.getByTestId("agent-preview-label");
    expect(label.textContent).toBe("Example Agent");
    expect(shown(label)).toBe(true);
    const frame = screen.getByTestId("agent-presence-frame");
    expect(frame.getAttribute("aria-hidden")).toBe("true");
    expect(frame.className.split(/\s+/)).toContain("pointer-events-none");
  });

  it("is not drawn while the layer is not under the playhead", async () => {
    render(<AgentPresenceFrame />);
    setPresence(presence());
    const g = outline()!;
    await waitFor(() => expect(shown(g)).toBe(true));
    // The playhead leaves the layer's span: outline and label go.
    act(() => setPlayheadTimeUs(5 * S));
    await waitFor(() => expect(shown(g)).toBe(false));
    expect(shown(screen.getByTestId("agent-preview-label"))).toBe(false);
  });

  it("is not drawn for a layer in another composition than the one the preview shows", () => {
    render(<AgentPresenceFrame />);
    setPresence(presence({ place: { composition_id: "other", t_us: 2 * S, layer_ids: ["o1"] } }));
    expect(outline()).toBeNull();
  });

  it("is not drawn while the agent is idle or only viewing", () => {
    render(<AgentPresenceFrame />);
    setPresence(presence({ state: "idle" }));
    expect(outline()).toBeNull();
    setPresence(presence({ state: "viewing" }));
    expect(outline()).toBeNull();
    setPresence(null);
    expect(outline()).toBeNull();
  });
});
