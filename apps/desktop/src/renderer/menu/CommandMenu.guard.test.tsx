// @vitest-environment jsdom
// A menu row runs its command only while `commandAvailable` says it may, asked
// at the click itself (ADR 0169 § Keyboard): the greyed row is not the only
// guard. The menu primitives are replaced here by plain buttons that deliver a
// click whatever their `disabled`, so the check under test is the row's own.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

vi.mock("./Menu", () => ({
  Menu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  MenuSeparator: () => <hr />,
  MenuItem: ({ label, onSelect, disabled }: { label: string; onSelect: () => void; disabled?: boolean }) => (
    <button type="button" data-greyed={disabled ? "true" : "false"} onClick={() => onSelect()}>
      {label}
    </button>
  ),
}));

import "../i18n";
import { registerCommandProvider } from "../commands/registry";
import { resetShellForTests, useShell } from "../shell/shellStore";
import type { ShellMode } from "../../shared/shell";
import { CommandMenu } from "./CommandMenu";
import { EDIT_MENU } from "./menuSpec";

const unregisters: Array<() => void> = [];

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

function showMode(mode: ShellMode): void {
  useShell.setState((s) => ({ doc: { ...s.doc, mode }, loaded: true }));
}

function provideSplit(run: () => void, enabled?: () => boolean): void {
  unregisters.push(
    registerCommandProvider(() => [
      {
        id: "splitAtPlayhead",
        actionId: "splitAtPlayhead",
        labelKey: "test.split",
        run,
        ...(enabled ? { enabled } : {}),
      },
    ]),
  );
}

describe("CommandMenu row guard", () => {
  it("does not run an edit clicked in Screening, even when the click reaches the row", () => {
    const run = vi.fn();
    provideSplit(run);
    showMode("screening");
    render(<CommandMenu section={EDIT_MENU} />);
    const row = screen.getByText("test.split");
    expect(row.getAttribute("data-greyed")).toBe("true");
    fireEvent.click(row);
    expect(run).not.toHaveBeenCalled();
  });

  it("does not run a command whose gate closed after the row was drawn", () => {
    const run = vi.fn();
    let open = true;
    provideSplit(run, () => open);
    showMode("editing");
    render(<CommandMenu section={EDIT_MENU} />);
    const row = screen.getByText("test.split");
    expect(row.getAttribute("data-greyed")).toBe("false");
    open = false;
    fireEvent.click(row);
    expect(run).not.toHaveBeenCalled();
  });

  it("runs it in Editing", () => {
    const run = vi.fn();
    provideSplit(run);
    showMode("editing");
    render(<CommandMenu section={EDIT_MENU} />);
    fireEvent.click(screen.getByText("test.split"));
    expect(run).toHaveBeenCalledOnce();
  });
});
