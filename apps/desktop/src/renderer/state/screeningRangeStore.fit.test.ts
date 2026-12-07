// The lane strip's range stays inside the film: an edit that shortens the root
// (the agent's, an undo) clips the range's end to the new end and drops a
// range the film no longer reaches, so a new range brief never lands past it.
import { afterEach, describe, expect, it } from "vitest";

import { anchorPlace } from "../shell/briefComposerModel";
import { ROOT_ID, summaryFixture } from "../testing/summaryFixture";
import { useProjectStore } from "./projectStore";
import { fitScreeningRange, screeningRange, setScreeningRange } from "./screeningRangeStore";

const FILM_US = 10_000_000;
const RANGE = { composition_id: ROOT_ID, t_us: 4_000_000, end_t_us: 8_000_000 };

function film(durationUs: number): void {
  useProjectStore.getState().apply(summaryFixture({ project_id: "p1", root: { duration_us: durationUs } }));
}

afterEach(() => {
  useProjectStore.getState().apply(null);
  setScreeningRange(null);
});

describe("the screening range when the film changes length", () => {
  it("clips the end to the new end of a film that got shorter", () => {
    film(FILM_US);
    setScreeningRange(RANGE);
    film(6_000_000);
    expect(screeningRange()).toEqual({ ...RANGE, end_t_us: 6_000_000 });
  });

  it("drops the range when the film now ends at or before its start", () => {
    film(FILM_US);
    setScreeningRange(RANGE);
    film(RANGE.t_us);
    expect(screeningRange()).toBeNull();

    setScreeningRange(null);
    film(FILM_US);
    setScreeningRange(RANGE);
    film(1_000_000);
    expect(screeningRange()).toBeNull();
  });

  it("leaves the range as it is when the film gets longer", () => {
    film(FILM_US);
    setScreeningRange(RANGE);
    film(2 * FILM_US);
    expect(screeningRange()).toEqual(RANGE);
  });

  it("gives a new range brief no place past the film's end", () => {
    film(FILM_US);
    setScreeningRange(RANGE);
    film(6_000_000);
    const summary = useProjectStore.getState().summary;
    const place = anchorPlace("range", { summary, playheadUs: 0, pending: null, range: screeningRange(), clipLayerId: null });
    expect(place).toEqual({ kind: "range", composition_id: ROOT_ID, t_us: RANGE.t_us, end_t_us: 6_000_000 });

    film(2_000_000);
    expect(anchorPlace("range", { summary: useProjectStore.getState().summary, playheadUs: 0, pending: null, range: screeningRange(), clipLayerId: null })).toBeNull();
  });
});

describe("fitScreeningRange", () => {
  it("passes a range on a composition the summary does not hold", () => {
    const other = { ...RANGE, composition_id: "elsewhere" };
    expect(fitScreeningRange(other, summaryFixture({ root: { duration_us: 1_000_000 } }))).toBe(other);
  });

  it("passes a range the film still holds", () => {
    expect(fitScreeningRange(RANGE, summaryFixture({ root: { duration_us: RANGE.end_t_us } }))).toBe(RANGE);
  });
});
