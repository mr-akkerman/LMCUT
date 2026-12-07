// @vitest-environment jsdom
// The View menu's Hand row in Screening: the keyboard stands `H` down there
// (ADR 0169 § Keyboard), so the row is greyed too, and live again in Editing.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      ({ "actions.select_hand_tool": "Hand tool" } as Record<string, string>)[key] ??
      options?.defaultValue ??
      key,
  }),
}));

vi.mock("../settings/appSettingsStore", () => ({
  useDisplayMode: () => "AbRoll",
  useFollowPlayheadEnabled: () => false,
  useMarkersVisible: () => true,
  useSafeAreaGuidesVisible: () => false,
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import { registerCommandProvider } from "../commands/registry";
import { resetShellForTests, useShell } from "../shell/shellStore";
import type { ShellMode } from "../../shared/shell";
import { ViewMenu } from "./ViewMenu";

const unregisters: Array<() => void> = [];

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

function showMode(mode: ShellMode): void {
  useShell.setState((s) => ({ doc: { ...s.doc, mode }, loaded: true }));
}

async function handRow(): Promise<Element> {
  render(
    <ViewMenu />,
  );
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: /View/ }));
  return (await screen.findByText("Hand tool")).closest('[role="menuitem"]')!;
}

describe("ViewMenu Hand tool by mode", () => {
  it.each([
    ["screening", true],
    ["editing", false],
  ] as const)("in %s, greyed: %s", async (mode, greyed) => {
    unregisters.push(
      registerCommandProvider(() => [
        { id: "selectHandTool", actionId: "selectHandTool", labelKey: "actions.select_hand_tool", run: () => {} },
      ]),
    );
    showMode(mode);
    const row = await handRow();
    expect(row.getAttribute("aria-disabled") === "true").toBe(greyed);
  });
});
