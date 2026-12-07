// The range dragged on Screening's lanes is session state of one project: an
// edit of the same project keeps it, another project or a close drops it.
import { afterEach, describe, expect, it } from "vitest";

import { summaryFixture } from "../testing/summaryFixture";
import { useProjectStore } from "./projectStore";
import { screeningRange, setScreeningRange, useScreeningRange } from "./screeningRangeStore";

const RANGE = { composition_id: "comp-root", t_us: 0, end_t_us: 40_000 };

afterEach(() => {
  useProjectStore.getState().apply(null);
  setScreeningRange(null);
});

describe("screening range", () => {
  it("keeps the range through an edit of the same project", () => {
    const root = { duration_us: 1_000_000 };
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1", root }));
    setScreeningRange(RANGE);
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1", name: "renamed", root }));
    expect(screeningRange()).toEqual(RANGE);
  });

  it("drops it when another project opens or the project closes", () => {
    useProjectStore.getState().apply(summaryFixture({ project_id: "p1" }));
    setScreeningRange(RANGE);
    useProjectStore.getState().apply(summaryFixture({ project_id: "p2" }));
    expect(screeningRange()).toBeNull();
    setScreeningRange(RANGE);
    useProjectStore.getState().apply(null);
    expect(screeningRange()).toBeNull();
  });

  it("does not publish an equal range again", () => {
    setScreeningRange(RANGE);
    const held = useScreeningRange.getState().range;
    setScreeningRange({ ...RANGE });
    expect(useScreeningRange.getState().range).toBe(held);
  });
});
