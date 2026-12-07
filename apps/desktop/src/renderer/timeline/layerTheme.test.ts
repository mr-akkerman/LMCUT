import { describe, expect, it } from "vitest";
import { timelineLayerTheme } from "./layerTheme";

describe("timelineLayerTheme", () => {
  it("uses a stable low-chroma palette for content layers", () => {
    expect(timelineLayerTheme("VideoClip", "#ff0000")).toEqual({
      surface: "#1b1e23",
      accent: "#8792a3",
    });
    expect(timelineLayerTheme("Audio", "#00ff00")).toEqual({
      surface: "#11262a",
      accent: "#3fb6c6",
    });
  });

  it("preserves the real fill for color layers", () => {
    expect(timelineLayerTheme("Color", "#123456")).toEqual({
      surface: "#123456",
      accent: "transparent",
    });
  });
});
