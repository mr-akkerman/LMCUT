// @vitest-environment jsdom
// Screening's player draws the root (ADR 0169 § What each mode shows) while
// the Editing preview keeps its own target: the lock and the focus are left
// as they were, and Editing finds them on return.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

import { compositionFixture, ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { previewRenderTargetId, useCompositionAnchorStore } from "../state/compositionAnchorStore";
import { useProjectStore } from "../state/projectStore";

const mounts = vi.hoisted(() => ({ targets: [] as Array<string | null> }));
vi.mock("../render/PixiPreview", async () => {
  const { forwardRef, useEffect } = await import("react");
  const { previewRenderTargetId: read, usePreviewRenderTargetId: use } = await import("../state/compositionAnchorStore");
  return {
    // What the canvas reads at mount, imperatively, as the compositor does.
    PixiPreview: forwardRef(function Stub() {
      useEffect(() => { mounts.targets.push(read()); }, []);
      return <span data-testid="drawn">{use()}</span>;
    }),
  };
});
vi.mock("./SafeAreaGuides", () => ({ SafeAreaGuidesHost: () => null }));
vi.mock("./AgentPresenceFrame", () => ({ AgentPresenceFrame: () => null }));
vi.mock("./TextToolOverlay", () => ({ TextToolOverlayHost: () => null }));
vi.mock("./TransformGizmo", () => ({ TransformGizmoHost: () => null }));
vi.mock("./CropOverlay", () => ({ CropOverlayHost: () => null }));
vi.mock("./PreviewHandTool", () => ({ PreviewHandTool: () => null }));
vi.mock("./BriefMarks", () => ({ BriefMarks: () => <div data-testid="brief-marks" /> }));

import { PreviewSurface } from "./PreviewSurface";

const GROUP = "comp-group";

beforeEach(() => {
  mounts.targets = [];
  act(() => {
    useProjectStore.getState().apply(summaryFixture({ groups: [compositionFixture({ id: GROUP })] }));
    // Editing is locked to the Group and focused on it.
    useCompositionAnchorStore.setState({ focusedId: GROUP, previewTargetId: GROUP });
  });
});

afterEach(() => {
  cleanup();
  act(() => {
    useCompositionAnchorStore.setState({ focusedId: null, previewTargetId: null });
    useProjectStore.getState().apply(null);
  });
});

describe("PreviewSurface in Screening", () => {
  it("draws the root from its first frame while Editing's target is a Group", () => {
    expect(previewRenderTargetId()).toBe(GROUP);
    render(<PreviewSurface hasContent screening />);
    expect(screen.getByTestId("drawn").textContent).toBe(ROOT_ID);
    expect(mounts.targets).toEqual([ROOT_ID]);
    expect(previewRenderTargetId()).toBe(ROOT_ID);
    expect(screen.getByTestId("brief-marks")).toBeTruthy();
  });

  it("leaves Editing's lock and focus, which come back when it unmounts", () => {
    const { unmount } = render(<PreviewSurface hasContent screening />);
    expect(useCompositionAnchorStore.getState().previewTargetId).toBe(GROUP);
    expect(useCompositionAnchorStore.getState().focusedId).toBe(GROUP);
    unmount();
    expect(previewRenderTargetId()).toBe(GROUP);
    render(<PreviewSurface hasContent />);
    expect(screen.getByTestId("drawn").textContent).toBe(GROUP);
    expect(mounts.targets).toEqual([ROOT_ID, GROUP]);
    expect(screen.queryByTestId("brief-marks")).toBeNull();
  });

  it("keeps the root through a project switch while Screening is up", () => {
    render(<PreviewSurface hasContent screening />);
    act(() => {
      useProjectStore.getState().apply(summaryFixture({ project_id: "project-2", groups: [compositionFixture({ id: GROUP })] }));
      useCompositionAnchorStore.setState({ focusedId: GROUP });
    });
    expect(screen.getByTestId("drawn").textContent).toBe(ROOT_ID);
  });
});
