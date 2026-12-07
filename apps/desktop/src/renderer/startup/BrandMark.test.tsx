// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import iconSvg from "../public/icons/icon.svg?raw";
import { BRAND_MARK, BrandMark } from "./BrandMark";

afterEach(cleanup);

describe("BrandMark", () => {
  it("draws the geometry the packaged icon is rasterized from", () => {
    const icon = new DOMParser().parseFromString(iconSvg, "image/svg+xml");
    const iconPaths = [...icon.querySelectorAll("path")].map((path) =>
      path.getAttribute("d"),
    );
    const iconShifts = [...icon.querySelectorAll("g[transform]")].map((g) =>
      g.getAttribute("transform"),
    );

    for (const d of [
      ...BRAND_MARK.letters,
      BRAND_MARK.aboveCut,
      BRAND_MARK.belowCut,
      BRAND_MARK.blade,
    ]) {
      expect(iconPaths).toContain(d);
    }
    expect(iconShifts).toEqual([BRAND_MARK.upperShift, BRAND_MARK.lowerShift]);
  });

  it("clips each half to its own side of the cut", () => {
    const { container } = render(<BrandMark />);
    const clipOf = (half: string) => {
      const ref = container
        .querySelector(`.${half} .brand-mark-letters`)
        ?.getAttribute("clip-path");
      const id = ref?.match(/^url\(#(.+)\)$/)?.[1] ?? "";
      return container
        .querySelector(`[id="${id}"] path`)
        ?.getAttribute("d");
    };

    expect(clipOf("brand-mark-upper")).toBe(BRAND_MARK.aboveCut);
    expect(clipOf("brand-mark-lower")).toBe(BRAND_MARK.belowCut);
  });
});
