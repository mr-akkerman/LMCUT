// apps/desktop/src/main/state/mutations/stitch.ts
import type { Composition, Layer, Project, Uuid } from '../model'
import type { IdGen } from '../ids'
import { CommandFailure } from '../errors'
import { isDraft } from 'immer'
import { seamToleranceUs, stitchIdByLayer, stitchSeams, stitchableRuns } from '../../../shared/stitch'
import { dropLayerFromLinks, locateLayerIn, requireSameComposition } from './helpers'
import { indexLinks, linkSiblingsExcluding } from './links'

function linksOf(c: Composition) {
  return c.links.map((l) => ({ id: l.id, members: l.members }))
}

const stitchIds = new WeakMap<Composition, Map<string, string>>()
/** The stitch `layerId` is a piece of, or null: the value the MCP views show as
 *  `stitch_id`. Memoised per composition snapshot, which never changes once
 *  committed; a draft is read fresh. */
export function stitchIdOf(c: Composition, layerId: Uuid): Uuid | null {
  const read = () => stitchIdByLayer(stitchSeams(c.tracks, linksOf(c), c.fps))
  if (isDraft(c)) return read().get(layerId) ?? null
  let ids = stitchIds.get(c)
  if (!ids) { ids = read(); stitchIds.set(c, ids) }
  return ids.get(layerId) ?? null
}

/** Stitch the abutting pieces among `ids` into one fragment
 *  (docs/features.md#stitches): they and everything linked to them become one
 *  link, so a piece's paired audio travels with the fragment. Returns that
 *  link's id. Pieces that are already one link keep it. */
export function applyStitchLayers(p: Project, idGen: IdGen, ids: Uuid[]): Uuid {
  const unique = [...new Set(ids)]
  if (unique.length === 0) throw new CommandFailure({ error: 'InvalidArgument', field: 'layer_ids', detail: 'a stitch needs at least two clips' })
  const c = requireSameComposition(p, unique)
  const runs = stitchableRuns(c.tracks, new Set(unique), c.fps)
  if (runs.length === 0)
    throw new CommandFailure({ error: 'InvalidArgument', field: 'layer_ids', detail: 'nothing to stitch: no two of these clips sit end to start on one track' })
  const members = new Set<Uuid>()
  for (const run of runs) for (const piece of run) {
    members.add(piece.id)
    for (const sibling of linkSiblingsExcluding(c, piece.id)) members.add(sibling)
  }
  const index = indexLinks(c.links)
  const owners = new Set([...members].map((m) => index.get(m)))
  const [only] = owners
  if (owners.size === 1 && only !== undefined) return only
  for (const m of members) dropLayerFromLinks(c, m)
  const id = idGen()
  c.links.push({ id, members: [...members].sort() })
  return id
}

/** Undo the stitches the links of `ids` hold: each link divides at its seams,
 *  and every piece keeps the members that play with it (its paired audio). A
 *  side left with one member is unlinked. */
export function applyUnstitchLayers(p: Project, idGen: IdGen, ids: Uuid[]): void {
  const unique = [...new Set(ids)]
  if (unique.length === 0) throw new CommandFailure({ error: 'InvalidArgument', field: 'layer_ids', detail: 'no clip named' })
  const c = requireSameComposition(p, unique)
  const index = indexLinks(c.links)
  const touched = new Set(unique.map((id) => index.get(id)).filter((l): l is Uuid => l !== undefined))
  const seams = stitchSeams(c.tracks, linksOf(c), c.fps).filter((s) => touched.has(s.link))
  if (seams.length === 0)
    throw new CommandFailure({ error: 'InvalidArgument', field: 'layer_ids', detail: 'nothing to unstitch: none of these clips is part of a stitch' })
  const tolerance = seamToleranceUs(c.fps)
  for (const linkId of new Set(seams.map((s) => s.link))) {
    const at = c.links.findIndex((l) => l.id === linkId)
    const [link] = c.links.splice(at, 1)
    // A seam on the audio lane sits within the tolerance of its video seam:
    // they are one cut.
    const cuts: number[] = []
    for (const t of seams.filter((s) => s.link === linkId).map((s) => s.t_us).sort((a, b) => a - b))
      if (cuts.length === 0 || t - cuts[cuts.length - 1] >= tolerance) cuts.push(t)
    const sides: Layer[][] = cuts.map(() => [])
    sides.push([])
    for (const member of link.members) {
      const layer = locateLayerIn(c, member)?.layer
      if (layer) sides[cuts.filter((cut) => layer.t_start_us > cut - tolerance / 2).length].push(layer)
    }
    for (const side of sides)
      if (side.length >= 2) c.links.push({ id: idGen(), members: side.map((l) => l.id).sort() })
  }
}
