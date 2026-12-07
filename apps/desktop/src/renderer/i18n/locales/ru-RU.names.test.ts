import { describe, expect, it } from "vitest";

import ruRU from "./ru-RU";

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [[path, value] as [string, string]] : leaves(value, path);
  });
}

/// Placeholders that carry a clip, track or link name as the user typed it (or
/// as `trackDisplayName` spells it, «Дорожка 3»). Russian cannot inflect a name
/// it does not know, so a bare one reads as a case error («над Дорожка 3») or
/// doubles its own noun («Дорожка Дорожка 3»); in «» it stands as a quoted name.
const NAME_PLACEHOLDERS = ["track", "layer", "moving", "blocking", "link", "incoming"];

describe("ru-RU names in sentences", () => {
  it("quotes every interpolated clip, track and link name", () => {
    const bare = leaves(ruRU as unknown as Tree).filter(([, v]) =>
      NAME_PLACEHOLDERS.some((p) => v.includes(`{{${p}}}`) && !v.includes(`«{{${p}}}»`)),
    );
    expect(bare.map(([k, v]) => `${k}: ${v}`)).toEqual([]);
  });
});
