import { describe, it, expect } from "vitest";
import { stitchToggleState } from "./stitchEligibility";

type Composition = NonNullable<Parameters<typeof stitchToggleState>[1]>;
const layer = (id: string, t0: number, t1: number) =>
  ({ id, t_start_us: t0, t_end_us: t1, kind: "VideoClip" }) as Composition["tracks"][number]["layers"][number];
function composition(links: { id: string; layer_ids: string[] }[]): Composition {
  return {
    tracks: [{ layers: [layer("a", 0, 1_000_000), layer("b", 1_000_000, 2_000_000), layer("c", 3_000_000, 4_000_000)] }] as Composition["tracks"],
    links,
    fps_num: 30,
    fps_den: 1,
  };
}

describe("stitchToggleState", () => {
  it("two selected clips that sit end to start can be stitched", () => {
    expect(stitchToggleState(new Set(["a", "b"]), composition([]))).toBe("stitch");
  });
  it("a selection inside a stitch unstitches it", () => {
    const stitched = composition([{ id: "L", layer_ids: ["a", "b"] }]);
    expect(stitchToggleState(new Set(["a", "b"]), stitched)).toBe("unstitch");
    expect(stitchToggleState(new Set(["a"]), stitched)).toBe("unstitch");
  });
  it("clips with a gap between them, or a single plain clip, offer nothing", () => {
    expect(stitchToggleState(new Set(["b", "c"]), composition([]))).toBe("none");
    expect(stitchToggleState(new Set(["a"]), composition([]))).toBe("none");
  });
});
