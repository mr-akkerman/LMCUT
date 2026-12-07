// @vitest-environment jsdom
// Screening's Versions tab: the checkpoints newest first with who made them;
// Restore asks first and says the restore can be undone; a refusal shows on
// the row; the history lock disables Restore and says why; a restore that
// settles after the tab or the project is gone touches nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import i18n from "../i18n";
import { useAgentActivity } from "../agent/activityStore";
import type { HistoryCheckpointSummary, HistoryStackView } from "../ipc";
import { useHistoryStore } from "../state/historyStore";
import { useProjectStore } from "../state/projectStore";
import { summaryFixture } from "../testing/summaryFixture";
import type { AgentActivitySnapshot } from "../../shared/agent-activity";

const mocks = vi.hoisted(() => ({
  projectHistoryView: vi.fn(),
  projectRestoreCheckpoint: vi.fn(),
  openCheckpointPrompt: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return {
    ...actual,
    projectHistoryView: mocks.projectHistoryView,
    projectRestoreCheckpoint: mocks.projectRestoreCheckpoint,
  };
});
vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../history/checkpointPrompt", () => ({ openCheckpointPrompt: mocks.openCheckpointPrompt }));

import { VersionsColumn } from "./VersionsColumn";

const cp = (id: string, label: string, created_at: string, actor: HistoryCheckpointSummary["actor"] = { kind: "User" }): HistoryCheckpointSummary =>
  ({ id, label, actor, created_at });

function view(checkpoints: HistoryCheckpointSummary[], lock_reason: string | null = null): HistoryStackView {
  return { ops: [], cursor: 0, len: 1, window_start: 0, checkpoints, evicted: 0, lock_reason } as HistoryStackView;
}

const OLDER = cp("cp-1", "Rough cut done", "2026-01-01T10:00:00Z");
const NEWER = cp("cp-2", "Pre-agent: tighten the intro", "2026-01-01T11:00:00Z", { kind: "Agent", client: "Test agent" });

async function renderWith(v: HistoryStackView) {
  mocks.projectHistoryView.mockResolvedValue(v);
  render(<VersionsColumn />);
  await waitFor(() => expect(useHistoryStore.getState().ready).toBe(true));
}

const list = () => screen.getByRole("list", { name: "Checkpoints" });
const row = (label: string) => within(list()).getAllByRole("listitem").find((li) => li.textContent?.includes(label))!;
const restoreButton = (label: string) => screen.getByRole("button", { name: `Restore “${label}”` });

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  for (const m of Object.values(mocks)) m.mockReset();
  act(() => useProjectStore.getState().apply(summaryFixture({ project_id: "project-1" })));
});

afterEach(() => {
  cleanup();
  act(() => {
    useHistoryStore.getState().reset();
    useAgentActivity.setState({ snapshot: null });
    useProjectStore.getState().apply(null);
  });
});

describe("the versions tab", () => {
  it("lists the checkpoints newest first with who made each", async () => {
    await renderWith(view([OLDER, NEWER]));
    const items = within(list()).getAllByRole("listitem");
    expect(items.map((li) => li.querySelector(".version-label")?.textContent)).toEqual([NEWER.label, OLDER.label]);
    expect(within(items[0]!).getByText("Made by agent “Test agent”")).toBeTruthy();
    expect(within(items[1]!).getByText("Made by you")).toBeTruthy();
    expect(items[1]!.querySelector("time")?.getAttribute("dateTime")).toBe(OLDER.created_at);
  });

  it("shows an empty state and the new-checkpoint action with no checkpoints", async () => {
    await renderWith(view([]));
    expect(screen.queryByRole("list", { name: "Checkpoints" })).toBeNull();
    expect(screen.getByText("No checkpoints yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New checkpoint" }));
    expect(mocks.openCheckpointPrompt).toHaveBeenCalledTimes(1);
  });

  it("asks before restoring, says the restore is undoable, and Cancel restores nothing", async () => {
    await renderWith(view([OLDER]));
    fireEvent.click(restoreButton(OLDER.label));
    const dialog = screen.getByRole("dialog", { name: `Restore “${OLDER.label}”?` });
    expect(dialog.textContent).toMatch(/Undo brings back the project as it is now/);
    expect(dialog.textContent).toMatch(/Made by you/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.projectRestoreCheckpoint).not.toHaveBeenCalled();
  });

  it("restores the checkpoint on confirm and says what Undo does", async () => {
    await renderWith(view([OLDER]));
    mocks.projectRestoreCheckpoint.mockResolvedValue(undefined);
    fireEvent.click(restoreButton(OLDER.label));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mocks.projectRestoreCheckpoint).toHaveBeenCalledWith(OLDER.id);
    expect(screen.getByText(`Restored “${OLDER.label}”. Undo brings back the state before it.`)).toBeTruthy();
  });

  it("shows a refusal on the row it belongs to", async () => {
    await renderWith(view([OLDER, NEWER]));
    mocks.projectRestoreCheckpoint.mockRejectedValue(new Error("The checkpoint is gone"));
    fireEvent.click(restoreButton(OLDER.label));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(row(OLDER.label)).getByRole("alert").textContent).toContain("The checkpoint is gone");
    expect(within(row(NEWER.label)).queryByRole("alert")).toBeNull();
  });

  it("says why when main refuses the restore under the history lock", async () => {
    await renderWith(view([OLDER]));
    mocks.projectRestoreCheckpoint.mockRejectedValue(
      new Error(`Error invoking remote method 'backend:invoke': Error: ${JSON.stringify({ error: "HistoryLocked", reason: "tighten the intro" })}`),
    );
    fireEvent.click(restoreButton(OLDER.label));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(row(OLDER.label)).getByRole("alert").textContent).toBe(
      "Restore is unavailable while an agent session holds the history: tighten the intro",
    );
  });

  it("disables Restore while an agent session holds the history, and says why", async () => {
    await renderWith(view([OLDER], "tighten the intro"));
    expect((restoreButton(OLDER.label) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("tighten the intro");
  });

  it("reads the history again when the activity snapshot reports another checkpoint", async () => {
    await renderWith(view([OLDER]));
    act(() => useAgentActivity.setState({ snapshot: { checkpoints: [{ id: OLDER.id, label: OLDER.label }], lock_reason: null } as unknown as AgentActivitySnapshot }));
    mocks.projectHistoryView.mockResolvedValue(view([OLDER, NEWER]));
    act(() => useAgentActivity.setState({
      snapshot: { checkpoints: [{ id: OLDER.id, label: OLDER.label }, { id: NEWER.id, label: NEWER.label }], lock_reason: null } as unknown as AgentActivitySnapshot,
    }));
    await waitFor(() => expect(within(list()).getAllByRole("listitem")).toHaveLength(2));
  });

  it("drops a restore that settles after the project changed", async () => {
    await renderWith(view([OLDER]));
    let settle!: () => void;
    mocks.projectRestoreCheckpoint.mockReturnValue(new Promise<void>((resolve) => { settle = resolve; }));
    fireEvent.click(restoreButton(OLDER.label));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Restore" }));
    act(() => useProjectStore.getState().apply(summaryFixture({ project_id: "project-2" })));
    await act(async () => settle());
    expect(screen.queryByText(/^Restored/)).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((restoreButton(OLDER.label) as HTMLButtonElement).disabled).toBe(false);
  });
});
