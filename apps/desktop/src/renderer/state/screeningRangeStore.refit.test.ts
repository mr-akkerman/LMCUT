// The lane strip's range is refit on every summary of the same project:
// one that keeps the film's length clips a range already past its end too.
import { afterEach, describe, expect, it } from "vitest";

import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { useProjectStore } from "./projectStore";
import { screeningRange, setScreeningRange } from "./screeningRangeStore";

const RANGE = { composition_id: ROOT_ID, t_us: 4_000_000, end_t_us: 8_000_000 };

function film(durationUs: number, name: string): void {
  useProjectStore.getState().apply(summaryFixture({ project_id: "p1", name, root: { duration_us: durationUs } }));
}

afterEach(() => {
  useProjectStore.getState().apply(null);
  setScreeningRange(null);
});

describe("the screening range on an edit that keeps the film's length", () => {
  it("clips a range that already runs past the end", () => {
    film(6_000_000, "before");
    setScreeningRange(RANGE);
    film(6_000_000, "renamed");
    expect(screeningRange()).toEqual({ ...RANGE, end_t_us: 6_000_000 });
  });

  it("drops a range that starts at or past the end", () => {
    film(3_000_000, "before");
    setScreeningRange(RANGE);
    film(3_000_000, "renamed");
    expect(screeningRange()).toBeNull();
  });

  it("keeps a range the film holds", () => {
    film(10_000_000, "before");
    setScreeningRange(RANGE);
    film(10_000_000, "renamed");
    expect(screeningRange()).toEqual(RANGE);
  });
});
