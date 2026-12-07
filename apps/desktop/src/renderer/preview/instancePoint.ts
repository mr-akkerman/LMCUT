// A spot in a Group's frame as one instance of the Group shows it on an outer
// composition's frame: through each Group layer's transform at that moment,
// innermost first. The time twin is `render/groupInstances.ts`; the transform
// rule is the gizmo's (`layerFrameAt`, `layerPointAt`), so the spot moves with
// the picture the Compositor draws there.
import type { LayerSummary, ProjectSummary } from "../ipc";
import type { CompositionCrumb } from "../state/compositionAnchorStore";
import { anchorFrame, localClockUs, type AnchorFrame } from "../render/timeProjection";
import { layerFrameAt } from "./centerInFrame";
import { layerPointAt, type Pt } from "./gizmoGeometry";

function layerIn(summary: ProjectSummary, compositionId: string, layerId: string | null): LayerSummary | null {
  for (const track of summary.compositions[compositionId]?.tracks ?? []) {
    const layer = track.layers.find((l) => l.id === layerId);
    if (layer) return layer;
  }
  return null;
}

/** One Group layer of a chain, outermost first: the layer, its host's clock
 *  on the shown one, and the sizes the spot is scaled between. */
interface Step {
  layer: LayerSummary;
  hostFrame: AnchorFrame;
  childSize: { w: number; h: number };
  hostSize: { w: number; h: number };
}

/** Per summary, per shown composition and chain: the steps, or null for a
 *  chain that no longer stands. A pin reads them on every animation frame;
 *  they change only with the project. */
const chains = new WeakMap<ProjectSummary, Map<string, Step[] | null>>();

function chainOf(summary: ProjectSummary, shownId: string, path: readonly CompositionCrumb[]): Step[] | null {
  let bySummary = chains.get(summary);
  if (!bySummary) chains.set(summary, (bySummary = new Map()));
  const key = `${shownId}\u0000${path.map((c) => `${c.layerId}>${c.compositionId}`).join("/")}`;
  const hit = bySummary.get(key);
  if (hit !== undefined) return hit;
  const steps = buildChain(summary, shownId, path);
  bySummary.set(key, steps);
  return steps;
}

function buildChain(summary: ProjectSummary, shownId: string, path: readonly CompositionCrumb[]): Step[] | null {
  if (path.length === 0) return null;
  const rooted = shownId === summary.root_id ? summary : { ...summary, root_id: shownId };
  const steps: Step[] = [];
  for (let i = 0; i < path.length; i++) {
    const crumb = path[i]!;
    const hostId = i === 0 ? shownId : path[i - 1]!.compositionId;
    const host = summary.compositions[hostId];
    const child = summary.compositions[crumb.compositionId];
    const layer = layerIn(summary, hostId, crumb.layerId);
    // The host's clock: the shown one's for the first step, the previous
    // step's child frame after it.
    const hostFrame = anchorFrame(rooted, path.slice(0, i));
    if (!host || !child || !layer || !hostFrame || !(child.width > 0 && child.height > 0) || !(host.width > 0 && host.height > 0)) return null;
    steps.push({ layer, hostFrame, childSize: { w: child.width, h: child.height }, hostSize: { w: host.width, h: host.height } });
  }
  return steps;
}

/** Slack for the float error of a spot on a frame's edge after a transform. */
const EDGE_EPS = 1e-9;
const inFrame = (u: number, v: number): boolean => u >= -EDGE_EPS && u <= 1 + EDGE_EPS && v >= -EDGE_EPS && v <= 1 + EDGE_EPS;

/** `x`, `y` (fractions of the frame of the composition `path` ends at) as
 *  fractions of `shownId`'s frame at time `tUs` on its clock. Null when the
 *  chain no longer stands, a frame has no size, or a Group's frame on the way
 *  out crops the spot away: a Group draws only what lies inside its frame. */
export function instancePointOn(
  summary: ProjectSummary,
  shownId: string,
  path: readonly CompositionCrumb[],
  x: number,
  y: number,
  tUs: number,
): Pt | null {
  const steps = chainOf(summary, shownId, path);
  if (steps === null || !inFrame(x, y)) return null;
  // A Group layer's natural size is its composition's frame (the texture
  // `CompositionRefSprite` renders into), so the content's fraction is the
  // spot's fraction of that frame.
  let u = x;
  let v = y;
  for (let i = steps.length - 1; i >= 0; i--) {
    const { layer, hostFrame, childSize, hostSize } = steps[i]!;
    // `layerFrameAt` reads the layer's transform on its host's own clock.
    const geom = layerFrameAt(layer, localClockUs(hostFrame, tUs), childSize);
    const p = layerPointAt(geom, u, v);
    u = p.x / hostSize.w;
    v = p.y / hostSize.h;
    if (!inFrame(u, v)) return null;
  }
  return { x: u, y: v };
}
