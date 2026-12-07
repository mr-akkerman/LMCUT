// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}));

const prefs = vi.hoisted(() => ({
  markersVisible: true,
  safeAreaGuides: false,
}));

vi.mock("../settings/appSettingsStore", () => ({
  useDisplayMode: () => "AbRoll",
  useFollowPlayheadEnabled: () => true,
  useMarkersVisible: () => prefs.markersVisible,
  useSafeAreaGuidesVisible: () => prefs.safeAreaGuides,
}));

vi.mock("../ipc", async (importActual) => ({
  ...(await importActual<typeof import("../ipc")>()),
  logEmit: vi.fn(() => Promise.resolve()),
}));

import { logEmit } from "../ipc";
import { registerCommandProvider, type CommandDef } from "../commands/registry";
import { ViewMenu } from "./ViewMenu";

const unregisters: Array<() => void> = [];

function provide(defs: CommandDef[]): void {
  unregisters.push(registerCommandProvider(() => defs));
}

afterEach(() => {
  cleanup();
  for (const un of unregisters.splice(0)) un();
  vi.mocked(logEmit).mockClear();
});

const openView = () =>
  fireEvent.click(screen.getByRole("button", { name: /View/ }));

// The marker toggle sits with the other timeline view preferences, and is the
// one item here that carries no accelerator.
describe("ViewMenu marker display", () => {
  const renderMenu = () =>
    render(
      <ViewMenu />,
    );

  afterEach(() => {
    prefs.markersVisible = true;
  });

  it("sits immediately below Timeline auto-scroll", async () => {
    renderMenu();
    openView();
    await screen.findByText("Show markers");
    // Read off the label spans, not the rows: a row's textContent also carries
    // its accelerator, and Timeline auto-scroll has one (`Shift+F`) where this
    // deliberately does not.
    const labels = screen
      .getAllByRole("menuitem")
      .map((item) => item.querySelector(".app-menu-item-label")?.textContent ?? "");
    expect(labels.indexOf("Show markers")).toBe(
      labels.indexOf("Timeline auto-scroll") + 1,
    );
    expect(labels).toContain("Timeline auto-scroll");
  });

  it("flips the setting through the registry command and reflects it, both ways", async () => {
    const run = vi.fn();
    provide([
      {
        id: "toggleMarkersVisible",
        labelKey: "actions.toggle_markers_visible",
        run,
      },
    ]);
    renderMenu();
    openView();
    const item = await screen.findByText("Show markers");
    // Base UI puts the check glyph in the item's own leading slot.
    expect(
      item.closest('[role="menuitem"]')?.querySelector(".app-menu-item-check svg"),
    ).not.toBeNull();
    fireEvent.click(item);
    expect(run).toHaveBeenCalledOnce();

    cleanup();
    prefs.markersVisible = false;
    renderMenu();
    openView();
    const off = await screen.findByText("Show markers");
    expect(
      off.closest('[role="menuitem"]')?.querySelector(".app-menu-item-check svg"),
    ).toBeNull();
  });
});

// The preview's safe-area overlay: the same bindingless-toggle shape as the
// marker item, one row further down (it annotates the preview, not the
// timeline), and OFF by default.
describe("ViewMenu safe areas", () => {
  const renderMenu = () =>
    render(
      <ViewMenu />,
    );

  afterEach(() => {
    prefs.safeAreaGuides = false;
  });

  it("sits immediately below Show markers, unchecked by default", async () => {
    renderMenu();
    openView();
    const item = await screen.findByText("Show safe areas");
    const labels = screen
      .getAllByRole("menuitem")
      .map((row) => row.querySelector(".app-menu-item-label")?.textContent ?? "");
    expect(labels.indexOf("Show safe areas")).toBe(labels.indexOf("Show markers") + 1);
    expect(
      item.closest('[role="menuitem"]')?.querySelector(".app-menu-item-check svg"),
    ).toBeNull();
  });

  it("flips the preference through the registry command and reflects it", async () => {
    const run = vi.fn();
    provide([
      {
        id: "toggleSafeAreaGuides",
        labelKey: "actions.toggle_safe_area_guides",
        run,
      },
    ]);
    prefs.safeAreaGuides = true;
    renderMenu();
    openView();
    const item = await screen.findByText("Show safe areas");
    expect(
      item.closest('[role="menuitem"]')?.querySelector(".app-menu-item-check svg"),
    ).not.toBeNull();
    fireEvent.click(item);
    expect(run).toHaveBeenCalledOnce();
  });
});

// The registry funnel: an item with a command form must log the same
// `Shortcut` row the chord would (commands/registry.ts).
describe("ViewMenu registry dispatch", () => {
  const renderMenu = () =>
    render(
      <ViewMenu />,
    );

  it("dispatches a toggle through the registry: one run, one Shortcut row", async () => {
    const run = vi.fn();
    provide([
      {
        id: "toggleFollowPlayhead",
        actionId: "toggleFollowPlayhead",
        labelKey: "actions.toggle_follow_playhead",
        run,
      },
    ]);
    renderMenu();
    openView();

    fireEvent.click(await screen.findByText("Timeline auto-scroll"));
    expect(run).toHaveBeenCalledTimes(1);
    expect(logEmit).toHaveBeenCalledTimes(1);
    expect(logEmit).toHaveBeenCalledWith(
      expect.objectContaining({
        category: { kind: "Shortcut" },
        message: "Shortcut: toggleFollowPlayhead",
      }),
    );
  });

  it("an unregistered command id is a silent no-op (absent-id policy)", async () => {
    renderMenu();
    openView();

    // No provider registered: same stand-down as the native menu's absent-id
    // projection — no throw, no row.
    fireEvent.click(await screen.findByText("Show markers"));
    expect(logEmit).not.toHaveBeenCalled();
  });
});
