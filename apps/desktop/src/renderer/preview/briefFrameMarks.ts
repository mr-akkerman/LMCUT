// Which briefs Screening's player marks on the frame on screen (ADR 0165
// places, ADR 0169 § What each mode shows). Pure; `BriefMarks.tsx` draws.
import { approxFrameDurUs, snapFrameFloor } from "../frames";
import type { BriefView } from "../../shared/brief";
import type { ProjectSummary } from "../ipc";
import { groupInstances, type GroupInstance } from "../render/groupInstances";
import { rootToLocalIn } from "../render/timeProjection";

/** A brief's number: its 1-based position in the briefs list (creation
 *  order). The pins, the lane marks and the brief column all number by it, so
 *  each names a brief alike. */
export function briefNumber(index: number): number {
  return index + 1;
}

/** A brief to mark, with its number (`briefNumber`). `instance`: the Group
 *  instance a brief inside a Group is shown through on this frame; null on
 *  the root itself. */
export interface MarkedBrief {
  brief: BriefView;
  n: number;
  instance: GroupInstance | null;
}

export interface FrameMarks {
  /** Point briefs on this frame: a pin each, at the place's x, y; a point
   *  inside a Group once per instance showing it. */
  points: MarkedBrief[];
  /** Frame and range briefs covering this frame: listed in the corner badge,
   *  once each however many instances show them. */
  covering: MarkedBrief[];
}

interface Grid {
  id: string;
  fps_num: number;
  fps_den: number;
}

/** A brief `marksAt` can mark: its place read once, and for a brief inside a
 *  Group the instances of it on the shown composition (null on that one). */
interface Markable {
  brief: BriefView;
  n: number;
  point: boolean;
  t: number;
  end: number | null;
  instances: readonly GroupInstance[] | null;
}

/** Per briefs list, per summary, per shown composition: what `marksAt` reads
 *  on every playhead tick, built when the list or the project changes. */
const prepared = new WeakMap<readonly BriefView[], WeakMap<object, Map<string, Markable[]>>>();
const NO_SUMMARY = {};

function markable(briefs: readonly BriefView[], rootId: string, summary: ProjectSummary | null): Markable[] {
  let bySummary = prepared.get(briefs);
  if (!bySummary) prepared.set(briefs, (bySummary = new WeakMap()));
  let byRoot = bySummary.get(summary ?? NO_SUMMARY);
  if (!byRoot) bySummary.set(summary ?? NO_SUMMARY, (byRoot = new Map()));
  const hit = byRoot.get(rootId);
  if (hit) return hit;
  const out: Markable[] = [];
  briefs.forEach((brief, i) => {
    if (!brief.placed || brief.composition_id === null || brief.t_us === null) return;
    const kind = brief.place.kind;
    if (kind !== "point" && kind !== "frame" && kind !== "range") return;
    const end = kind === "range" ? brief.end_t_us : null;
    if (kind === "range" && end === null) return;
    const own = brief.composition_id === rootId;
    if (!own && summary === null) return;
    const instances = own ? null : groupInstances(summary!, rootId, brief.composition_id);
    if (instances !== null && instances.length === 0) return;
    out.push({ brief, n: briefNumber(i), point: kind === "point", t: brief.t_us, end, instances });
  });
  byRoot.set(rootId, out);
  return out;
}

/** The briefs marked on the frame holding root time `tUs`: those of `root`,
 *  and with a `summary` those inside a Group at the instances of it that
 *  play then (`render/groupInstances.ts`). A frame or point counts within
 *  half a frame of the frame shown, so a brief written on another rate's
 *  grid still lands on one frame. Inside a Group that is the Group's frame
 *  the instance shows on this one (the Compositor's reading,
 *  `localClockUs`): an instance played slower shows one of its frames, and
 *  so the brief, on each root frame it holds. Lost places are never marked:
 *  their times are hints, not where the brief is. */
export function marksAt(briefs: readonly BriefView[], root: Grid, tUs: number, summary: ProjectSummary | null = null): FrameMarks {
  const { frameUs, half } = frameWindow(root, tUs);
  // Per instance, the Group frame it shows now (null: off screen) and half a
  // frame of its clock; read once per tick, however many briefs it holds.
  const now = new Map<GroupInstance, { at: number; half: number } | null>();
  const shownBy = (inst: GroupInstance) => {
    let hit = now.get(inst);
    if (hit === undefined) {
      const at = rootToLocalIn(inst.frame, frameUs);
      hit = at === null ? null : { at, half: approxFrameDurUs(inst.frame.fpsNum, inst.frame.fpsDen) / 2 };
      now.set(inst, hit);
    }
    return hit;
  };
  const shown = (t: number, e: number | null, at: number, h: number): boolean =>
    e === null ? t >= at - h && t < at + h : t < at + h && at < e;
  const points: MarkedBrief[] = [];
  const covering: MarkedBrief[] = [];
  for (const m of markable(briefs, root.id, summary)) {
    const { brief, n } = m;
    if (m.instances === null) {
      if (shown(m.t, m.end, frameUs, half)) (m.point ? points : covering).push({ brief, n, instance: null });
      continue;
    }
    for (const instance of m.instances) {
      const at = shownBy(instance);
      if (at === null || !shown(m.t, m.end, at.at, at.half)) continue;
      if (m.point) points.push({ brief, n, instance });
      else {
        covering.push({ brief, n, instance });
        break;
      }
    }
  }
  return { points, covering };
}

/** A stable key for what `marksAt` returns, so a subscriber on the playhead
 *  re-renders when the marked set changes, not on every frame. */
export function marksKey(marks: FrameMarks): string {
  return `${marks.points.map(markId).join(",")}|${marks.covering.map((m) => m.brief.id).join(",")}`;
}

/** A pin's identity: the brief, and the Group instance it is shown through. */
export function markId(m: MarkedBrief): string {
  return m.instance === null ? m.brief.id : `${m.brief.id}@${m.instance.key}`;
}

/** Whether time `t` is on the frame holding `tUs`, by `marksAt`'s rule. */
export function onFrameAt(t: number, root: Grid, tUs: number): boolean {
  const { frameUs, half } = frameWindow(root, tUs);
  return t >= frameUs - half && t < frameUs + half;
}

function frameWindow(root: Grid, tUs: number): { frameUs: number; half: number } {
  return {
    frameUs: snapFrameFloor(Math.max(0, tUs), root.fps_num, root.fps_den),
    half: approxFrameDurUs(root.fps_num, root.fps_den) / 2,
  };
}

/** A brief's text cut for a label: one line, at most `max` characters. */
export function truncateBriefText(text: string, max = 60): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}
