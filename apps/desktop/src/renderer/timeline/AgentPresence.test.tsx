// @vitest-environment jsdom
import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import "../i18n";
import type { LayerSummary, TrackSummary } from "../ipc";
import type { AgentPresence } from "../agent/presence";
import { useAgentPresenceStore } from "../agent/presence";
import { useAppSettingsStore } from "../settings/appSettingsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { AgentClipOutline, AgentPresencePlayhead } from "./AgentPresence";
import { Timeline } from "./Timeline";

// The presence store is the test's to set: the real feed would derive it from
// activity rows and overwrite it.
vi.mock("../agent/presence", async (importOriginal) => {
  const real = await importOriginal<typeof import("../agent/presence")>();
  return { ...real, useAgentPresence: () => real.useAgentPresenceStore((s) => s.presence) };
});
const ipc = vi.hoisted(() => ({
  viewStateGet: vi.fn().mockResolvedValue({ composition_tabs: [], active_composition_id: null, track_heights: {}, expanded_tracks: [] }),
  viewStateSet: vi.fn().mockResolvedValue(undefined),
  logEmit: vi.fn().mockResolvedValue(undefined),
  getWaveformPeaks: vi.fn().mockRejectedValue("not_ready"),
  reviewView: vi.fn().mockRejectedValue(new Error("no backend")),
}));
vi.mock("../ipc", async (importOriginal) => ({ ...(await importOriginal<typeof import("../ipc")>()), ...ipc }));
if (typeof window !== "undefined" && !window.PointerEvent) {
  (window as unknown as Record<string, unknown>).PointerEvent = window.MouseEvent;
}

const S = 1_000_000;
const PX = 100;
const clip = (id: string, s: number, e: number): LayerSummary => ({
  id, label: id, t_start_us: s, t_end_us: e, kind: "Color", color_hint: "#4488cc", enabled: true, locked: false,
  params: { kind: "Color", color: { mode: "Static", value: { r: 0, g: 0, b: 0, a: 1 } }, width: 1920, height: 1080 }, effects: [],
});
const track = (id: string, layers: LayerSummary[]): TrackSummary => ({
  id, kind: "Video", label: id, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers,
});
const rootTracks = [
  track("track-1", [clip("clip-a", 0, S), clip("clip-b", S, 2 * S)]),
  track("track-2", [groupLayerFixture({ id: "group-clip", compositionId: "grp", tStartUs: 4 * S, tEndUs: 6 * S, srcInUs: 0, srcOutUs: 2 * S })]),
];

const presence = (patch: Partial<AgentPresence> = {}): AgentPresence => ({
  state: "working", session_id: "sess-1", client: "Example Agent", connection_id: "conn-1",
  place: { composition_id: ROOT_ID, t_us: 1.5 * S, t_end_us: 2 * S, layer_ids: ["clip-b"], track_id: "track-1" },
  ...patch,
});
const setPresence = (p: AgentPresence | null) => act(() => useAgentPresenceStore.setState({ presence: p }));
const q = (c: ParentNode, sel: string) => [...c.querySelectorAll<HTMLElement>(sel)];
const playhead = (c: ParentNode) => c.querySelector<HTMLElement>('[data-testid="agent-playhead"]');

beforeEach(() => {
  useAppSettingsStore.setState((s) => ({ settings: { ...s.settings, display_mode: "AllTracks" } }));
  useProjectStore.getState().apply(summaryFixture({
    root: { tracks: rootTracks, duration_us: 10 * S },
    groups: [compositionFixture({ id: "grp", duration_us: 2 * S, tracks: [track("g-track", [clip("inner", 0, 2 * S)])] })],
  }));
  useAgentPresenceStore.setState({ presence: null });
});
afterEach(() => { cleanup(); useAgentPresenceStore.setState({ presence: null }); });

describe("agent playhead", () => {
  const renderOn = (compositionId: string | null) =>
    render(<div className="relative"><AgentPresencePlayhead compositionId={compositionId} pxPerSec={PX} visible /></div>);

  it("sits at the place's time, with the client's name and the focus span, on the timeline showing its composition", () => {
    const { container } = renderOn(null);
    setPresence(presence());
    const head = playhead(container)!;
    expect(parseFloat(head.style.left)).toBe(1.5 * PX);
    expect(head.dataset.state).toBe("working");
    expect(q(container, '[data-testid="agent-playhead-label"]')[0]!.textContent).toBe("Example Agent");
    expect(parseFloat(q(container, '[data-testid="agent-playhead-span"]')[0]!.style.width)).toBe(0.5 * PX);
    expect(q(container, '[data-testid="agent-presence-overlay"]')[0]!.className.split(/\s+/)).toContain("pointer-events-none");
  });

  it("is not drawn on a timeline showing another composition", () => {
    const { container } = renderOn("grp");
    setPresence(presence());
    expect(playhead(container)).toBeNull();
  });

  it("lands inside the Group instance on the outer timeline for a place inside that Group", () => {
    const { container } = renderOn(null);
    setPresence(presence({ place: { composition_id: "grp", t_us: 0.5 * S, layer_ids: ["inner"], track_id: "g-track" } }));
    expect(parseFloat(playhead(container)!.style.left)).toBe(4.5 * PX);
    cleanup();
    const inner = renderOn("grp");
    setPresence(presence({ place: { composition_id: "grp", t_us: 0.5 * S } }));
    expect(parseFloat(playhead(inner.container)!.style.left)).toBe(0.5 * PX);
  });

  it("is dimmed while viewing and gone while idle", () => {
    const { container } = renderOn(null);
    setPresence(presence({ state: "viewing" }));
    expect(playhead(container)!.dataset.state).toBe("viewing");
    setPresence(presence({ state: "idle" }));
    expect(playhead(container)).toBeNull();
  });
});

describe("presence on the editor timeline", () => {
  const renderTimeline = () => render(
    <Timeline compositionId={null} tracks={rootTracks} links={[]} transitions={[]} durationUs={10 * S} keybindings={{}}
      fpsNum={30} fpsDen={1} bladeMode={false} media={[]} readinessOf={() => ({ ready: true })}
      onExitBlade={vi.fn()} onSeek={vi.fn()} onMutated={vi.fn().mockResolvedValue(undefined)} />,
  );
  const outlined = (c: HTMLElement) =>
    q(c, '[data-testid="agent-clip-outline"]').map((o) => o.closest<HTMLElement>("[data-layer-id]")!.dataset.layerId);
  const labelledTracks = (c: HTMLElement) =>
    q(c, '[data-testid="agent-track-label"]').map((l) => l.parentElement!.querySelector<HTMLElement>('[data-testid="track-header"]')!.dataset.trackId);

  it("outlines the clips the agent is changing and labels its track, only while working", () => {
    const { container } = renderTimeline();
    setPresence(presence());
    expect(outlined(container)).toEqual(["clip-b"]);
    expect(labelledTracks(container)).toEqual(["track-1"]);
    for (const p of q(container, '[data-testid="agent-clip-outline"], [data-testid="agent-track-label"]')) {
      expect(p.className.split(/\s+/)).toContain("pointer-events-none");
    }
    expect(playhead(container)).not.toBeNull();
    setPresence(presence({ state: "viewing" }));
    expect(outlined(container)).toEqual([]);
    expect(labelledTracks(container)).toEqual(["track-1"]);
  });

  it("draws nothing while idle", () => {
    const { container } = renderTimeline();
    setPresence(presence({ state: "idle" }));
    expect(outlined(container)).toEqual([]);
    expect(labelledTracks(container)).toEqual([]);
    expect(playhead(container)).toBeNull();
  });
});

describe("narrow subscription", () => {
  it("a presence change re-renders only the clips whose outline flips", () => {
    const renders = new Map<string, number>();
    const onRender = (id: string) => renders.set(id, (renders.get(id) ?? 0) + 1);
    const ids = ["clip-a", "clip-b", "clip-c"];
    render(<>{ids.map((id) => (
      <Profiler key={id} id={id} onRender={onRender}><AgentClipOutline layerId={id} /></Profiler>
    ))}</>);
    renders.clear();
    setPresence(presence({ place: { composition_id: ROOT_ID, t_us: 0, layer_ids: ["clip-b"] } }));
    expect([...renders.keys()]).toEqual(["clip-b"]);
    renders.clear();
    // Another place on the same clip: nothing flips, nothing re-renders.
    setPresence(presence({ place: { composition_id: ROOT_ID, t_us: S, layer_ids: ["clip-b"] } }));
    expect([...renders.keys()]).toEqual([]);
  });
});
