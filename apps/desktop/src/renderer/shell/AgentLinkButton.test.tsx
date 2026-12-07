// @vitest-environment jsdom
// The header's "Copy link for the agent": present with a project, copies the
// line for the current place and says whether it did.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import i18n from "../i18n";
import { parsePointer } from "../../shared/pointer";
import { setPlayheadTimeUs } from "../state/playheadStore";
import { useProjectStore } from "../state/projectStore";
import { summaryFixture } from "../testing/summaryFixture";
import { AgentLinkButton } from "./AgentLinkButton";

const PROJECT = "00000000-0000-4000-8000-000000000021";
const ROOT = "00000000-0000-4000-8000-000000000022";

const writeText = vi.fn(async (_text: string) => {});

beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  writeText.mockReset().mockResolvedValue(undefined);
  useProjectStore.getState().apply(summaryFixture({ project_id: PROJECT, root: { id: ROOT, fps_num: 30, fps_den: 1, duration_us: 10_000_000, tracks: [] } }));
  setPlayheadTimeUs(1_000_000);
});
afterEach(() => {
  cleanup();
  useProjectStore.getState().apply(null);
});

const button = () => screen.getByRole("button", { name: "Copy link for the agent" });

describe("AgentLinkButton", () => {
  it("copies a pointer that reads back as the frame shown, and says it was copied", async () => {
    render(<AgentLinkButton />);
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Link copied."));
    const line = writeText.mock.calls[0]![0];
    const parsed = parsePointer(line.slice(line.lastIndexOf(" ") + 1));
    expect(parsed).toEqual({ ok: true, pointer: { project_id: PROJECT, kind: "frame", composition_id: ROOT, t_us: 1_000_000, placement: null } });
  });

  it("says the link was not copied when the clipboard refuses", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<AgentLinkButton />);
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("The link could not be copied."));
  });

  it("is not offered with no project open", () => {
    useProjectStore.getState().apply(null);
    render(<AgentLinkButton />);
    expect(screen.queryByRole("button", { name: "Copy link for the agent" })).toBeNull();
  });

  it("is named in Russian", async () => {
    await i18n.changeLanguage("ru-RU");
    render(<AgentLinkButton />);
    expect(screen.getByRole("button", { name: "Скопировать ссылку для агента" })).toBeTruthy();
  });
});
