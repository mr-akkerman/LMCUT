// @vitest-environment jsdom
// "Ask the agent to revert" on a brief card (ADR 0166 § Three ways, path 3):
// offered once the agent's work is over, sent from an editor holding the
// default text, selecting the request it wrote; the request and the brief it
// reverts link to each other.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({
  editBrief: vi.fn(),
  setBriefStatus: vi.fn(),
  deleteBrief: vi.fn(),
  answerTack: vi.fn(),
  askToRevert: vi.fn(),
  seekToClamped: vi.fn(),
  copyBriefPointer: vi.fn(),
}));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return {
    ...real,
    useBriefsConsumer: () => {},
    editBrief: mocks.editBrief,
    setBriefStatus: mocks.setBriefStatus,
    deleteBrief: mocks.deleteBrief,
    answerTack: mocks.answerTack,
    askToRevert: mocks.askToRevert,
  };
});
vi.mock("../state/navigation", () => ({ seekToClamped: mocks.seekToClamped }));
vi.mock("../commands/pointerCommands", async (importOriginal) => {
  const real = await importOriginal<typeof import("../commands/pointerCommands")>();
  return { ...real, copyBriefPointer: mocks.copyBriefPointer };
});

const FRAME = 40_000;

function brief(id: string, place: BriefPlace, over: Partial<BriefView> = {}): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  const end = place.kind === "range" ? place.end_t_us : null;
  return {
    id, text: `text ${id}`, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null,
    created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: end,
    ...over,
  };
}

const frame = (t_us: number): BriefPlace => ({ kind: "frame", composition_id: ROOT_ID, t_us, follow: null });

function setBriefs(briefs: BriefView[]) {
  act(() => useBriefs.setState({ briefs, loaded: true }));
}

const card = (n: number) => screen.getByRole("button", { name: new RegExp(`^Brief ${n},`) }).closest("li")!;

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const m of Object.values(mocks)) m.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ root: { duration_us: 100 * FRAME, fps_num: 25, fps_den: 1 } })));
});

afterEach(() => {
  cleanup();
  act(() => {
    selectBrief(null);
    useBriefs.setState({ briefs: [], loaded: false });
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
});

const REPLY = { text: "Warmed it up.", by: { session_id: "s", connection_id: "c", client: "Test agent" }, at: "x", stale: false };
const DEFAULT_TEXT = "Put it back as it was here.";

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe("asking the agent to revert", () => {
  it("is offered on a done or closed brief, not on one still waiting or worked", () => {
    setBriefs([
      brief("done", frame(0), { status: "done" }),
      brief("closed", frame(0), { status: "closed" }),
      brief("open", frame(0), { status: "open", reply: REPLY }),
      brief("taken", frame(0), { status: "taken" }),
    ]);
    render(<BriefColumn />);
    const offers = (n: number) => within(card(n)).queryByRole("button", { name: "Ask the agent to revert" }) !== null;
    expect([1, 2, 3, 4].map(offers)).toEqual([true, true, false, false]);
  });

  it("sends the default text unchanged, at the source, and selects the request", async () => {
    const source = brief("a", frame(FRAME), { status: "done" });
    setBriefs([source]);
    mocks.askToRevert.mockResolvedValue(brief("r", frame(FRAME), { reverts: "a" }));
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Ask the agent to revert" }));
    const text = screen.getByRole("textbox", { name: "What to ask the agent" }) as HTMLTextAreaElement;
    expect(text.value).toBe(DEFAULT_TEXT);
    expect(document.activeElement).toBe(text);
    fireEvent.keyDown(text, { key: "Enter", metaKey: true });
    await waitFor(() => expect(mocks.askToRevert).toHaveBeenCalledWith(source, DEFAULT_TEXT));
    await waitFor(() => expect(selectedBriefId()).toBe("r"));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "What to ask the agent" })).toBeNull());
  });

  it("sends the text as the user rewrote it, and cancels with Esc writing nothing", async () => {
    setBriefs([brief("a", frame(0), { status: "done" })]);
    mocks.askToRevert.mockResolvedValue(brief("r", frame(0), { reverts: "a" }));
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Ask the agent to revert" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "What to ask the agent" }), { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "What to ask the agent" })).toBeNull();
    expect(mocks.askToRevert).not.toHaveBeenCalled();

    fireEvent.click(within(card(1)).getByRole("button", { name: "Ask the agent to revert" }));
    fireEvent.change(screen.getByRole("textbox", { name: "What to ask the agent" }), { target: { value: "  Bring back the old cut  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    await waitFor(() => expect(mocks.askToRevert).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), "Bring back the old cut"));
  });

  it("shows a refusal on the card and keeps the editor", async () => {
    setBriefs([brief("a", frame(0), { status: "done" })]);
    mocks.askToRevert.mockRejectedValue(new Error('Error invoking: {"error":"BriefLimit","message":"The project holds the most briefs it can."}'));
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Ask the agent to revert" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The project holds as many briefs as it can. Delete one to write another.");
    expect(screen.getByRole("textbox", { name: "What to ask the agent" })).toBeTruthy();
    expect(selectedBriefId()).toBeNull();
  });

  it("selects nothing when the request lands after a project switch", async () => {
    setBriefs([brief("a", frame(0), { status: "done" })]);
    const pending = deferred<BriefView>();
    mocks.askToRevert.mockReturnValue(pending.promise);
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Ask the agent to revert" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to agent" }));
    await waitFor(() => expect(mocks.askToRevert).toHaveBeenCalled());
    act(() => useProjectStore.getState().apply(summaryFixture({ project_id: "4b1c2d3e-0000-4000-8000-0000000000bb", root: { duration_us: FRAME } })));
    await act(async () => { pending.resolve(brief("r", frame(0), { reverts: "a" })); await pending.promise; });
    expect(selectedBriefId()).toBeNull();
  });

  it("links the request and the brief it reverts both ways, and names a deleted source", () => {
    setBriefs([
      brief("a", frame(0), { status: "done" }),
      brief("r", frame(0), { reverts: "a" }),
      brief("orphan", frame(0), { reverts: "deleted" }),
    ]);
    render(<BriefColumn />);
    expect(within(card(1)).getByText("Revert asked in:")).toBeTruthy();
    fireEvent.click(within(card(1)).getByRole("button", { name: "Brief 2" }));
    expect(selectedBriefId()).toBe("r");
    expect(within(card(2)).getByText("Revert request for")).toBeTruthy();
    fireEvent.click(within(card(2)).getByRole("button", { name: "Brief 1" }));
    expect(selectedBriefId()).toBe("a");
    expect(within(card(3)).getByText("Revert request for a brief that was deleted")).toBeTruthy();
  });

  it("reads in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    setBriefs([brief("a", frame(0), { status: "done" })]);
    render(<BriefColumn />);
    fireEvent.click(screen.getByRole("button", { name: "Попросить агента вернуть" }));
    expect((screen.getByRole("textbox", { name: "Что попросить у агента" }) as HTMLTextAreaElement).value).toBe("Верни как было здесь.");
  });
});
