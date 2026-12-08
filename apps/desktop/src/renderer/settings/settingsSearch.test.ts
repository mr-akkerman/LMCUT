// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { applySettingsSearch } from "./settingsSearch";

function page(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

const hidden = (pane: HTMLElement) =>
  [...pane.querySelectorAll("[data-search-miss]")].map((e) => e.getAttribute("data-k"));

describe("settings search", () => {
  const general = () =>
    page(`
      <section class="settings-section" data-k="basics"><h3>Basics</h3><span>Auto-open last project</span></section>
      <section class="settings-section" data-k="timeline"><h3>Timeline</h3><span>Mouse wheel</span>
        <section class="settings-section" data-k="nested">Snapping strength</section>
      </section>`);

  it("hides the sections that do not match and counts the ones that do", () => {
    const pane = general();
    expect(applySettingsSearch(pane, "  WHEEL ", "General")).toBe(1);
    expect(hidden(pane)).toEqual(["basics"]);
  });

  it("finds text in a nested section through its top-level card", () => {
    const pane = general();
    expect(applySettingsSearch(pane, "snapping", "General")).toBe(1);
    expect(hidden(pane)).toEqual(["basics"]);
  });

  it("shows a whole page when its header line matches", () => {
    const pane = general();
    pane.insertAdjacentHTML(
      "afterbegin",
      `<header class="settings-page-header"><h3>General</h3><p>Startup and editing habits</p></header>`,
    );
    expect(applySettingsSearch(pane, "habits", "General")).toBe(2);
    expect(hidden(pane)).toEqual([]);
  });

  it("shows a whole page when the query names it", () => {
    const pane = general();
    expect(applySettingsSearch(pane, "gener", "General")).toBe(2);
    expect(hidden(pane)).toEqual([]);
  });

  it("clears every mark on an empty query", () => {
    const pane = general();
    applySettingsSearch(pane, "wheel", "General");
    expect(applySettingsSearch(pane, "", "General")).toBe(0);
    expect(hidden(pane)).toEqual([]);
  });

  it("filters a table section row by row", () => {
    const pane = page(`
      <section class="settings-section" data-k="keys"><p>Manage shortcuts</p><table><tbody>
        <tr class="keybindings-row" data-k="save"><td>Save</td></tr>
        <tr class="keybindings-row" data-k="undo"><td>Undo</td></tr>
        <tr class="keybindings-row" data-k="redo"><td>Redo</td></tr>
      </tbody></table></section>`);
    expect(applySettingsSearch(pane, "do", "Keyboard")).toBe(2);
    expect(hidden(pane)).toEqual(["save"]);
    // Text outside the rows keeps the table whole rather than emptying it.
    expect(applySettingsSearch(pane, "manage", "Keyboard")).toBe(1);
    expect(hidden(pane)).toEqual([]);
  });

  it("counts a page without section cards as one unit", () => {
    const pane = page(`<div>Endpoint URL</div>`);
    expect(applySettingsSearch(pane, "endpoint", "Video understanding")).toBe(1);
    expect(applySettingsSearch(pane, "zzz", "Video understanding")).toBe(0);
  });
});
