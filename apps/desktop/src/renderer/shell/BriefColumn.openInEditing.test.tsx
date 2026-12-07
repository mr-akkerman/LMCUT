// @vitest-environment jsdom
// A brief card's Open in Editing (ADR 0169 § What each mode shows): offered
// while the brief's place stands in the project, greyed with the reason once
// it is lost, and a press on a place gone since says so in the card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

import i18n from "../i18n";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({ openBriefInEditing: vi.fn() }));
vi.mock("./openInEditing", async (importOriginal) => {
  const real = await importOriginal<typeof import("./openInEditing")>();
  return { ...real, openBriefInEditing: mocks.openBriefInEditing };
});
vi.mock("../ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc")>();
  return { ...real, reviewBriefScope: async (id: string) => ({ brief_id: id, version: null, scope: "none" }) };
});
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {} };
});

function frame(placed: boolean): BriefView {
  return {
    id: "a", text: "Warm this shot", place: { kind: "frame", composition_id: ROOT_ID, t_us: 0, follow: null }, status: "open",
    revision: 1, reply: null, reply_to: null, reverts: null, created_at: "x", updated_at: "x",
    placed, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
  };
}

const openButton = () => within(screen.getByTestId("brief-card")).getByRole("button", { name: "Open in Editing" });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.openBriefInEditing.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 4_000_000 } })));
});

afterEach(() => {
  cleanup();
  act(() => {
    useBriefs.setState({ briefs: [], loaded: false });
    useProjectStore.getState().apply(null);
  });
});

describe("a brief card's Open in Editing", () => {
  it("opens the brief's place on a press", () => {
    mocks.openBriefInEditing.mockReturnValue(true);
    act(() => useBriefs.setState({ briefs: [frame(true)], loaded: true }));
    render(<BriefColumn />);
    expect(openButton().hasAttribute("disabled")).toBe(false);
    fireEvent.click(openButton());
    expect(mocks.openBriefInEditing).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is greyed, saying why, while the place is lost", () => {
    act(() => useBriefs.setState({ briefs: [frame(false)], loaded: true }));
    render(<BriefColumn />);
    expect(openButton().hasAttribute("disabled")).toBe(true);
    expect(openButton().getAttribute("title")).toBe(i18n.t("shell.briefs.open_in_editing_lost"));
  });

  it("names the reason it is greyed to assistive technology", () => {
    act(() => useBriefs.setState({ briefs: [frame(false)], loaded: true }));
    render(<BriefColumn />);
    const reason = document.getElementById(openButton().getAttribute("aria-describedby") ?? "");
    expect(reason?.textContent).toBe(i18n.t("shell.briefs.open_in_editing_lost"));
  });

  it("says in the card that the place is gone when it went before the press", () => {
    mocks.openBriefInEditing.mockReturnValue(false);
    act(() => useBriefs.setState({ briefs: [frame(true)], loaded: true }));
    render(<BriefColumn />);
    fireEvent.click(openButton());
    expect(screen.getByRole("alert").textContent).toBe(i18n.t("shell.briefs.open_in_editing_lost"));
  });
});
