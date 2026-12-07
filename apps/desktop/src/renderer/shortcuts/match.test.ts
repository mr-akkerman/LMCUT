import { describe, expect, it } from "vitest";

import {
  bindingsEqual,
  eventToBinding,
  matchEvent,
  parseBinding,
  resolveAccelerator,
} from "./match";

// Both platform branches are exercised through the explicit `mac` parameter —
// same pattern as platform.ts's classifyOS, no DOM or module mocking involved.
describe("resolveAccelerator", () => {
  it("renders text with plus separators on Windows/Linux", () => {
    expect(resolveAccelerator("Mod+Shift+S", false)).toBe("Ctrl+Shift+S");
    expect(resolveAccelerator("Mod+K", false)).toBe("Ctrl+K");
    expect(resolveAccelerator("Ctrl+Alt+O", false)).toBe("Ctrl+Alt+O");
  });

  it("renders the macOS compact glyph run", () => {
    expect(resolveAccelerator("Mod+Shift+S", true)).toBe("⇧⌘S");
    expect(resolveAccelerator("Mod+K", true)).toBe("⌘K");
    expect(resolveAccelerator("Ctrl+Alt+O", true)).toBe("⌃⌥O");
  });

  it("normalises modifier order to the platform canon", () => {
    expect(resolveAccelerator("Shift+Alt+K", false)).toBe("Alt+Shift+K");
    expect(resolveAccelerator("Shift+Ctrl+Alt+K", true)).toBe("⌃⌥⇧K");
  });

  it("renders arrows as glyphs on every platform", () => {
    expect(resolveAccelerator("Alt+ArrowLeft", false)).toBe("Alt+←");
    expect(resolveAccelerator("Alt+Shift+ArrowRight", true)).toBe("⌥⇧→");
    expect(resolveAccelerator("ArrowUp", false)).toBe("↑");
  });

  it("renders named punctuation as the character it types", () => {
    expect(resolveAccelerator("Ctrl+Shift+Period", false)).toBe("Ctrl+Shift+.");
    expect(resolveAccelerator("Ctrl+Shift+Comma", true)).toBe("⌃⇧,");
    expect(resolveAccelerator("Backquote", false)).toBe("`");
  });

  it("uses macOS key glyphs only on macOS", () => {
    expect(resolveAccelerator("Delete", true)).toBe("⌦");
    expect(resolveAccelerator("Delete", false)).toBe("Delete");
    expect(resolveAccelerator("Mod+Backspace", true)).toBe("⌘⌫");
    expect(resolveAccelerator("Escape", false)).toBe("Escape");
  });

  it("keeps Space and other named keys textual", () => {
    expect(resolveAccelerator("Space", true)).toBe("Space");
    expect(resolveAccelerator("Space", false)).toBe("Space");
    expect(resolveAccelerator("Home", true)).toBe("Home");
    expect(resolveAccelerator("F1", false)).toBe("F1");
  });

  it("uppercases single letters and shows unknown modifiers verbatim", () => {
    expect(resolveAccelerator("Mod+s", false)).toBe("Ctrl+S");
    expect(resolveAccelerator("Hyper+K", false)).toBe("Hyper+K");
    expect(resolveAccelerator("", false)).toBe("");
  });
});

// A keydown as `matchEvent` / `eventToBinding` read it, with `spec`'s
// modifiers (so `Mod` lands on whichever key the platform maps it to).
function keydown(spec: string, key: string, code: string): KeyboardEvent {
  const b = parseBinding(spec);
  return {
    key, code, ctrlKey: b.ctrl, metaKey: b.meta, shiftKey: b.shift, altKey: b.alt,
  } as KeyboardEvent;
}

describe("digit bindings", () => {
  // AZERTY's unshifted digit row types `&`, `é`, `"`; the key is still Digit1-3.
  it("match the digit row by physical key on a layout that types no digit there", () => {
    const mod1 = parseBinding("Mod+1");
    expect(matchEvent(mod1, keydown("Mod+1", "&", "Digit1"))).toBe(true);
    expect(matchEvent(parseBinding("Mod+2"), keydown("Mod+2", "é", "Digit2"))).toBe(true);
    expect(matchEvent(mod1, keydown("Mod+1", "1", "Digit1"))).toBe(true);
  });

  it("do not match another physical key that types the digit's neighbour", () => {
    const mod1 = parseBinding("Mod+1");
    expect(matchEvent(mod1, keydown("Mod+1", "é", "Digit2"))).toBe(false);
    expect(matchEvent(mod1, keydown("Mod+1", "&", "KeyQ"))).toBe(false);
    // Modifiers still have to agree: Shift+Mod on the 1 key is not Mod+1.
    expect(matchEvent(mod1, keydown("Mod+Shift+1", "1", "Digit1"))).toBe(false);
  });

  it("match the numpad digit only while it types the digit", () => {
    const mod1 = parseBinding("Mod+1");
    expect(matchEvent(mod1, keydown("Mod+1", "1", "Numpad1"))).toBe(true);
    // Num Lock off: the same key is End.
    expect(matchEvent(mod1, keydown("Mod+1", "End", "Numpad1"))).toBe(false);
  });

  it("fall back to the typed character when the event carries no code", () => {
    expect(matchEvent(parseBinding("Mod+1"), keydown("Mod+1", "1", ""))).toBe(true);
    expect(matchEvent(parseBinding("Mod+1"), keydown("Mod+1", "&", ""))).toBe(false);
  });

  it("capture the digit row as the digit whatever the layout types", () => {
    expect(eventToBinding(keydown("Mod+1", "&", "Digit1"))).toBe("Mod+1");
    expect(eventToBinding(keydown("Mod+1", "1", "Digit1"))).toBe("Mod+1");
    expect(bindingsEqual(eventToBinding(keydown("Mod+2", "é", "Digit2"))!, "Mod+2")).toBe(true);
  });

  it("leave letters matched by the character typed", () => {
    // AZERTY's A sits where QWERTY's Q is: a binding on A follows the label.
    expect(matchEvent(parseBinding("Mod+A"), keydown("Mod+A", "a", "KeyQ"))).toBe(true);
  });
});
