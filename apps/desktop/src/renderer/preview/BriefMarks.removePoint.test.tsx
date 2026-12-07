// @vitest-environment jsdom
// A point the user no longer wants goes away where they look: the hollow pin
// carries a remove button, hidden while the popover writes a brief at it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { clearPendingPoint, setPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { closeBriefComposer, openBriefComposer } from "../state/briefComposerStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { BriefMarks } from "./BriefMarks";
import { clearGizmoProbe, registerGizmoProbe, type GizmoProbe } from "./gizmoProbeRegistry";

vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});

const FRAME = 40_000;
const canvas = { left: 0, top: 0, width: 800, height: 600 };
const probe: GizmoProbe = {
  canvasRect: () => ({ ...canvas, right: 800, bottom: 600 }) as DOMRect,
  naturalSizeOf: () => null,
  textFitOf: () => null,
};

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 } as DOMRect,
  );
  registerGizmoProbe(probe);
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ root: { width: 1920, height: 1080, fps_num: 25, fps_den: 1, duration_us: 100 * FRAME } }));
    setPlayheadTimeUs(10 * FRAME);
    setPendingPoint({ composition_id: ROOT_ID, t_us: 10 * FRAME, x: 0.5, y: 0.5 });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearGizmoProbe(probe);
  act(() => {
    closeBriefComposer();
    clearPendingPoint();
    useProjectStore.getState().apply(null);
  });
});

describe("removing the pending point", () => {
  it("drops the point from the button by its pin", async () => {
    render(<div><BriefMarks /></div>);
    const remove = screen.getByTitle("Remove the point");
    await waitFor(() => expect(remove.style.visibility).toBe(""));
    fireEvent.click(remove);
    expect(useBriefAnchor.getState().pending).toBeNull();
    expect(screen.queryByTestId("brief-pin-pending")).toBeNull();
  });

  it("offers no remove button while the popover writes a brief at the point", () => {
    act(() => openBriefComposer());
    render(<div><BriefMarks /></div>);
    expect(screen.getByTestId("brief-pin-pending")).toBeTruthy();
    expect(screen.queryByTitle("Remove the point")).toBeNull();
  });
});
