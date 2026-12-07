// @vitest-environment jsdom
// The brief column's selection and focus: a selection scrolls its card into
// view once, not again on every agent activity update; a question's link to
// its answer selects and seeks as a card press does; closing a card's editor
// leaves focus on the card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import { selectBrief, selectedBriefId } from "../state/briefSelectionStore";
import { useBriefs } from "../state/briefsStore";
import { useProjectStore } from "../state/projectStore";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import type { AgentActivitySnapshot, TackView } from "../../shared/agent-activity";
import type { BriefPlace, BriefView } from "../../shared/brief";
import { BriefColumn } from "./BriefColumn";

const mocks = vi.hoisted(() => ({
  editBrief: vi.fn(),
  answerTack: vi.fn(),
  seekToClamped: vi.fn(),
}));
vi.mock("../state/briefsStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../state/briefsStore")>();
  return { ...real, useBriefsConsumer: () => {}, editBrief: mocks.editBrief, answerTack: mocks.answerTack };
});
vi.mock("../state/navigation", () => ({ seekToClamped: mocks.seekToClamped }));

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

function question(id: string, over: Partial<TackView> = {}): TackView {
  return {
    id, session_id: null, connection_id: "c", client: "Test agent", activity_id: "a", kind: "question",
    label: "Keep the breath?", body: "", status: "open",
    range: { composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null },
    created_at: "2026-01-01T00:00:00Z", composition_id: ROOT_ID, t_us: 2 * FRAME, end_t_us: null, outdated: false, follows: null,
    answered_by: [],
    ...over,
  };
}

function setTacks(tacks: TackView[]) {
  act(() => useAgentActivity.setState({ snapshot: { tacks } as unknown as AgentActivitySnapshot }));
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

describe("the brief column's selection", () => {
  it("scrolls a selected card into view once, not again when agent activity rebuilds the list", () => {
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0)), brief("b", frame(FRAME))], loaded: true }));
    const scrolled: Element[] = [];
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoView?: (arg?: unknown) => void };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { scrolled.push(this); };
    try {
      render(<BriefColumn />);
      act(() => selectBrief("b"));
      expect(scrolled).toEqual([card(2)]);
      // The user scrolls away; the agent keeps working.
      setTacks([question("q1")]);
      setTacks([question("q1"), question("q2")]);
      expect(scrolled).toEqual([card(2)]);
    } finally {
      proto.scrollIntoView = before;
    }
  });

  it("scrolls to a selected brief whose card lands after the selection", () => {
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0))], loaded: true }));
    const scrolled: Element[] = [];
    const proto = HTMLElement.prototype as HTMLElement & { scrollIntoView?: (arg?: unknown) => void };
    const before = proto.scrollIntoView;
    proto.scrollIntoView = function (this: Element) { scrolled.push(this); };
    try {
      render(<BriefColumn />);
      act(() => selectBrief("new"));
      expect(scrolled).toEqual([]);
      act(() => useBriefs.setState({ briefs: [brief("a", frame(0)), brief("new", frame(FRAME))] }));
      expect(scrolled).toEqual([card(2)]);
    } finally {
      proto.scrollIntoView = before;
    }
  });

  it("selects and seeks to an answer from its question, as a card press does", () => {
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0)), brief("answer", frame(3 * FRAME))], loaded: true }));
    setTacks([question("q1", { answered_by: ["answer"] })]);
    render(<BriefColumn />);
    fireEvent.click(within(screen.getByTestId("question-card")).getByRole("button", { name: "Brief 2" }));
    expect(selectedBriefId()).toBe("answer");
    expect(mocks.seekToClamped).toHaveBeenCalledWith(3 * FRAME);
  });
});

describe("focus around a card's editor", () => {
  it("returns to the card when the edit is cancelled or saved", async () => {
    act(() => useBriefs.setState({ briefs: [brief("a", frame(0))], loaded: true }));
    mocks.editBrief.mockResolvedValue(undefined);
    render(<BriefColumn />);
    fireEvent.click(within(card(1)).getByRole("button", { name: "Edit" }));
    const text = screen.getByRole("textbox", { name: "Brief text" });
    expect(document.activeElement).toBe(text);
    fireEvent.keyDown(text, { key: "Escape" });
    expect(document.activeElement).toBe(within(card(1)).getByRole("button", { name: "Edit" }));

    fireEvent.click(within(card(1)).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Brief text" }), { target: { value: "New words" } });
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Brief text" }), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Brief text" })).toBeNull());
    expect(document.activeElement).toBe(within(card(1)).getByRole("button", { name: "Edit" }));
  });

  it("returns to the question's Answer when its answer is cancelled", () => {
    act(() => useBriefs.setState({ briefs: [], loaded: true }));
    setTacks([question("q1")]);
    render(<BriefColumn />);
    const q = within(screen.getByTestId("question-card"));
    fireEvent.click(q.getByRole("button", { name: "Answer" }));
    fireEvent.keyDown(q.getByRole("textbox", { name: "Your answer" }), { key: "Escape" });
    expect(document.activeElement).toBe(q.getByRole("button", { name: "Answer" }));
  });
});
