// A brief or open tack inside a Group is drawn on the root's Briefs row at
// every instance of the Group: at the instance's times, cut to its window,
// left out where the window trims it away, nested Groups followed.
import { describe, expect, it } from "vitest";

import type { TackView } from "../../shared/agent-activity";
import type { BriefPlace, BriefView } from "../../shared/brief";
import type { LayerSummary, TrackSummary } from "../ipc";
import { ROOT_ID, compositionFixture, groupLayerFixture, summaryFixture } from "../testing/summaryFixture";
import { laneBriefs, laneTacks } from "./screeningLaneModel";

const S = 1_000_000;
const track = (id: string, layers: LayerSummary[]): TrackSummary =>
  ({ id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers });

// `grp` at 2 s from its 0, and at 6 s from its 1 s; `grp` holds `deep` at 1 s.
const summary = summaryFixture({
  root: {
    duration_us: 20 * S,
    tracks: [track("v1", [
      groupLayerFixture({ id: "first", compositionId: "grp", tStartUs: 2 * S, tEndUs: 5 * S, srcInUs: 0, srcOutUs: 3 * S }),
      groupLayerFixture({ id: "second", compositionId: "grp", tStartUs: 6 * S, tEndUs: 8 * S, srcInUs: 1 * S, srcOutUs: 3 * S }),
    ])],
  },
  groups: [
    compositionFixture({ id: "grp", duration_us: 4 * S, tracks: [track("g1", [groupLayerFixture({ id: "inner", compositionId: "deep", tStartUs: 1 * S, tEndUs: 3 * S })])] }),
    compositionFixture({ id: "deep", duration_us: 2 * S }),
  ],
});

function brief(id: string, place: BriefPlace): BriefView {
  const t = "t_us" in place ? place.t_us : null;
  const end = place.kind === "range" ? place.end_t_us : null;
  return {
    id, text: id, place, status: "open", revision: 1, reply: null, reply_to: null, reverts: null, created_at: "", updated_at: "",
    placed: true, composition_id: place.composition_id, t_us: t, end_t_us: end,
  };
}

function tack(id: string, compositionId: string, tUs: number, endUs: number | null = null): TackView {
  return {
    id, session_id: null, connection_id: "c", client: "agent", activity_id: "a", kind: "note", label: id, body: "", status: "open",
    range: { composition_id: compositionId, t_us: tUs, end_t_us: endUs }, created_at: "",
    composition_id: compositionId, t_us: tUs, end_t_us: endUs, outdated: false, follows: null,
  };
}

describe("laneBriefs inside a Group", () => {
  it("draws a brief at each instance, numbered once, at the instance's time", () => {
    const list = [
      brief("root", { kind: "frame", composition_id: ROOT_ID, t_us: S, follow: null }),
      brief("in", { kind: "frame", composition_id: "grp", t_us: 1.5 * S, follow: null }),
    ];
    expect(laneBriefs(list, ROOT_ID, summary).map((m) => [m.brief.id, m.n, m.startUs, m.endUs, m.instance])).toEqual([
      ["root", 1, S, null, null],
      ["in", 2, 3.5 * S, null, "first"],
      ["in", 2, 6.5 * S, null, "second"],
    ]);
  });

  it("leaves a mark out of the instance that trims it away, and cuts a span to the window", () => {
    const list = [
      brief("early", { kind: "point", composition_id: "grp", t_us: 0.5 * S, x: 0.5, y: 0.5, follow: null }),
      brief("span", { kind: "range", composition_id: "grp", t_us: 0, end_t_us: 2 * S, follow: null }),
    ];
    expect(laneBriefs(list, ROOT_ID, summary).map((m) => [m.brief.id, m.startUs, m.endUs, m.instance])).toEqual([
      ["early", 2.5 * S, null, "first"],
      ["span", 2 * S, 4 * S, "first"],
      ["span", 6 * S, 7 * S, "second"],
    ]);
  });

  it("follows nested Groups", () => {
    const list = [brief("deep", { kind: "frame", composition_id: "deep", t_us: 0.5 * S, follow: null })];
    expect(laneBriefs(list, ROOT_ID, summary).map((m) => [m.startUs, m.instance])).toEqual([
      [3.5 * S, "first/inner"],
      [6.5 * S, "second/inner"],
    ]);
  });

  it("projects nothing without the project summary", () => {
    expect(laneBriefs([brief("in", { kind: "frame", composition_id: "grp", t_us: S, follow: null })], ROOT_ID)).toEqual([]);
  });
});

describe("laneTacks inside a Group", () => {
  it("draws an open tack at each instance that shows it", () => {
    const list = [tack("n", "grp", 1.5 * S, 2.5 * S), tack("early", "grp", 0.5 * S)];
    expect(laneTacks(list, ROOT_ID, summary).map((m) => [m.tack.id, m.startUs, m.endUs, m.instance])).toEqual([
      ["n", 3.5 * S, 4.5 * S, "first"],
      ["n", 6.5 * S, 7.5 * S, "second"],
      ["early", 2.5 * S, null, "first"],
    ]);
  });
});
