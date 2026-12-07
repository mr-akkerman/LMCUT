// The Film and Audio rows' clips: the picture is the main track with every
// other enabled video track over it, captions aside; the sound is every
// enabled audio track. Each clip carries its track's role, for its stripe.
import { describe, expect, it } from "vitest";

import type { TrackSummary } from "../ipc";
import { audioLayers, filmLayers } from "./screeningLaneModel";

function track(id: string, over: Partial<TrackSummary>): TrackSummary {
  return { id, kind: "Video", label: null, enabled: true, locked: false, muted: false, solo: false, role: null, transient: true, layers: [], ...over };
}
const clip = (id: string) => ({ id }) as TrackSummary["layers"][number];
const ids = (rows: { layer: { id: string }; role: string | null }[]) => rows.map((r) => `${r.layer.id}:${r.role}`);

describe("filmLayers", () => {
  it("puts the main track first and the other video tracks over it", () => {
    const tracks = [
      track("b", { role: "b-roll", layers: [clip("b1")] }),
      track("a", { role: "a-roll", layers: [clip("a1"), clip("a2")] }),
      track("v", { layers: [clip("v1")] }),
    ];
    expect(ids(filmLayers({ tracks }))).toEqual(["a1:a-roll", "a2:a-roll", "b1:b-roll", "v1:null"]);
  });

  it("leaves out captions, audio and disabled tracks, and is empty with no picture", () => {
    const tracks = [
      track("a", { role: "a-roll", layers: [clip("a1")] }),
      track("c", { role: "caption", layers: [clip("c1")] }),
      track("off", { enabled: false, layers: [clip("o1")] }),
      track("s", { kind: "Audio", layers: [clip("s1")] }),
    ];
    expect(ids(filmLayers({ tracks }))).toEqual(["a1:a-roll"]);
    expect(filmLayers({ tracks: [track("s", { kind: "Audio", layers: [clip("s1")] })] })).toEqual([]);
  });

  it("with the A roll empty, does not take a caption or disabled track for the picture", () => {
    const tracks = [
      track("a", { role: "a-roll" }),
      track("c", { role: "caption", layers: [clip("c1")] }),
      track("off", { enabled: false, layers: [clip("o1")] }),
      track("v", { layers: [clip("v1")] }),
    ];
    expect(ids(filmLayers({ tracks }))).toEqual(["v1:null"]);
  });
});

describe("audioLayers", () => {
  it("lists every enabled audio track's clips in track order", () => {
    const tracks = [
      track("v", { layers: [clip("v1")] }),
      track("vo", { kind: "Audio", role: "audio-a", layers: [clip("vo1")] }),
      track("m", { kind: "Audio", role: "audio-b", layers: [clip("m1")] }),
      track("off", { kind: "Audio", enabled: false, layers: [clip("o1")] }),
    ];
    expect(ids(audioLayers({ tracks }))).toEqual(["vo1:audio-a", "m1:audio-b"]);
  });
});
