import { describe, expect, it } from "vitest";
import { HEADER_SQUEEZE_STEPS, squeezeTokens } from "./useHeaderSqueeze";

describe("header squeeze steps", () => {
  it("each level keeps every step before it, in order", () => {
    expect(squeezeTokens(0)).toBe("");
    for (let level = 1; level <= HEADER_SQUEEZE_STEPS.length; level += 1) {
      const tokens = squeezeTokens(level).split(" ");
      expect(tokens).toEqual(HEADER_SQUEEZE_STEPS.slice(0, level));
    }
  });

  it("the project name gives way before the mode labels, and the language toggle last", () => {
    const order = [...HEADER_SQUEEZE_STEPS];
    expect(order.indexOf("name")).toBeLessThan(order.indexOf("modes"));
    expect(order.at(-1)).toBe("tight");
  });
});
