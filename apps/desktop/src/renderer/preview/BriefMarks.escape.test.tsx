// @vitest-environment jsdom
// Esc and the point anchor: one Esc undoes one level, so an Esc that a text
// field or an open dialog owns leaves the pending point where it is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import i18n from "../i18n";
import { clearPendingPoint, setPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { BriefMarks } from "./BriefMarks";
import { clearGizmoProbe, registerGizmoProbe, type GizmoProbe } from "./gizmoProbeRegistry";

vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});

const probe: GizmoProbe = {
  canvasRect: () => ({ left: 0, top: 0, width: 800, height: 450, right: 800, bottom: 450, x: 0, y: 0 }) as DOMRect,
  naturalSizeOf: () => null,
  textFitOf: () => null,
};
const POINT = { composition_id: ROOT_ID, t_us: 0, x: 0.5, y: 0.5 };

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  registerGizmoProbe(probe);
  act(() => useProjectStore.getState().apply(summaryFixture()));
});

afterEach(() => {
  cleanup();
  clearGizmoProbe(probe);
  act(() => {
    clearPendingPoint();
    useProjectStore.getState().apply(null);
  });
});

function renderWith(extra: ReactNode) {
  render(
    <>
      <div data-testid="surface">
        <BriefMarks />
      </div>
      {extra}
    </>,
  );
  act(() => setPendingPoint(POINT));
}

describe("BriefMarks Esc", () => {
  it("leaves the pending point to an Esc typed in a text field", () => {
    renderWith(<input aria-label="field" />);
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "Escape" });
    expect(useBriefAnchor.getState().pending).toEqual(POINT);
  });

  it("leaves the pending point to an Esc inside an open dialog", () => {
    renderWith(<div role="dialog"><button type="button">ok</button></div>);
    fireEvent.keyDown(screen.getByRole("button", { name: "ok" }), { key: "Escape" });
    expect(useBriefAnchor.getState().pending).toEqual(POINT);
  });

  it("still clears it on an Esc nothing else owns", () => {
    renderWith(null);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(useBriefAnchor.getState().pending).toBeNull();
  });
});
