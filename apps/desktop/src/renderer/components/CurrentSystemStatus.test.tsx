// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "../i18n";
import { CurrentSystemStatus } from "./CurrentSystemStatus";

afterEach(cleanup);
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
});

describe("CurrentSystemStatus", () => {
  it("renders the unresolved states independently of log history", () => {
    render(
      <CurrentSystemStatus
        notices={[
          { level: "info", code: "native_decode_unavailable" },
          { level: "warn", code: "keyring_unavailable" },
        ]}
        onOpenSettings={vi.fn()}
      />,
    );
    expect(screen.getByText("Native decode engine unavailable")).toBeTruthy();
    expect(screen.getByText("Cloud API keys aren't encrypted")).toBeTruthy();
  });

  it("opens the matching recovery settings", async () => {
    const onOpenSettings = vi.fn();
    render(
      <CurrentSystemStatus
        notices={[{ level: "warn", code: "keyring_unavailable" }]}
        onOpenSettings={onOpenSettings}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Open API key settings" }));
    expect(onOpenSettings).toHaveBeenCalledWith("speech");
  });

  it("a missing agent skill is an error here, not just a quiet gap in the Agent tab", async () => {
    const onOpenSettings = vi.fn();
    render(
      <CurrentSystemStatus
        notices={[{ level: "error", code: "agent_skill_unavailable" }]}
        onOpenSettings={onOpenSettings}
      />,
    );
    expect(screen.getByText("Agent Skill missing")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open agent settings" }));
    expect(onOpenSettings).toHaveBeenCalledWith("agent");
  });
});
