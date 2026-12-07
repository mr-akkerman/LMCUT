// @vitest-environment jsdom
// The Settings sidebar puts Agent right after General: connecting an agent is
// the first thing a new user sets up, and Screening waits on one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/bridge/ipc", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/bridge/events", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock("./KeybindingPanel", () => ({ KeybindingPanel: () => null }));
vi.mock("./LanguageControl", () => ({ LanguageControl: () => null }));
vi.mock("./LayoutThemeControl", () => ({ LayoutThemeControl: () => null }));
vi.mock("./AgentSection", () => ({ AgentSection: () => <div data-testid="agent-section" /> }));
vi.mock("./PreviewSection", () => ({ PreviewSection: () => null }));
vi.mock("./PerformanceSection", () => ({ PerformanceSection: () => null }));
vi.mock("./ModelSection", () => ({ ModelSection: () => null }));
vi.mock("./VlmSection", () => ({ VlmSection: () => null }));

import i18n from "../i18n";
import { SettingsPanel } from "./SettingsPanel";

function renderPanel(project: boolean) {
  render(
    <SettingsPanel
      onClose={() => {}}
      keybindings={{}}
      onKeybindingsChanged={() => {}}
      {...(project ? { composition: null, onCompositionChanged: () => {} } : {})}
    />,
  );
  return screen.getAllByRole("tab").map((tab) => tab.id);
}

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});
afterEach(() => cleanup());

describe("Settings sidebar", () => {
  it("lists Agent second, with or without a project open", () => {
    expect(renderPanel(false).slice(0, 2)).toEqual(["settings-tab-general", "settings-tab-agent"]);
    cleanup();
    expect(renderPanel(true).slice(0, 2)).toEqual(["settings-tab-general", "settings-tab-agent"]);
  });

  it("walks to Agent with one ArrowDown from General and shows its pane", () => {
    renderPanel(false);
    const general = screen.getByRole("tab", { name: "General" });
    fireEvent.keyDown(general, { key: "ArrowDown" });
    const agent = screen.getByRole("tab", { name: "Agent" });
    expect(agent.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(agent);
    expect(screen.getByTestId("agent-section").closest("[role=tabpanel]")?.hasAttribute("hidden")).toBe(false);
  });
});
