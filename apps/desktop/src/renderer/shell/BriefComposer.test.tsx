// @vitest-environment jsdom
// The new-brief popover: it opens on the anchor the session holds, Place
// writes the brief there and hands the anchor back, a refusal stays open with
// its reason, and Esc closes the popover alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { clearPendingPoint, setPendingPoint, useBriefAnchor } from "../state/briefAnchorStore";
import { closeBriefComposer, openBriefComposer, useBriefComposer } from "../state/briefComposerStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { screeningRange, setScreeningRange } from "../state/screeningRangeStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlaceInput, BriefView } from "../../shared/brief";
import { BriefComposer } from "./BriefComposer";
import { useShell } from "./shellStore";

const mocks = vi.hoisted(() => ({ createBrief: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, createBrief: mocks.createBrief };
});

function written(input: { text: string; place: BriefPlaceInput }): BriefView {
  return {
    id: "brief-new", text: input.text, status: "open", revision: 0, reply: null, reply_to: null, reverts: null,
    created_at: "a", updated_at: "a", place: { ...input.place, follow: null } as BriefView["place"],
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
  };
}

const RANGE = { composition_id: ROOT_ID, t_us: 1_000_000, end_t_us: 2_000_000 };

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.createBrief.mockReset();
  mocks.createBrief.mockImplementation(async (input: { text: string; place: BriefPlaceInput }) => written(input));
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 10_000_000 } }));
    useShell.setState((s) => ({ doc: { ...s.doc, mode: "screening" } }));
    setPlayheadTimeUs(0);
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    closeBriefComposer();
    clearPendingPoint();
    setScreeningRange(null);
    selectBrief(null);
    useProjectStore.getState().apply(null);
  });
});

function open() {
  render(<BriefComposer />);
  act(() => openBriefComposer());
}

const textBox = () => screen.getByRole("textbox", { name: "Brief text" });
const radio = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) });

describe("the new-brief popover", () => {
  it("opens on the dragged range, places the brief there and hands the range back", async () => {
    act(() => setScreeningRange(RANGE));
    open();
    expect(radio("Range").getAttribute("aria-checked")).toBe("true");
    fireEvent.change(textBox(), { target: { value: "  Tighten this  " } });
    fireEvent.click(screen.getByRole("button", { name: "Place" }));
    await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));
    expect(mocks.createBrief).toHaveBeenCalledWith({ text: "Tighten this", place: { kind: "range", ...RANGE } });
    expect(selectedBriefId()).toBe("brief-new");
    expect(screeningRange()).toBeNull();
  });

  it("opens on the frame without a range or point, and places on Mod+Enter", async () => {
    open();
    expect(radio("Frame").getAttribute("aria-checked")).toBe("true");
    // Nothing to place a range or clip brief at: offered, but not choosable.
    expect(radio("Range").getAttribute("aria-disabled")).toBe("true");
    expect(radio("Clip").getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(textBox(), { target: { value: "Fix the colour" } });
    fireEvent.keyDown(textBox(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(mocks.createBrief).toHaveBeenCalledTimes(1));
    expect(mocks.createBrief.mock.calls[0]![0]).toMatchObject({ text: "Fix the colour", place: { kind: "frame", composition_id: ROOT_ID, t_us: 0 } });
  });

  it("places nothing for blank text", () => {
    open();
    fireEvent.change(textBox(), { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Place" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(textBox(), { key: "Enter", ctrlKey: true });
    expect(mocks.createBrief).not.toHaveBeenCalled();
  });

  it("shows a refusal's reason and stays open with the text", async () => {
    mocks.createBrief.mockRejectedValueOnce(new Error(`Error invoking remote method: Error: {"error":"BriefLimit","message":"a project holds at most 1000 briefs"}`));
    open();
    fireEvent.change(textBox(), { target: { value: "One more" } });
    fireEvent.click(screen.getByRole("button", { name: "Place" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The project holds as many briefs as it can. Delete one to write another.");
    expect(useBriefComposer.getState().open).toBe(true);
    expect((textBox() as HTMLTextAreaElement).value).toBe("One more");
  });

  it("says the brief was not placed for a failure that is no refusal", async () => {
    mocks.createBrief.mockRejectedValueOnce(new Error("window closed"));
    open();
    fireEvent.change(textBox(), { target: { value: "One more" } });
    fireEvent.click(screen.getByRole("button", { name: "Place" }));
    expect((await screen.findByRole("alert")).textContent).toContain("The brief could not be placed.");
  });

  it("places a pending point and drops it", async () => {
    const point = { composition_id: ROOT_ID, t_us: 0, x: 0.5, y: 0.25 };
    act(() => setPendingPoint(point));
    open();
    expect(radio("Point").getAttribute("aria-checked")).toBe("true");
    fireEvent.change(textBox(), { target: { value: "Here" } });
    fireEvent.click(screen.getByRole("button", { name: "Place" }));
    await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));
    expect(mocks.createBrief.mock.calls[0]![0]).toEqual({ text: "Here", place: { kind: "point", ...point } });
    expect(useBriefAnchor.getState().pending).toBeNull();
  });

  it("arms the player for a point it lacks, and Esc closes the popover and lowers it alone", async () => {
    act(() => setScreeningRange(RANGE));
    open();
    fireEvent.click(radio("Point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    expect((radio("Point")).textContent).toContain("Click the frame on the player to set the point.");
    expect((screen.getByRole("button", { name: "Place" }) as HTMLButtonElement).disabled).toBe(true);
    // The click on the frame lands while the popover stays open.
    act(() => setPendingPoint({ composition_id: ROOT_ID, t_us: 0, x: 0.1, y: 0.1 }));
    expect(useBriefAnchor.getState().armed).toBe(false);
    fireEvent.keyDown(textBox(), { key: "Escape" });
    await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));
    // One level: the point and the range the user set are still there.
    expect(useBriefAnchor.getState().pending).not.toBeNull();
    expect(screeningRange()).toEqual(RANGE);
  });

  it("lowers the anchor state it raised when it closes before the click", async () => {
    open();
    fireEvent.click(radio("Point"));
    expect(useBriefAnchor.getState().armed).toBe(true);
    fireEvent.keyDown(textBox(), { key: "Escape" });
    await waitFor(() => expect(useBriefComposer.getState().open).toBe(false));
    expect(useBriefAnchor.getState().armed).toBe(false);
  });
});
