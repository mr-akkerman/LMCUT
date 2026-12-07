// @vitest-environment jsdom
// Brief marks on Screening's player: pins at their place in frame space,
// through zoom and letterbox; the corner badge; a pin press selects; the
// point anchor is set by an Alt click or an armed click on the frame and
// cleared by Esc.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { armPointAnchor, clearPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { selectBrief, useBriefSelection } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { BriefMarks } from "./BriefMarks";
import { clearGizmoProbe, registerGizmoProbe, type GizmoProbe } from "./gizmoProbeRegistry";

vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});

const FRAME = 40_000; // 25 fps
/// An 800×600 canvas showing a 1920×1080 root: letterboxed, the frame is
/// 800×450 at y = 75.
let canvas = { left: 0, top: 0, width: 800, height: 600 };
const probe: GizmoProbe = {
  canvasRect: () => ({ ...canvas, right: canvas.left + canvas.width, bottom: canvas.top + canvas.height }) as DOMRect,
  naturalSizeOf: () => null,
  textFitOf: () => null,
};
const overlayRect = { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 } as DOMRect;

function brief(id: string, place: BriefPlace, over: Partial<BriefView> = {}): BriefView {
  return {
    id, text: `Fix the ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: place.composition_id,
    t_us: "t_us" in place ? place.t_us : null,
    end_t_us: place.kind === "range" ? place.end_t_us : null,
    ...over,
  };
}
const point = (id: string, t: number, x: number, y: number, over: Partial<BriefView> = {}) =>
  brief(id, { kind: "point", composition_id: ROOT_ID, t_us: t, x, y, follow: null }, over);

const at = (el: HTMLElement): { x: number; y: number } => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(el.style.transform);
  return { x: Number(m?.[1]), y: Number(m?.[2]) };
};

/// A press on the preview surface, as the canvas under the overlay gets it.
function press(target: Element, init: MouseEventInit): MouseEvent {
  const e = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, ...init });
  target.dispatchEvent(e);
  return e;
}

function renderOnSurface() {
  return render(
    <div data-testid="surface">
      <div data-testid="canvas" />
      <BriefMarks />
    </div>,
  );
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  canvas = { left: 0, top: 0, width: 800, height: 600 };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(overlayRect);
  registerGizmoProbe(probe);
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ root: { width: 1920, height: 1080, fps_num: 25, fps_den: 1, duration_us: 100 * FRAME } }));
    setPlayheadTimeUs(10 * FRAME);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearGizmoProbe(probe);
  act(() => {
    useBriefs.setState({ briefs: [], loaded: false });
    selectBrief(null);
    clearPendingPoint();
    useProjectStore.getState().apply(null);
    setPlayheadTimeUs(0);
  });
});

describe("BriefMarks", () => {
  it("places a pin at its point in frame space, through letterbox and zoom", async () => {
    act(() => useBriefs.setState({ briefs: [point("a", 10 * FRAME, 0.25, 0.5)], loaded: true }));
    renderOnSurface();
    const pin = screen.getByTestId("brief-pin");
    await waitFor(() => expect(pin.style.visibility).toBe(""));
    expect(at(pin)).toEqual({ x: 200, y: 300 });
    // Zoomed 2× about the centre: the canvas box grows past the panel.
    canvas = { left: -400, top: -300, width: 1600, height: 1200 };
    await waitFor(() => expect(at(pin)).toEqual({ x: 0, y: 300 }));
  });

  it("marks only briefs on the frame on screen and never a lost place", () => {
    act(() => useBriefs.setState({ briefs: [
      point("here", 10 * FRAME, 0.1, 0.1),
      point("later", 11 * FRAME, 0.2, 0.2),
      point("lost", 10 * FRAME, 0.3, 0.3, { placed: false }),
    ], loaded: true }));
    renderOnSurface();
    expect(screen.getAllByTestId("brief-pin").map((p) => p.dataset.briefId)).toEqual(["here"]);
    act(() => setPlayheadTimeUs(11 * FRAME));
    expect(screen.getAllByTestId("brief-pin").map((p) => p.dataset.briefId)).toEqual(["later"]);
  });

  it("names a pin by number and text, and selects its brief on press", async () => {
    act(() => useBriefs.setState({ briefs: [point("other", 0, 0.5, 0.5), point("logo", 10 * FRAME, 0.5, 0.5)], loaded: true }));
    renderOnSurface();
    // Shown, so in the accessibility tree, once the draw has placed it.
    const pin = await screen.findByRole("button", { name: "Brief 2: Fix the logo" });
    expect(pin.textContent).toBe("2");
    fireEvent.click(pin);
    expect(useBriefSelection.getState().selectedId).toBe("logo");
    expect(pin.getAttribute("aria-pressed")).toBe("true");
  });

  it("lists frame and range briefs covering the frame in the corner badge", async () => {
    act(() => useBriefs.setState({ briefs: [
      brief("range", { kind: "range", composition_id: ROOT_ID, t_us: 5 * FRAME, end_t_us: 20 * FRAME, follow: null }),
      brief("frame", { kind: "frame", composition_id: ROOT_ID, t_us: 10 * FRAME, follow: null }),
      brief("gone", { kind: "range", composition_id: ROOT_ID, t_us: 0, end_t_us: 50 * FRAME, follow: null }, { placed: false }),
    ], loaded: true }));
    renderOnSurface();
    const badge = await screen.findByRole("group", { name: "Briefs at this moment" });
    const items = [...badge.querySelectorAll("button")];
    expect(items.map((b) => b.getAttribute("aria-label"))).toEqual(["Brief 1: Fix the range", "Brief 2: Fix the frame"]);
    // Hung from the frame's top-right corner, not the panel's.
    await waitFor(() => expect(at(screen.getByTestId("brief-marks-here"))).toEqual({ x: 800, y: 75 }));
    fireEvent.click(items[0]!);
    expect(useBriefSelection.getState().selectedId).toBe("range");
    act(() => setPlayheadTimeUs(30 * FRAME));
    expect(screen.queryByTestId("brief-marks-here")).toBeNull();
  });

  it("sets a pending point on an Alt click on the frame and draws it hollow", async () => {
    renderOnSurface();
    const e = press(screen.getByTestId("canvas"), { altKey: true, clientX: 400, clientY: 75 + 450 / 4 });
    expect(e.defaultPrevented).toBe(true);
    expect(useBriefAnchor.getState().pending).toEqual({ composition_id: ROOT_ID, t_us: 10 * FRAME, x: 0.5, y: 0.25 });
    const hollow = await screen.findByRole("img", { name: "Point for a new brief" });
    await waitFor(() => expect(at(hollow)).toEqual({ x: 400, y: 75 + 450 / 4 }));
  });

  it("leaves a plain click alone, and takes one while armed", () => {
    renderOnSurface();
    const plain = press(screen.getByTestId("canvas"), { clientX: 400, clientY: 300 });
    expect(plain.defaultPrevented).toBe(false);
    expect(useBriefAnchor.getState().pending).toBeNull();
    act(() => armPointAnchor());
    press(screen.getByTestId("canvas"), { clientX: 0, clientY: 75 });
    expect(useBriefAnchor.getState().pending).toMatchObject({ x: 0, y: 0 });
    // One point per arming.
    expect(useBriefAnchor.getState().armed).toBe(false);
  });

  it("ignores a click in the letterbox", () => {
    renderOnSurface();
    const e = press(screen.getByTestId("canvas"), { altKey: true, clientX: 400, clientY: 30 });
    expect(e.defaultPrevented).toBe(false);
    expect(useBriefAnchor.getState().pending).toBeNull();
  });

  it("clears the pending point and the anchor state on Esc", async () => {
    renderOnSurface();
    press(screen.getByTestId("canvas"), { altKey: true, clientX: 400, clientY: 300 });
    await screen.findByTestId("brief-pin-pending");
    act(() => armPointAnchor());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useBriefAnchor.getState()).toMatchObject({ pending: null, armed: false });
    expect(screen.queryByTestId("brief-pin-pending")).toBeNull();
  });

  it("does not take an Alt press on a pin as an anchor click", () => {
    act(() => useBriefs.setState({ briefs: [point("a", 10 * FRAME, 0.5, 0.5)], loaded: true }));
    renderOnSurface();
    press(screen.getByTestId("brief-pin"), { altKey: true, clientX: 400, clientY: 300 });
    expect(useBriefAnchor.getState().pending).toBeNull();
  });
});
