// @vitest-environment jsdom
// The brief column and the keyboard: a press on the mark of the brief already
// selected brings its card back into view; deleting a card hands the focus to
// the card that takes its place, else to the Briefs tab.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { revealBrief, selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({ deleteBrief: vi.fn() }));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, deleteBrief: mocks.deleteBrief };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

const FRAME = 40_000;

function brief(id: string, place: BriefPlace): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  return {
    id, text: `text ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: null,
  };
}

const frame = (t_us: number): BriefPlace => ({ kind: "frame", composition_id: ROOT_ID, t_us, follow: null });
const head = (n: number) => screen.getByRole("button", { name: new RegExp(`^Brief ${n},`) });
const card = (n: number) => head(n).closest("li")!;

/** Delete brief `n` through its card and its confirmation; the store then
 *  drops it, as main's change event would. */
async function deleteCard(n: number, remaining: BriefView[]) {
  mocks.deleteBrief.mockImplementationOnce(async () => {
    act(() => useBriefs.setState({ briefs: remaining }));
  });
  fireEvent.click(within(card(n)).getByRole("button", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", { name: `Delete brief ${n}?` });
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete brief" }));
  await waitFor(() => expect(mocks.deleteBrief).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  mocks.deleteBrief.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } })));
});

afterEach(() => {
  cleanup();
  document.getElementById("screening-tab-briefs")?.remove();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
});

describe("revealing a brief from its mark", () => {
  it("scrolls to the card again when the selected brief's mark is pressed again", () => {
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0)), brief("b", frame(FRAME))], loaded: true }));
    const scrolled: Element[] = [];
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoView?: (arg?: unknown) => void };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { scrolled.push(this); };
    try {
      render(<BriefColumn />);
      act(() => revealBrief("b"));
      expect(scrolled).toEqual([card(2)]);
      // The user scrolls the column away, then presses the same mark.
      act(() => revealBrief("b"));
      expect(scrolled).toEqual([card(2), card(2)]);
    } finally {
      proto.scrollIntoView = before;
    }
  });
});

describe("focus after a delete", () => {
  it("moves to the next card, else the one before", async () => {
    const [a, b, c] = [brief("a", frame(0)), brief("b", frame(FRAME)), brief("c", frame(2 * FRAME))];
    act(() => useBriefs.setState({ briefs: [a, b, c], loaded: true }));
    render(<BriefColumn />);

    await deleteCard(2, [a, c]);
    // Numbers follow creation order, so "c" is now brief 2.
    await waitFor(() => expect(document.activeElement).toBe(head(2)));
    expect(head(2).closest("li")?.getAttribute("data-brief-card")).toBe("c");

    await deleteCard(2, [a]);
    await waitFor(() => expect(document.activeElement).toBe(head(1)));
  });

  it("moves to the Briefs tab when the last card goes", async () => {
    const tab = document.createElement("button");
    tab.id = "screening-tab-briefs";
    document.body.append(tab);
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0))], loaded: true }));
    render(<BriefColumn />);

    await deleteCard(1, []);
    await waitFor(() => expect(document.activeElement).toBe(tab));
    expect(screen.getByText("No briefs yet")).toBeTruthy();
  });
});
