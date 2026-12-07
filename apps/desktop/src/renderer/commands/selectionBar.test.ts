// @vitest-environment jsdom
// The selection bar's set lives on the command definitions: the registry
// answers it from whatever providers are mounted, in rank order, and each
// entry's enabled state is the command's own.
import { afterEach, describe, expect, it } from "vitest";
import { Link } from "lucide-react";

import type { LayerSummary, TrackSummary } from "../ipc";
import type { HandlerMap } from "../shortcuts";
import { closeBriefComposer, useBriefComposer } from "../state/briefComposerStore";
import { useProjectStore } from "../state/projectStore";
import { clearLayerSelection, setLayerSelection } from "../state/selectionStore";
import en from "../i18n/locales/en-US";
import { summaryFixture } from "../testing/summaryFixture";
import { buildAppCommands, MENU_ONLY_COMMAND_IDS, type MenuCommandDeps } from "./appCommands";
import { registerCommandProvider, selectionBarCommands, type CommandDef } from "./registry";
import { useRateEditRequest } from "./retimeCommands";

const noop = () => {};
const handlers: HandlerMap = {
  splitAtPlayhead: noop,
  rippleDeleteSelected: noop,
  deleteSelected: noop,
  groupSelected: noop,
  undo: noop,
};
const menu = Object.fromEntries(MENU_ONLY_COMMAND_IDS.map((id) => [id, noop])) as MenuCommandDeps;
const flags = { busy: false, canUndo: true, canRedo: false, exportLocked: false };

function clip(id: string, kind: string): LayerSummary {
  return {
    id, label: id, kind, enabled: true, locked: false, effects: [], color_hint: "",
    t_start_us: 0, t_end_us: 2_000_000,
    params: kind === "Color" ? { kind } : { kind, src_in_us: 0, src_out_us: 2_000_000 },
  } as unknown as LayerSummary;
}

function project(layers: LayerSummary[]) {
  const tracks = [{ id: "t1", label: null, enabled: true, locked: false, layers }] as TrackSummary[];
  useProjectStore.getState().apply(summaryFixture({ root: { tracks, duration_us: 10_000_000 } }));
}

function lookup(dotted: string): unknown {
  return dotted.split(".").reduce<unknown>((acc, k) => (acc as Record<string, unknown> | undefined)?.[k], en);
}

const unregister: Array<() => void> = [];
afterEach(() => {
  for (const u of unregister.splice(0)) u();
  clearLayerSelection();
  closeBriefComposer();
  useRateEditRequest.setState({ layerId: null });
  useProjectStore.getState().apply(null);
});

describe("the selection bar's commands", () => {
  it("are the commands that declare a place on the bar, in rank order", () => {
    unregister.push(registerCommandProvider(() => buildAppCommands(handlers, menu, flags)));
    // The link toggle is another provider's, as the Timeline's is.
    const link: CommandDef = {
      id: "toggleLinkSelected",
      labelKey: "actions.toggle_link_selected",
      selectionBar: { rank: 30, labelKey: () => "selection_bar.link", icon: () => Link },
      run: noop,
    };
    unregister.push(registerCommandProvider(() => [link]));
    expect(selectionBarCommands().map((c) => c.id)).toEqual([
      "splitAtPlayhead",
      "rippleDeleteSelected",
      "toggleLinkSelected",
      "groupSelected",
      "applyDefaultTransition",
      "retimeSelected",
      "newBriefOnClip",
    ]);
  });

  it("leave out what no mounted provider answers for", () => {
    unregister.push(registerCommandProvider(() => buildAppCommands(handlers, menu, flags)));
    expect(selectionBarCommands().map((c) => c.id)).not.toContain("toggleLinkSelected");
  });

  it("name themselves with keys every locale resolves", () => {
    for (const c of buildAppCommands(handlers, menu, flags)) {
      if (!c.selectionBar) continue;
      const key = c.selectionBar.labelKey;
      expect(typeof lookup(typeof key === "function" ? key() : key), c.id).toBe("string");
      expect(typeof lookup(c.labelKey), c.id).toBe("string");
    }
  });

  it("are enabled by the commands' own gates, read live", () => {
    const defs = buildAppCommands(handlers, menu, flags);
    const byId = (id: string) => defs.find((d) => d.id === id)!;
    project([clip("v1", "VideoClip"), clip("c1", "Color")]);
    expect(byId("retimeSelected").enabled!()).toBe(false);
    expect(byId("newBriefOnClip").enabled!()).toBe(false);

    setLayerSelection("c1", ["c1"]);
    // A Color clip has no content clock to retime, but a brief can be about it.
    expect(byId("retimeSelected").enabled!()).toBe(false);
    expect(byId("newBriefOnClip").enabled!()).toBe(true);

    setLayerSelection("v1", ["v1"]);
    expect(byId("retimeSelected").enabled!()).toBe(true);
  });

  it("open the new-brief popover on the clip, and the rate field on the clip", () => {
    const defs = buildAppCommands(handlers, menu, flags);
    project([clip("v1", "VideoClip")]);
    setLayerSelection("v1", ["v1"]);
    void defs.find((d) => d.id === "newBriefOnClip")!.run();
    expect(useBriefComposer.getState()).toMatchObject({ open: true, anchor: "clip" });
    void defs.find((d) => d.id === "retimeSelected")!.run();
    expect(useRateEditRequest.getState().layerId).toBe("v1");
  });
});
