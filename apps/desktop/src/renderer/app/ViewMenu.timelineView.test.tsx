// @vitest-environment jsdom
// The View menu's timeline-view rows in Screening (ADR 0169 § Keyboard): A/B
// Roll, All Tracks, Timeline auto-scroll and Show markers set how Editing's
// timeline shows, so Screening greys them as the palette and the keys do,
// through the one `commandAvailable` rule and App's real catalogue. The
// preview's own view (safe areas) and the review overlay stay live. The menu
// primitives are plain buttons here that deliver a click whatever their
// `disabled`, so a click on a greyed row also proves the row's own guard.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

vi.mock("../menu/Menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SubMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MenuSeparator: () => <hr />,
  MenuHeading: () => null,
  MenuItem: ({ label, onSelect, disabled }: { label: string; onSelect: () => void; disabled?: boolean }) => (
    <button type="button" data-greyed={disabled ? "true" : "false"} onClick={() => onSelect()}>
      {label}
    </button>
  ),
}));

import "../i18n";
import { buildAppCommands } from "../commands/appCommands";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { resetShellForTests, useShell } from "../shell/shellStore";
import type { ShellMode } from "../../shared/shell";
import { ViewMenu } from "./ViewMenu";

const runs: string[] = [];
const unregisters: Array<() => void> = [];

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  runs.length = 0;
  resetShellForTests();
});

function showMode(mode: ShellMode): void {
  useShell.setState((s) => ({ doc: { ...s.doc, mode }, loaded: true }));
}

// App's real catalogue with each run replaced by a recorder, so the rows answer
// with the flags the app ships and a run is visible without touching settings.
function provideApp(): void {
  const noop = () => {};
  const handlers = { toggleFollowPlayhead: noop };
  const menu = { toggleMarkersVisible: noop } as never;
  const flags = { busy: false, canUndo: false, canRedo: false, exportLocked: false };
  const defs: CommandDef[] = buildAppCommands(handlers, menu, flags)
    .filter((d) => VIEW_IDS.includes(d.id))
    .map((d) => {
      const { enabled: _enabled, ...rest } = d;
      return { ...rest, run: () => void runs.push(d.id) };
    });
  unregisters.push(registerCommandProvider(() => defs));
}

const TIMELINE_ROWS: Array<[string, string]> = [
  ["A/B Roll", "showAbRollTracks"],
  ["All Tracks", "showAllTracks"],
  ["Timeline auto-scroll", "toggleFollowPlayhead"],
  ["Show markers", "toggleMarkersVisible"],
];
const LIVE_ROWS: Array<[string, string]> = [
  ["Show safe areas", "toggleSafeAreaGuides"],
  ["Review overlay", "toggleReviewOverlay"],
];
const VIEW_IDS = [...TIMELINE_ROWS, ...LIVE_ROWS].map(([, id]) => id);

function renderMenu(): void {
  render(
    <ViewMenu />,
  );
}

const row = (label: string) => screen.getByText(label);

describe("ViewMenu timeline view rows by mode", () => {
  it("greys them in Screening and runs none on click; the preview's rows stay live", () => {
    provideApp();
    showMode("screening");
    renderMenu();
    for (const [label] of TIMELINE_ROWS) {
      expect(row(label).getAttribute("data-greyed"), label).toBe("true");
      fireEvent.click(row(label));
    }
    expect(runs).toEqual([]);
    for (const [label, id] of LIVE_ROWS) {
      expect(row(label).getAttribute("data-greyed"), label).toBe("false");
      fireEvent.click(row(label));
      expect(runs).toContain(id);
    }
  });

  it("runs them in Editing", () => {
    provideApp();
    showMode("editing");
    renderMenu();
    for (const [label, id] of TIMELINE_ROWS) {
      expect(row(label).getAttribute("data-greyed"), label).toBe("false");
      fireEvent.click(row(label));
      expect(runs).toContain(id);
    }
  });
});
