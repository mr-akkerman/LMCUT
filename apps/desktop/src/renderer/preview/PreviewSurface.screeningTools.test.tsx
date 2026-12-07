// @vitest-environment jsdom
// Screening's player edits nothing (ADR 0169): the canvas tools — the Text
// tool, the gizmo, crop, the Hand — and the frame's context menu are not
// mounted there, while the brief marks, which take the point anchor, are. In
// Editing the same surface mounts the tools and no brief marks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { compositionFixture, summaryFixture } from "../testing/summaryFixture";
import { useProjectStore } from "../state/projectStore";

vi.mock("../render/PixiPreview", async () => {
  const { forwardRef } = await import("react");
  return { PixiPreview: forwardRef(function Stub() { return <span data-testid="canvas" />; }) };
});
vi.mock("./SafeAreaGuides", () => ({ SafeAreaGuidesHost: () => null }));
vi.mock("./AgentPresenceFrame", () => ({ AgentPresenceFrame: () => null }));
vi.mock("./TextToolOverlay", () => ({ TextToolOverlayHost: () => <div data-testid="tool-text" /> }));
vi.mock("./TransformGizmo", () => ({ TransformGizmoHost: () => <div data-testid="tool-gizmo" /> }));
vi.mock("./CropOverlay", () => ({ CropOverlayHost: () => <div data-testid="tool-crop" /> }));
vi.mock("./PreviewHandTool", () => ({ PreviewHandTool: () => <div data-testid="tool-hand" /> }));
vi.mock("./PreviewContextMenu", () => ({ PreviewContextMenu: () => <div data-testid="frame-menu" /> }));
vi.mock("./BriefMarks", () => ({ BriefMarks: () => <div data-testid="brief-marks" /> }));
// A frame worth a context menu in Editing, so its absence in Screening is the
// mode's doing and not an empty selection's.
vi.mock("../commands/cropCommands", async (importActual) => ({
  ...(await importActual<typeof import("../commands/cropCommands")>()),
  canEditCrop: () => true,
}));

import { PreviewSurface } from "./PreviewSurface";

const TOOLS = ["tool-text", "tool-gizmo", "tool-crop", "tool-hand"];

beforeEach(() => {
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ groups: [compositionFixture({ id: "comp-group" })] }));
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    useProjectStore.getState().apply(null);
  });
});

describe("PreviewSurface canvas tools by mode", () => {
  it("mounts no canvas tool and no frame menu in Screening, and keeps the brief marks", () => {
    const { container } = render(<PreviewSurface hasContent screening />);
    for (const id of TOOLS) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.getByTestId("brief-marks")).toBeTruthy();

    const surface = container.querySelector(".preview-video")!;
    const opened = fireEvent.contextMenu(surface);
    // Not claimed: the platform's own menu, if any, is what a right-click gets.
    expect(opened).toBe(true);
    expect(screen.queryByTestId("frame-menu")).toBeNull();
  });

  it("mounts them in Editing", () => {
    const { container } = render(<PreviewSurface hasContent />);
    for (const id of TOOLS) expect(screen.getByTestId(id), id).toBeTruthy();
    expect(screen.queryByTestId("brief-marks")).toBeNull();
    fireEvent.contextMenu(container.querySelector(".preview-video")!);
    expect(screen.getByTestId("frame-menu")).toBeTruthy();
  });
});
