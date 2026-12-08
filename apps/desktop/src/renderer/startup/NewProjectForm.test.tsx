// @vitest-environment jsdom
//
// Covers the New Project dialog's canvas half (exported from StartupScreen.tsx):
// format, resolution and frame rate as independent choices, the custom
// width/height pair behind the "Custom" format, and the size rule gating Create.
// The cases create the combinations those choices exist for — 4K at 25 fps, a
// vertical canvas, an NTSC rate.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const ipc = vi.hoisted(() => ({
  projectNewWorkspace: vi.fn(),
  recentsLastNewProjectParent: vi.fn(),
}));

vi.mock("../ipc", async (importActual) => {
  const actual = await importActual<typeof import("../ipc")>();
  return { ...actual, ...ipc };
});
// The form asks for a fallback parent folder on mount; both bridges reach through
// `window.api`, which does not exist under jsdom.
vi.mock("@/bridge/dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@/bridge/path", () => ({
  documentDir: vi.fn(async () => "C:\\Docs"),
  join: vi.fn(),
  tempDir: vi.fn(),
}));

import i18n from "../i18n";
import { NewProjectForm } from "./StartupScreen";

const onCancel = vi.fn();
const onCreated = vi.fn();

/// Create stays inert until the dialog has a legal name AND a parent folder, so
/// every case that reaches the button fills the name in first. The parent arrives
/// on its own from the mocked recents lookup.
async function renderForm(user: ReturnType<typeof userEvent.setup>) {
  render(<NewProjectForm onCancel={onCancel} onCreated={onCreated} />);
  await waitFor(() => expect(screen.getByText("C:\\Projects")).toBeTruthy());
  await user.type(screen.getByLabelText("Project name"), "Demo");
}

/// Choices are radio buttons (format, resolution, rate), named by what they make.
async function pick(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole("radio", { name }));
}

/// Base UI's NumberField appends to whatever is already there, so clear first.
async function typeSize(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  value: string,
) {
  const field = screen.getByLabelText(label);
  await user.clear(field);
  await user.type(field, value);
}

function createButton() {
  return screen.getByRole("button", { name: "Create" });
}

// Base UI's Select portals its popup outside the render container, so drop
// whatever `cleanup()` leaves on the body before the next test queries roles.
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});
beforeEach(async () => {
  await i18n.changeLanguage("en-US");
  onCancel.mockReset();
  onCreated.mockReset();
  ipc.projectNewWorkspace.mockReset().mockResolvedValue("C:\\Projects\\Demo");
  ipc.recentsLastNewProjectParent.mockReset().mockResolvedValue("C:\\Projects");
});

describe("NewProjectForm canvas", () => {
  it("opens on the shared default pair, not on Custom", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    expect(screen.getByRole("radio", { name: "16:9 Landscape" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "1080p (1920 × 1080)" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "60 fps" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("new-project-summary").textContent).toContain("1920 × 1080");
    // The default is on the grid, so the custom fields stay out of the way.
    expect(screen.queryByLabelText("Width")).toBeNull();
  });

  it("moves through a choice group with the arrow keys", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    screen.getByRole("radio", { name: "16:9 Landscape" }).focus();
    await user.keyboard("{ArrowRight}");
    const vertical = screen.getByRole("radio", { name: "9:16 Vertical" });
    expect(vertical.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(vertical);
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("radio", { name: "Custom" }).getAttribute("aria-checked")).toBe("true");
  });

  it("opens on the format the start screen picked", async () => {
    const user = userEvent.setup();
    render(<NewProjectForm initialFormat="vertical" onCancel={onCancel} onCreated={onCreated} />);
    await waitFor(() => expect(screen.getByText("C:\\Projects")).toBeTruthy());
    await user.type(screen.getByLabelText("Project name"), "Demo");
    await user.click(createButton());

    await waitFor(() => expect(ipc.projectNewWorkspace).toHaveBeenCalledTimes(1));
    expect(ipc.projectNewWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ canvas: { width: 1080, height: 1920, fpsNum: 60, fpsDen: 1 } }),
    );
  });

  /// Size and rate are independent: 4K at 25 fps is two clicks.
  it("creates a resolution and rate picked separately", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "4K (3840 × 2160)");
    await pick(user, "25 fps (PAL)");
    await user.click(createButton());

    await waitFor(() => expect(ipc.projectNewWorkspace).toHaveBeenCalledTimes(1));
    expect(ipc.projectNewWorkspace).toHaveBeenCalledWith({
      parentFolder: "C:\\Projects",
      name: "Demo",
      canvas: { width: 3840, height: 2160, fpsNum: 25, fpsDen: 1 },
    });
  });

  it("keeps the resolution step when the format changes", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "4K (3840 × 2160)");
    await pick(user, "9:16 Vertical");
    await user.click(createButton());

    await waitFor(() => expect(ipc.projectNewWorkspace).toHaveBeenCalledTimes(1));
    expect(ipc.projectNewWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ canvas: { width: 2160, height: 3840, fpsNum: 60, fpsDen: 1 } }),
    );
  });

  it("sends the exact rational, not the rounded label", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    expect(screen.queryByRole("radio", { name: "29.97 fps (NTSC)" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "More…" }));
    await pick(user, "29.97 fps (NTSC)");
    await user.click(createButton());

    await waitFor(() => expect(ipc.projectNewWorkspace).toHaveBeenCalledTimes(1));
    expect(ipc.projectNewWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        canvas: { width: 1920, height: 1080, fpsNum: 30_000, fpsDen: 1001 },
      }),
    );
  });

  it("creates a typed size through Custom", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "Custom");
    await typeSize(user, "Width", "1000");
    await typeSize(user, "Height", "600");
    await user.click(createButton());

    await waitFor(() => expect(ipc.projectNewWorkspace).toHaveBeenCalledTimes(1));
    expect(ipc.projectNewWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({
        canvas: { width: 1000, height: 600, fpsNum: 60, fpsDen: 1 },
      }),
    );
  });

  it("hides the size fields until Custom is chosen, and creates nothing on its own", async () => {
    const user = userEvent.setup();
    await renderForm(user);
    expect(screen.queryByLabelText("Width")).toBeNull();

    await pick(user, "Custom");
    expect(screen.getByLabelText("Width")).toBeTruthy();
    expect(screen.getByLabelText("Height")).toBeTruthy();
    // Custom starts from the size already shown, so the preview does not jump.
    expect(screen.getByTestId("new-project-summary").textContent).toContain("1920 × 1080");
    expect(ipc.projectNewWorkspace).not.toHaveBeenCalled();
  });

  it("picking a format leaves custom mode", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "Custom");
    await pick(user, "1:1 Square");

    expect(screen.queryByLabelText("Width")).toBeNull();
    expect(screen.getByTestId("new-project-summary").textContent).toContain("1080 × 1080");
  });
});

/// Same rule as Settings › Canvas, from the same validator — but with no Apply
/// button to hold a bad size back, an invalid size has to gate Create.
describe("NewProjectForm custom size validation", () => {
  it("blocks Create on an odd dimension rather than letting export shave a pixel", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "Custom");
    await typeSize(user, "Width", "1921");

    expect(screen.getByRole("alert").textContent).toContain("even numbers");
    expect(createButton().hasAttribute("disabled")).toBe(true);
  });

  it("blocks Create past the 8K ceiling", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "Custom");
    await typeSize(user, "Width", "9000");

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(createButton().hasAttribute("disabled")).toBe(true);
  });

  it("blocks Create below the floor", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "Custom");
    await typeSize(user, "Height", "8");

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(createButton().hasAttribute("disabled")).toBe(true);
  });

  /// Leaving Custom for a format has to clear the fault too — otherwise a size
  /// the user has already abandoned would keep Create switched off.
  it("clears the fault when a format replaces the bad size", async () => {
    const user = userEvent.setup();
    await renderForm(user);

    await pick(user, "Custom");
    await typeSize(user, "Width", "1921");
    expect(createButton().hasAttribute("disabled")).toBe(true);

    await pick(user, "16:9 Landscape");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(createButton().hasAttribute("disabled")).toBe(false);
  });
});
