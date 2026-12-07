import { describe, expect, it } from "vitest";

import { EDIT_MENU, FILE_MENU, INSERT_MENU, MENU_SPEC, type MenuSection } from "./menuSpec";

// The menu bar gives each action one home (ADR 0169, `docs/ui-structure.md`
// §9): a row that is also reachable from another bar menu, or from the
// surface that owns it, is a duplicate the restructuring removed.

const ids = (section: MenuSection): string[] =>
  section.entries
    .filter((e) => e !== "---")
    .map((e) => (typeof e === "string" ? e : e.id));

describe("menu bar composition", () => {
  it("leaves the modal tools out of Edit: the transport and View carry them", () => {
    const edit = ids(EDIT_MENU);
    for (const tool of ["selectTool", "toggleBladeMode", "selectTextTool", "selectHandTool"]) {
      expect(edit, tool).not.toContain(tool);
    }
  });

  it("gives Edit the timeline edits, the range and the marker", () => {
    const edit = ids(EDIT_MENU);
    for (const id of [
      "splitAtPlayhead",
      "rippleDeleteSelected",
      "toggleLinkSelected",
      "groupSelected",
      "markIn",
      "markOut",
      "clearRange",
      "addMarkerAtPlayhead",
    ]) {
      expect(edit, id).toContain(id);
    }
  });

  it("keeps In before Out, and Clear range right after them", () => {
    const edit = ids(EDIT_MENU);
    expect(edit.indexOf("markOut")).toBe(edit.indexOf("markIn") + 1);
    expect(edit.indexOf("clearRange")).toBe(edit.indexOf("markOut") + 1);
  });

  it("lists no command in two spec-driven menus", () => {
    const seen = new Map<string, string>();
    for (const section of MENU_SPEC) {
      for (const id of ids(section)) {
        expect(seen.get(id), `${id} in ${section.titleKey}`).toBeUndefined();
        seen.set(id, section.titleKey);
      }
    }
  });

  it("puts file operations in File and new layers in Insert", () => {
    expect(ids(FILE_MENU)).toEqual(
      expect.arrayContaining(["importMedia", "save", "export", "openSettings"]),
    );
    expect(ids(INSERT_MENU)).toEqual(
      expect.arrayContaining(["addColorLayer", "addTextLayer", "openMotifPicker"]),
    );
  });

  it("starts and ends no section on a separator, and never doubles one", () => {
    for (const section of MENU_SPEC) {
      const e = section.entries;
      expect(e[0], section.titleKey).not.toBe("---");
      expect(e[e.length - 1], section.titleKey).not.toBe("---");
      e.forEach((entry, i) => {
        if (entry === "---") expect(e[i + 1], section.titleKey).not.toBe("---");
      });
    }
  });
});
