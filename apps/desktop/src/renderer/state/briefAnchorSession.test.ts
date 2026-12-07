// The point anchor and the picked brief are session state of one project: a
// switch to another project, or a close, drops them; an edit of the same
// project keeps them.
import { afterEach, describe, expect, it } from "vitest";

import { summaryFixture } from "../testing/summaryFixture";
import { armPointAnchor, clearPendingPoint, setPendingPoint, useBriefAnchor } from "./briefAnchorStore";
import { selectBrief, selectedBriefId } from "./briefSelectionStore";
import { useProjectStore } from "./projectStore";

const POINT = { composition_id: "comp-root", t_us: 0, x: 0.5, y: 0.5 };

afterEach(() => {
  useProjectStore.getState().apply(null);
  clearPendingPoint();
  selectBrief(null);
});

describe("brief anchor and selection across projects", () => {
  it("keeps the pending point and the picked brief through an edit of the same project", () => {
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1" }));
    setPendingPoint(POINT);
    selectBrief("b1");
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1", name: "renamed" }));
    expect(useBriefAnchor.getState().pending).toEqual(POINT);
    expect(selectedBriefId()).toBe("b1");
  });

  it("drops them when another project opens", () => {
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1" }));
    setPendingPoint(POINT);
    armPointAnchor();
    selectBrief("b1");
    useProjectStore.getState().apply(summaryFixture({ project_id: "p2" }));
    expect(useBriefAnchor.getState()).toMatchObject({ pending: null, armed: false });
    expect(selectedBriefId()).toBeNull();
  });

  it("drops them when the project closes", () => {
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1" }));
    setPendingPoint(POINT);
    selectBrief("b1");
    useProjectStore.getState().apply(null);
    expect(useBriefAnchor.getState().pending).toBeNull();
    expect(selectedBriefId()).toBeNull();
  });
});
