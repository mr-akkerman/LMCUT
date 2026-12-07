// @vitest-environment jsdom
// The View menu's two mode rows (ADR 0169): the header's switch as a radio,
// each row carrying its own direct key as the user has it bound.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      ({ "shell.mode.screening": "Screening", "shell.mode.editing": "Editing" } as Record<string, string>)[key] ??
      options?.defaultValue ??
      key,
  }),
}));

vi.mock("../settings/appSettingsStore", async (importActual) => ({
  ...(await importActual<typeof import("../settings/appSettingsStore")>()),
  useDisplayMode: () => "AbRoll",
  useFollowPlayheadEnabled: () => false,
  useMarkersVisible: () => true,
  useSafeAreaGuidesVisible: () => false,
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
  shellSet: vi.fn(async (doc: unknown) => doc),
}));

import {
  buildAppCommands,
  MENU_ONLY_COMMAND_IDS,
  type MenuCommandDeps,
} from "../commands/appCommands";
import { registerCommandProvider } from "../commands/registry";
import { resetShellForTests, setShellMode, useShell } from "../shell/shellStore";
import { ShortcutBindingsProvider } from "../shortcuts/bindings-context";
import { resolveAccelerator } from "../shortcuts/match";
import type { OverrideMap } from "../shortcuts/useShortcuts";
import { ViewMenu } from "./ViewMenu";

const noop = () => {};
const unregisters: Array<() => void> = [];

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  resetShellForTests();
});

/// App's catalogue with the two mode handlers App wires, so the rows read the
/// check state the app ships.
function provideApp(): void {
  const menu = Object.fromEntries(MENU_ONLY_COMMAND_IDS.map((id) => [id, noop])) as MenuCommandDeps;
  const defs = buildAppCommands(
    { goToScreening: () => setShellMode("screening"), goToEditing: () => setShellMode("editing") },
    menu,
    { busy: false, canUndo: false, canRedo: false, exportLocked: false },
  );
  unregisters.push(registerCommandProvider(() => defs));
}

function renderMenu(overrides: OverrideMap = {}) {
  render(
    <ShortcutBindingsProvider overrides={overrides}>
      <ViewMenu />
    </ShortcutBindingsProvider>,
  );
}

async function openView() {
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: /View/ }));
}

const row = (label: string) =>
  screen.findByText(label, { selector: ".app-menu-item-label" }).then((el) => el.closest('[role="menuitem"]')!);
const accelerator = (item: Element) => item.querySelector(".app-menu-item-accelerator")?.textContent ?? "";
const isChecked = (item: Element) => item.querySelector(".app-menu-item-check svg") !== null;

describe("the mode commands", () => {
  // The palette lists App's catalogue and prints each row's key from its
  // `actionId`, so both modes reach it with their chord, checked by mode.
  it("reach the palette once each, keyed and checked by mode", () => {
    const menu = Object.fromEntries(MENU_ONLY_COMMAND_IDS.map((id) => [id, noop])) as MenuCommandDeps;
    const defs = buildAppCommands(
      { goToScreening: noop, goToEditing: noop },
      menu,
      { busy: false, canUndo: false, canRedo: false, exportLocked: false },
    );
    for (const id of ["goToScreening", "goToEditing"]) {
      const found = defs.filter((d) => d.id === id);
      expect(found, id).toHaveLength(1);
      expect(found[0]!.actionId).toBe(id);
    }
    const checked = (id: string) => defs.find((d) => d.id === id)!.checked!();
    expect([checked("goToScreening"), checked("goToEditing")]).toEqual([false, true]);
    useShell.setState((s) => ({ doc: { ...s.doc, mode: "screening" } }));
    expect([checked("goToScreening"), checked("goToEditing")]).toEqual([true, false]);
  });
});

describe("ViewMenu mode rows", () => {
  it("show each mode's direct key, check the mode shown and switch on a pick", async () => {
    provideApp();
    renderMenu();
    await openView();
    const screening = await row("Screening");
    const editing = await row("Editing");
    expect(accelerator(screening)).toBe(resolveAccelerator("Mod+1"));
    expect(accelerator(editing)).toBe(resolveAccelerator("Mod+2"));
    expect(isChecked(editing)).toBe(true);
    expect(isChecked(screening)).toBe(false);
    expect(screening.getAttribute("aria-disabled")).not.toBe("true");

    fireEvent.click(screening);
    expect(useShell.getState().doc.mode).toBe("screening");

    await openView();
    expect(isChecked(await row("Screening"))).toBe(true);
    expect(isChecked(await row("Editing"))).toBe(false);
    // Live in Screening: the way back to Editing is not greyed there.
    expect((await row("Editing")).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("show a rebound key and no key for an unbound mode", async () => {
    provideApp();
    renderMenu({ goToScreening: ["Mod+Alt+S"], goToEditing: [] });
    await openView();
    expect(accelerator(await row("Screening"))).toBe(resolveAccelerator("Mod+Alt+S"));
    expect(accelerator(await row("Editing"))).toBe("");
  });

  // A keybindings file saved before the mode keys existed can hold Mod+1 on
  // another action; that override owns the chord, so the row must not claim it.
  it("show no key for a mode whose default chord another action took by override", async () => {
    provideApp();
    renderMenu({ seekNextMarker: ["Mod+1"] });
    await openView();
    expect(accelerator(await row("Screening"))).toBe("");
    expect(accelerator(await row("Editing"))).toBe(resolveAccelerator("Mod+2"));
  });
});
