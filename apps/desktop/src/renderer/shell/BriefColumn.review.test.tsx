// @vitest-environment jsdom
// Approve and Revert on a brief card (ADR 0166 § Three ways, paths 1 and 2;
// § The boundary): with only the brief's changes awaiting review they are
// Approve all and Revert all; with others' too, the approve says Approve all
// and Revert goes through history, its refusal said in the card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { refreshBriefReview } from "../state/briefReviewStore";
import { selectBrief } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlace, BriefView } from "../../shared/brief";
import type { BriefReviewScopeKind, BriefRevertCheck, ReviewVersion } from "../../shared/review";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({
  reviewBriefScope: vi.fn(),
  reviewApproveAll: vi.fn(),
  reviewRevertAll: vi.fn(),
  reviewBriefRevertCheck: vi.fn(),
  reviewBriefRevert: vi.fn(),
  askToRevert: vi.fn(),
}));
vi.mock("../ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc")>();
  return {
    ...real,
    reviewBriefScope: mocks.reviewBriefScope,
    reviewApproveAll: mocks.reviewApproveAll,
    reviewRevertAll: mocks.reviewRevertAll,
    reviewBriefRevertCheck: mocks.reviewBriefRevertCheck,
    reviewBriefRevert: mocks.reviewBriefRevert,
  };
});
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, askToRevert: mocks.askToRevert };
});
vi.mock("../state/navigation", () => ({ seekToClamped: vi.fn() }));

const FRAME = 40_000;
const VERSION: ReviewVersion = { session: 1, revision: 7, baseline_revision: 3 };
const BRIEF_VERSION = { ...VERSION, brief_revision: 2 };

function brief(id: string, over: Partial<BriefView> = {}): BriefView {
  const place: BriefPlace = { kind: "frame", composition_id: ROOT_ID, t_us: 0, follow: null };
  return {
    id, text: `text ${id}`, place, status: "done", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: ROOT_ID, t_us: 0, end_t_us: null,
    ...over,
  };
}

/** Main answers each brief's scope from `scopes`. */
function serveScopes(scopes: Record<string, BriefReviewScopeKind>) {
  mocks.reviewBriefScope.mockImplementation(async (id: string) => ({ brief_id: id, version: VERSION, scope: scopes[id] ?? "none" }));
}

function check(over: Partial<BriefRevertCheck> = {}): BriefRevertCheck {
  return { brief_id: "a", version: BRIEF_VERSION, allowed: true, reason: null, discarded: [], ...over };
}

const card = (n: number) => screen.getByRole("button", { name: new RegExp(`^Brief ${n},`) }).closest("li")!;
const button = (n: number, name: string | RegExp) => within(card(n)).findByRole("button", { name });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const m of Object.values(mocks)) m.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } })));
});

afterEach(async () => {
  cleanup();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
  await i18n.changeLanguage("en-US");
});

function show(briefs: BriefView[]) {
  act(() => useBriefs.setState({ briefs, loaded: true }));
  render(<BriefColumn />);
}

describe("a brief whose changes alone await review", () => {
  it("offers Approve and Revert, and Approve approves all against the view the scope was read on", async () => {
    serveScopes({ a: "own" });
    mocks.reviewApproveAll.mockResolvedValue({ applied: true, view: {} });
    show([brief("a")]);
    fireEvent.click(await button(1, "Approve"));
    await waitFor(() => expect(mocks.reviewApproveAll).toHaveBeenCalledWith({ version: VERSION }));
    expect(mocks.reviewBriefRevertCheck).not.toHaveBeenCalled();
  });

  it("reverts all after a confirmation saying the user's own changes go too", async () => {
    serveScopes({ a: "own" });
    mocks.reviewRevertAll.mockResolvedValue({ applied: true, view: {} });
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    const dialog = await screen.findByRole("dialog", { name: "Revert brief 1?" });
    expect(dialog.textContent).toContain("your own changes made since the baseline");
    expect(mocks.reviewRevertAll).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(mocks.reviewRevertAll).toHaveBeenCalledWith({ version: VERSION }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.reviewBriefRevert).not.toHaveBeenCalled();
  });

  it("says nothing was reverted when the view moved before the confirmation", async () => {
    serveScopes({ a: "own" });
    mocks.reviewRevertAll.mockResolvedValue({ applied: false, view: {} });
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await within(card(1)).findByRole("alert")).textContent).toContain("Nothing was reverted.");
  });

  it("reverts the view the user pressed Revert on, not one read while the confirmation was open", async () => {
    serveScopes({ a: "own" });
    mocks.reviewRevertAll.mockResolvedValue({ applied: false, view: {} });
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    const dialog = await screen.findByRole("dialog");
    const later = { ...VERSION, revision: VERSION.revision + 1 };
    mocks.reviewBriefScope.mockImplementation(async (id: string) => ({ brief_id: id, version: later, scope: "own" }));
    await act(() => refreshBriefReview());
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(mocks.reviewRevertAll).toHaveBeenCalledWith({ version: VERSION }));
  });

  it("says nothing was approved when the view moved", async () => {
    serveScopes({ a: "own" });
    mocks.reviewApproveAll.mockResolvedValue({ applied: false, view: {} });
    show([brief("a")]);
    fireEvent.click(await button(1, "Approve"));
    expect((await within(card(1)).findByRole("alert")).textContent).toContain("Nothing was approved.");
  });

  it("is offered while the agent works too, and on a closed brief, not on one waiting for it", async () => {
    serveScopes({ a: "own", b: "own", c: "own", d: "own" });
    show([brief("a", { status: "taken" }), brief("b", { status: "open" }), brief("c", { status: "closed" }), brief("d")]);
    await button(4, "Approve");
    expect(within(card(1)).queryByRole("button", { name: "Approve" })).not.toBeNull();
    expect(within(card(2)).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(card(3)).queryByRole("button", { name: "Approve" })).not.toBeNull();
    expect(mocks.reviewBriefScope.mock.calls.map(([id]) => id).sort()).toEqual(["a", "c", "d"]);
  });

  it("disables Revert while history is locked, saying why", async () => {
    serveScopes({ a: "own" });
    act(() => useAgentActivity.setState({ snapshot: { lock_reason: "Agent session", tacks: [] } as never }));
    show([brief("a")]);
    const revert = await button(1, "Revert");
    expect(revert).toHaveProperty("disabled", true);
    expect(revert.getAttribute("title")).toBe("History is locked by an agent session — unlock it to revert.");
  });
});

describe("a brief whose changes are mixed with others'", () => {
  it("labels the approve Approve all and approves all, never the brief alone", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewApproveAll.mockResolvedValue({ applied: true, view: {} });
    show([brief("a")]);
    expect(within(card(1)).queryByRole("button", { name: "Approve" })).toBeNull();
    fireEvent.click(await button(1, "Approve all"));
    await waitFor(() => expect(mocks.reviewApproveAll).toHaveBeenCalledWith({ version: VERSION }));
  });

  it("reverts through history after a confirmation listing the user's entries it discards", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check({
      discarded: [{ op_id: "op1", summary: "Added track", label_key: "history.no_such_key", timestamp: "2026-01-01T10:20:30Z" }],
    }));
    mocks.reviewBriefRevert.mockResolvedValue({ applied: true, reason: null, check: check({ allowed: false, reason: "HistoryNotAtTip" }) });
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    await waitFor(() => expect(mocks.reviewBriefRevertCheck).toHaveBeenCalledWith("a"));
    const dialog = await screen.findByRole("dialog", { name: "Revert brief 1?" });
    const list = within(dialog).getByRole("list", { name: "Your own changes made since then go too:" });
    expect(within(list).getAllByRole("listitem").map((li) => li.querySelector("span")!.textContent)).toEqual(["Added track"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(mocks.reviewBriefRevert).toHaveBeenCalledWith({ brief_id: "a", version: BRIEF_VERSION }));
    expect(mocks.reviewRevertAll).not.toHaveBeenCalled();
  });

  it("shows a refusal in the card and offers asking the agent to revert", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check({ allowed: false, reason: "BriefNotLatest" }));
    mocks.askToRevert.mockResolvedValue(brief("r", { status: "open", reverts: "a" }));
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    const alert = await within(card(1)).findByRole("alert");
    expect(alert.textContent).toContain("Another agent session edited after this brief");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Ask the agent to revert" }));
    const text = screen.getByRole("textbox", { name: "What to ask the agent" });
    expect(document.activeElement).toBe(text);
  });

  it("shows one Ask the agent to revert: the refusal's, while the refusal offers it", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check({ allowed: false, reason: "BriefNotLatest" }));
    show([brief("a")]);
    const asks = () => within(card(1)).queryAllByRole("button", { name: "Ask the agent to revert" });
    await button(1, "Revert");
    expect(asks()).toHaveLength(1);
    fireEvent.click(await button(1, "Revert"));
    const alert = await within(card(1)).findByRole("alert");
    await waitFor(() => expect(asks()).toHaveLength(1));
    expect(alert.contains(asks()[0]!)).toBe(true);
  });

  it("keeps the action row's Ask the agent to revert under a refusal that offers none", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check({ allowed: false, reason: "HistoryNotAtTip" }));
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    const alert = await within(card(1)).findByRole("alert");
    const asks = within(card(1)).getAllByRole("button", { name: "Ask the agent to revert" });
    expect(asks).toHaveLength(1);
    expect(alert.contains(asks[0]!)).toBe(false);
  });

  it("does not offer asking the agent for a refusal it cannot answer", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check({ allowed: false, reason: "HistoryNotAtTip" }));
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    const alert = await within(card(1)).findByRole("alert");
    expect(alert.textContent).toContain("History is not at its latest step");
    expect(within(alert).queryByRole("button")).toBeNull();
  });

  it("says why when the revert itself is refused after the confirmation", async () => {
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check());
    mocks.reviewBriefRevert.mockResolvedValue({ applied: false, reason: "ViewMoved", check: check() });
    show([brief("a")]);
    fireEvent.click(await button(1, "Revert"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Revert" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((await within(card(1)).findByRole("alert")).textContent).toContain("Nothing was reverted.");
  });

  it("speaks Russian in ru-RU", async () => {
    await i18n.changeLanguage("ru-RU");
    serveScopes({ a: "mixed" });
    mocks.reviewBriefRevertCheck.mockResolvedValue(check({ allowed: false, reason: "BriefHistoryGone" }));
    act(() => useBriefs.setState({ briefs: [brief("a")], loaded: true }));
    render(<BriefColumn />);
    const own = screen.getByRole("button", { name: /^Задача 1,/ }).closest("li")!;
    expect(await within(own).findByRole("button", { name: "Принять всё" })).not.toBeNull();
    fireEvent.click(within(own).getByRole("button", { name: "Откатить" }));
    const alert = await within(own).findByRole("alert");
    expect(alert.textContent).toContain("История больше не доходит");
    expect(within(alert).getByRole("button", { name: "Попросить агента вернуть" })).not.toBeNull();
  });
});

it("shows no review buttons when none of the changes awaiting review is the brief's", async () => {
  serveScopes({});
  show([brief("a")]);
  await waitFor(() => expect(mocks.reviewBriefScope).toHaveBeenCalledWith("a"));
  expect(within(card(1)).queryByRole("button", { name: /^(Approve|Approve all|Revert)$/ })).toBeNull();
});
