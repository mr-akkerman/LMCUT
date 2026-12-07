// Stitches: which cuts on a timeline are joined back into one fragment.
//
// A stitch stores nothing of its own. It is read off a Link
// (docs/features.md#links): two members that sit on one track, in one lane,
// with the second starting where the first ends, form a stitched seam. Main
// (the mutations, the MCP views) and the renderer (the seam lock, the command
// gate) all read it through this module, so the two never disagree on what is
// stitched.

export interface StitchLayer {
  id: string
  t_start_us: number
  t_end_us: number
  /** The renderer's summary carries the kind on the layer, main's model in its params. */
  kind?: string
  params?: { kind: string }
}
export interface StitchTrack { layers: readonly StitchLayer[] }
export interface StitchLink { id: string; members: readonly string[] }
export interface Fps { num: number; den: number }

/** One stitched cut: `left` ends and `right` starts at `t_us`. */
export interface StitchSeam { link: string; left: string; right: string; t_us: number }

/** The slack two pieces may have at a seam: under one composition frame. Video
 *  edges sit on the frame grid, so for them this means equal; an audio edge sits
 *  on the sample lattice and can land a few samples off its video partner. */
export function seamToleranceUs(fps: Fps): number {
  return (1_000_000 * fps.den) / fps.num
}

/** Audio layers share a track with the picture but never a lane with it. */
function lane(layer: StitchLayer): 'audio' | 'visual' {
  return (layer.kind ?? layer.params?.kind) === 'Audio' ? 'audio' : 'visual'
}

export function abuts(left: StitchLayer, right: StitchLayer, toleranceUs: number): boolean {
  return Math.abs(right.t_start_us - left.t_end_us) < toleranceUs
}

/** Each lane of each track as its layers in timeline order. */
export function lanesOf(tracks: readonly StitchTrack[]): StitchLayer[][] {
  const lanes: StitchLayer[][] = []
  for (const track of tracks) {
    for (const which of ['visual', 'audio'] as const) {
      const layers = track.layers.filter((l) => lane(l) === which)
      if (layers.length > 0) lanes.push([...layers].sort((a, b) => a.t_start_us - b.t_start_us))
    }
  }
  return lanes
}

/** Every stitched seam of a composition. */
export function stitchSeams(tracks: readonly StitchTrack[], links: readonly StitchLink[], fps: Fps): StitchSeam[] {
  const linkOf = new Map<string, string>()
  for (const link of links) for (const member of link.members) linkOf.set(member, link.id)
  const tolerance = seamToleranceUs(fps)
  const seams: StitchSeam[] = []
  for (const layers of lanesOf(tracks)) {
    for (let i = 0; i + 1 < layers.length; i++) {
      const left = layers[i], right = layers[i + 1]
      const link = linkOf.get(left.id)
      if (link !== undefined && link === linkOf.get(right.id) && abuts(left, right, tolerance))
        seams.push({ link, left: left.id, right: right.id, t_us: right.t_start_us })
    }
  }
  return seams
}

/** The stitch each layer belongs to: the link id, for a layer on either side
 *  of a stitched seam. Layers sharing the value are one fragment. */
export function stitchIdByLayer(seams: readonly StitchSeam[]): Map<string, string> {
  const ids = new Map<string, string>()
  for (const seam of seams) { ids.set(seam.left, seam.link); ids.set(seam.right, seam.link) }
  return ids
}

/** The selected layers that can be stitched: per lane, each run of two or more
 *  selected neighbours that abut. A selected layer with no such neighbour is
 *  left out. */
export function stitchableRuns(tracks: readonly StitchTrack[], selected: ReadonlySet<string>, fps: Fps): StitchLayer[][] {
  const tolerance = seamToleranceUs(fps)
  const runs: StitchLayer[][] = []
  for (const layers of lanesOf(tracks)) {
    let run: StitchLayer[] = []
    const close = () => { if (run.length >= 2) runs.push(run); run = [] }
    for (const layer of layers) {
      if (!selected.has(layer.id)) { close(); continue }
      if (run.length > 0 && !abuts(run[run.length - 1], layer, tolerance)) close()
      run.push(layer)
    }
    close()
  }
  return runs
}
