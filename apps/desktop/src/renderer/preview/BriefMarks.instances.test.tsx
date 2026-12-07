// @vitest-environment jsdom
// The pins of one point brief inside a Group shown twice on one frame: each
// names its instance to a screen reader, and only the first is a Tab stop,
// since the others do what it does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import type { BriefView } from "../../shared/brief";
import type { AnimTrack, LayerSummary, TrackSummary } from "../ipc";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { BriefMarks } from "./BriefMarks";
import { clearGizmoProbe, registerGizmoProbe, type GizmoProbe } from "./gizmoProbeRegistry";

vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});

const S = 1_000_000;
const stat = (value: number): AnimTrack<number> => ({ mode: "Static", value });
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });

/// An 800×600 canvas showing a 1920×1080 root: the frame is 800×450 at y = 75.
const probe: GizmoProbe = {
  canvasRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }) as DOMRect,
  naturalSizeOf: () => null,
  textFitOf: () => null,
};
const overlayRect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 } as DOMRect;

/// `grp` (960×540) shown twice from 2 s to 4 s: in the frame's top-left
/// quarter and in its bottom-right quarter.
const summary = summaryFixture({
  root: {
    width: 1920, height: 1080, fps_num: 25, fps_den: 1, duration_us: 10 * S,
    tracks: [track("v1", [
      groupLayerFixture({ id: "tl", compositionId: "grp", tStartUs: 2 * S, tEndUs: 4 * S, x: stat(480), y: stat(270) }),
    ]), track("v2", [
      groupLayerFixture({ id: "br", compositionId: "grp", tStartUs: 2 * S, tEndUs: 4 * S, x: stat(1440), y: stat(810) }),
    ])],
  },
  groups: [compositionFixture({ id: "grp", width: 960, height: 540, fps_num: 25, fps_den: 1, duration_us: 2 * S })],
});

const brief: BriefView = {
  id: "b", text: "Fix the sign", place: { kind: "point", composition_id: "grp", t_us: 0.4 * S, x: 0.5, y: 0.5, follow: null },
  status: "open", revision: 1, reply: null, reply_to: null, reverts: null, created_at: "", updated_at: "",
  placed: true, composition_id: "grp", t_us: 0.4 * S, end_t_us: null,
};

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(overlayRect);
  registerGizmoProbe(probe);
  act(() => {
    useProjectStore.getState().apply(summary);
    useBriefs.setState({ briefs: [brief], loaded: true });
    setPlayheadTimeUs(2.4 * S);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearGizmoProbe(probe);
  act(() => {
    useBriefs.setState({ briefs: [], loaded: false });
    selectBrief(null);
    useProjectStore.getState().apply(null);
    setPlayheadTimeUs(0);
  });
});

describe("BriefMarks: a brief's pins at several instances", () => {
  it("names each pin's instance", () => {
    render(<div><BriefMarks /></div>);
    const labels = screen.getAllByTestId("brief-pin").map((p) => p.getAttribute("aria-label"));
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toEqual([
      i18n.t("shell.marks.pin_instance", { n: 1, i: 1, count: 2, text: "Fix the sign" }),
      i18n.t("shell.marks.pin_instance", { n: 1, i: 2, count: 2, text: "Fix the sign" }),
    ]);
  });

  it("names them in Russian too", async () => {
    await act(async () => { await i18n.changeLanguage("ru-RU"); });
    render(<div><BriefMarks /></div>);
    const labels = screen.getAllByTestId("brief-pin").map((p) => p.getAttribute("aria-label"));
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.every((l) => l !== null && l.includes("Fix the sign"))).toBe(true);
  });

  it("keeps one Tab stop per brief", () => {
    render(<div><BriefMarks /></div>);
    const pins = screen.getAllByTestId("brief-pin");
    expect(pins.map((p) => p.tabIndex >= 0)).toEqual([true, false]);
  });
});
