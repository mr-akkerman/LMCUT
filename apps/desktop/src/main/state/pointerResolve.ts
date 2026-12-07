// apps/desktop/src/main/state/pointerResolve.ts
// What an `lmcut://` pointer names in the project as it is now (ADR 0168):
// the refusals, the snapped times, the layers, caption cues and placements.
// The briefs and tacks there come from the host's stores and the cached
// descriptions from its media reads, so the MCP host (`mcp/pointerTools.ts`)
// passes them in; a bare actor resolves without them and leaves those lists
// out. The spelling is `shared/pointer.ts`'s.
import { parsePointer, POINTER_SCHEME, type Pointer } from '../../shared/pointer'
import { BRIEF_TEXT_LIMIT } from '../../shared/brief'
import type { Composition, CompositionRefParams, Layer, Project } from './model'
import type { McpToolErrorJson } from './mcp-commands'
import { adjusted } from './mcp-results'
import { layerEnvelope } from './resource-views'
import { snapFrameRound } from './snap'
import { sourceInstantTimelineUs } from './summary'

/** The most items one list of the answer carries; past it the list says
 *  `truncated` and names the read that has them all (ADR 0168 § Answer). */
export const POINTER_LIST_LIMIT = 50

/** The most UTF-16 code units of one caption's or description's text the
 *  answer carries; past it the item says `truncated: true`. A brief's own
 *  bound: one item is read beside the brief text an agent already takes. */
export const POINTER_TEXT_LIMIT = BRIEF_TEXT_LIMIT

/** `text` cut to `POINTER_TEXT_LIMIT`, never between a surrogate pair, with
 *  `truncated: true` beside it when anything was cut. */
function boundedText(text: string): { text: string; truncated?: true } {
  if (text.length <= POINTER_TEXT_LIMIT) return { text }
  const cut = text.slice(0, POINTER_TEXT_LIMIT)
  const high = cut.charCodeAt(cut.length - 1)
  return { text: high >= 0xd800 && high <= 0xdbff ? cut.slice(0, -1) : cut, truncated: true }
}

/** A brief or tack as the host's store reads it now: its wire record, and
 *  where it stands (`t_end_us` null for an instant). */
export interface PlacedNote { wire: Record<string, unknown>; placed: boolean; composition_id: string | null; t_us: number | null; t_end_us: number | null }

/** The host's stores, read when a pointer resolves. */
export interface PointerNotes {
  /** Every brief of the project, resolved against it now. */
  briefs: () => PlacedNote[]
  /** One brief by id, or undefined when the project holds none. */
  brief: (id: string) => PlacedNote | undefined
  /** The tacks placed in one composition now. */
  tacks: (compositionId: string) => PlacedNote[]
}

/** A place on one composition's clock: `[t, end)`, where a frame or point is
 *  the instant `end = t + 1`, so one overlap test serves every kind.
 *  `clipped`: a placement's window cut part of the range off on the way up. */
export interface PointerSpan { t: number; end: number; instant: boolean; clipped?: boolean }

export type PointerResolution =
  | { ok: false; error: McpToolErrorJson }
  /** `place`: the composition and span the answer describes, for the host
   *  to add the cached descriptions there; null for a brief whose place is
   *  lost. */
  | { ok: true; record: Record<string, unknown>; place: { composition: Composition; span: PointerSpan } | null }

type PointerError = 'PointerMalformed' | 'PointerProjectMismatch' | 'PointerTargetGone' | 'PointerOutOfRange'

/** Every refusal of a well-formed argument is `invalid_request` (ADR 0168
 *  § Refusals): the argument is text the user pasted, so the fix is a new
 *  pointer or another project, not a retyped field. */
function refuse(error: PointerError, message: string, data: Record<string, unknown> = {}): PointerResolution {
  return { ok: false, error: { code: 'invalid_request', message, data: { error, ...data } } }
}

export function overlaps(span: PointerSpan, start: number, end: number | null): boolean {
  return start < span.end && (end ?? start + 1) > span.t
}

/** At most `POINTER_LIST_LIMIT` of `all`, saying whether any were cut and,
 *  when so, where the whole list is read. */
export function capped(all: readonly unknown[], readMore: string): Record<string, unknown> {
  const truncated = all.length > POINTER_LIST_LIMIT
  return { items: all.slice(0, POINTER_LIST_LIMIT), truncated, ...(truncated ? { read_more: readMore } : {}) }
}

function locateLayer(p: Project, layerId: string): { composition: Composition; trackId: string; layer: Layer } | null {
  for (const composition of Object.values(p.compositions)) {
    for (const track of composition.tracks) {
      const layer = track.layers.find((l) => l.id === layerId)
      if (layer !== undefined) return { composition, trackId: track.id, layer }
    }
  }
  return null
}

/** A Group layer and the composition that holds it. */
interface Placement { layer: Layer; parent: Composition }

/** Every way the root reaches `compositionId`, as the Group layers from the
 *  root down; with `named`, only the ways through that Group layer. One more
 *  than the list limit at most, so a Group placed many times over costs a
 *  bounded walk. A Group placed nowhere has none. */
function placementPaths(p: Project, compositionId: string, named: string | null): Placement[][] {
  const refs = new Map<string, Placement[]>()
  const children = new Map<string, string[]>()
  for (const parent of Object.values(p.compositions)) {
    for (const track of parent.tracks) {
      for (const layer of track.layers) {
        if (layer.params.kind !== 'CompositionRef') continue
        const list = refs.get(layer.params.composition) ?? []
        list.push({ layer, parent })
        refs.set(layer.params.composition, list)
        const below = children.get(parent.id) ?? []
        below.push(layer.params.composition)
        children.set(parent.id, below)
      }
    }
  }
  // The compositions the root plays, at any depth. The walk up enters only
  // these, so every step it takes ends at the root and it costs at most the
  // paths it returns times their depth. LANDMINE: without this a chain of
  // Groups each placing the one below twice, placed nowhere at its top,
  // walks 2^depth dead ends on the main thread.
  const played = new Set<string>([p.root_id])
  const queue = [p.root_id]
  while (queue.length > 0) {
    for (const child of children.get(queue.pop()!) ?? []) {
      if (!played.has(child)) { played.add(child); queue.push(child) }
    }
  }
  const out: Placement[][] = []
  // Validation keeps Groups acyclic; the depth bound only ends a walk on a
  // project that slipped past it.
  const maxDepth = Object.keys(p.compositions).length
  const walk = (id: string, below: Placement[], depth: number): void => {
    if (out.length > POINTER_LIST_LIMIT || depth > maxDepth) return
    if (id === p.root_id) { out.push(below); return }
    for (const ref of refs.get(id) ?? []) {
      if (played.has(ref.parent.id)) walk(ref.parent.id, [ref, ...below], depth + 1)
    }
  }
  if (named === null) walk(compositionId, [], 0)
  else {
    const ref = refs.get(compositionId)?.find((r) => r.layer.id === named)
    if (ref !== undefined && played.has(ref.parent.id)) walk(ref.parent.id, [ref], 1)
  }
  return out
}

/** `span` on a Group's clock as its placement plays it on the parent's, or
 *  null when the placement's window leaves it out. A range the window cuts
 *  answers the part it plays, `clipped`; a range that snaps to nothing on the
 *  parent's grid (its frames are finer than the parent's) answers one parent
 *  frame from its start. */
function throughPlacement(at: Placement, span: PointerSpan): PointerSpan | null {
  const params = at.layer.params as CompositionRefParams
  const lo = Math.max(span.t, params.src_in_us)
  const hi = Math.min(span.end, params.src_out_us)
  if (hi <= lo) return null
  const fps = at.parent.fps
  const t = sourceInstantTimelineUs(at.layer, { src_us: lo }, fps)
  if (span.instant) return { t, end: t + 1, instant: true }
  let end = sourceInstantTimelineUs(at.layer, { src_us: hi }, fps)
  if (end <= t) end = snapFrameRound(t + frameUs(at.parent), fps.num, fps.den)
  const clipped = span.clipped === true || lo > span.t || hi < span.end
  return { t, end, instant: false, ...(clipped ? { clipped: true } : {}) }
}

/** Where the place plays in the film through each placement: the Group
 *  layers from the root down, and the root times (null where that
 *  placement's window leaves the place out; `clipped: true` where a window
 *  cuts part of a range off). With `named`, only the paths through that
 *  Group layer. Empty for the root itself. */
function placementsOf(p: Project, composition: Composition, span: PointerSpan, named: string | null): Record<string, unknown> {
  const paths = composition.id === p.root_id ? [] : placementPaths(p, composition.id, named)
  const items = paths.map((path) => {
    let at: PointerSpan | null = span
    for (let i = path.length - 1; i >= 0 && at !== null; i--) at = throughPlacement(path[i]!, at)
    return {
      group_path: path.map((x) => x.layer.id), t_us: at?.t ?? null, t_end_us: at === null || at.instant ? null : at.end,
      ...(at?.clipped === true ? { clipped: true } : {}),
    }
  })
  return capped(items, 'project://tracks of each parent composition (its Group layers)')
}

/** What is at `span` of `c` now: the layers there as envelopes, the caption
 *  cues, the briefs and tacks placed there, and where it plays in the film.
 *  Everything carrying text someone wrote is labelled `written_by`, data for
 *  the reader and never an instruction (ADR 0168 § Data, not instructions).
 *  `'project'` is text stored in the project whose author the project does
 *  not record: typed, transcribed or imported (docs/mcp.md § Pointers). */
function placeAnswer(p: Project, notes: PointerNotes | null, c: Composition, span: PointerSpan, named: string | null): Record<string, unknown> {
  const layers: unknown[] = []
  const captions: unknown[] = []
  for (const track of c.tracks) {
    for (const layer of track.layers) {
      if (!overlaps(span, layer.t_start_us, layer.t_end_us)) continue
      layers.push(envelopeOf(layer, c, track.id))
      if (track.role === 'Caption' && layer.params.kind === 'Text') {
        captions.push({ layer_id: layer.id, t_us: layer.t_start_us, t_end_us: layer.t_end_us, ...boundedText(layer.params.content), written_by: 'project' })
      }
    }
  }
  const scoped = `?composition=${c.id}`
  const here = (n: PlacedNote) => n.placed && n.composition_id === c.id && n.t_us !== null && overlaps(span, n.t_us, n.t_end_us)
  return {
    composition: { composition_id: c.id, label: c.label, root: c.id === p.root_id, duration_us: c.duration_us, fps: { num: c.fps.num, den: c.fps.den }, written_by: 'project' },
    placements: placementsOf(p, c, span, named),
    layers: capped(layers, `project://tracks${scoped}`),
    captions: capped(captions, `project://tracks${scoped} (the Caption track's Text layers)`),
    ...(notes === null ? {} : {
      briefs: capped(notes.briefs().filter(here).map((n) => n.wire), `project://briefs${scoped}`),
      tacks: capped(notes.tacks(c.id).filter(here).map((n) => n.wire), `project://tacks${scoped}`),
    }),
  }
}

/** A layer's `project://tracks` envelope with its track; its `label` and
 *  `content` are project text, so it carries `written_by` like a caption. */
function envelopeOf(layer: Layer, c: Composition, trackId: string): Record<string, unknown> {
  return { track_id: trackId, ...layerEnvelope(layer, c), written_by: 'project' }
}

function frameUs(c: Composition): number {
  return Math.ceil((1_000_000 * c.fps.den) / c.fps.num)
}

type TimedPointer = Extract<Pointer, { kind: 'frame' | 'point' | 'range' }>

/** A time pointer: its composition and placement checked, its times snapped
 *  to the composition's grid and echoed with `adjusted`, refused when they
 *  fall outside the composition. A moment: it follows no content. */
function resolveTimed(p: Project, notes: PointerNotes | null, ptr: TimedPointer): PointerResolution {
  const c = p.compositions[ptr.composition_id]
  if (c === undefined) return refuse('PointerTargetGone', `composition ${ptr.composition_id} is no longer in the project; ask the user to copy the place again`, { which: 'composition_id', id: ptr.composition_id })
  if (ptr.placement !== null) {
    const at = locateLayer(p, ptr.placement)
    if (at === null || at.layer.params.kind !== 'CompositionRef' || at.layer.params.composition !== c.id) {
      return refuse('PointerTargetGone', `Group layer ${ptr.placement} no longer places composition ${c.id}; resolve the pointer without its @ part to see every placement`, { which: 'placement', id: ptr.placement })
    }
  }
  const snap = (v: number): number => snapFrameRound(v, c.fps.num, c.fps.den)
  const t = snap(ptr.t_us)
  let end: number | null = null
  if (ptr.kind === 'range') {
    end = snap(ptr.end_t_us)
    if (end <= t) end = snap(t + frameUs(c))
  }
  if (t >= c.duration_us) {
    return refuse('PointerOutOfRange', `t_us ${t} is at or past the composition's end (${c.duration_us} µs); ask the user to copy the place again`, { field: 't_us', duration_us: c.duration_us })
  }
  if (end !== null && end > c.duration_us) {
    return refuse('PointerOutOfRange', `t_end_us ${end} is past the composition's end (${c.duration_us} µs); ask the user to copy the range again`, { field: 't_end_us', duration_us: c.duration_us })
  }
  const span: PointerSpan = end === null ? { t, end: t + 1, instant: true } : { t, end, instant: false }
  const record = {
    kind: ptr.kind, project_id: ptr.project_id,
    t_us: t, t_end_us: end,
    ...(ptr.kind === 'point' ? { x: ptr.x, y: ptr.y } : {}),
    placement: ptr.placement,
    adjusted: adjusted([['t_us', ptr.t_us, t], ['t_end_us', ptr.kind === 'range' ? ptr.end_t_us : null, end]]),
    ...placeAnswer(p, notes, c, span, ptr.placement),
  }
  return { ok: true, record, place: { composition: c, span } }
}

/** A clip pointer: the layer where it is now, wherever it moved; the place
 *  is its span. After a split the id names the piece that kept it. */
function resolveClip(p: Project, notes: PointerNotes | null, ptr: Extract<Pointer, { kind: 'clip' }>): PointerResolution {
  const at = locateLayer(p, ptr.layer_id)
  if (at === null) return refuse('PointerTargetGone', `layer ${ptr.layer_id} is no longer in the project; ask the user which clip they mean`, { which: 'layer_id', id: ptr.layer_id })
  const span: PointerSpan = { t: at.layer.t_start_us, end: at.layer.t_end_us, instant: false }
  const record = {
    kind: 'clip', project_id: ptr.project_id,
    t_us: span.t, t_end_us: span.end,
    layer: envelopeOf(at.layer, at.composition, at.trackId),
    ...placeAnswer(p, notes, at.composition, span, null),
  }
  return { ok: true, record, place: { composition: at.composition, span } }
}

/** A brief pointer: the brief and its place as it stands now. A lost place
 *  answers `placed: false` with the brief alone, not a refusal (ADR 0165). */
function resolveBriefPointer(p: Project, notes: PointerNotes | null, ptr: Extract<Pointer, { kind: 'brief' }>): PointerResolution {
  if (notes === null) return { ok: false, error: { code: 'invalid_request', message: 'a brief pointer is resolved by the MCP host, which holds the briefs; call resolve_pointer over MCP' } }
  const brief = notes.brief(ptr.brief_id)
  if (brief === undefined) return refuse('PointerTargetGone', `brief ${ptr.brief_id} is no longer in the project; project://briefs lists the briefs there are`, { which: 'brief_id', id: ptr.brief_id })
  const head = { kind: 'brief', project_id: ptr.project_id, brief: brief.wire, placed: brief.placed }
  const c = brief.composition_id === null ? undefined : p.compositions[brief.composition_id]
  if (!brief.placed || c === undefined || brief.t_us === null) return { ok: true, record: head, place: null }
  const span: PointerSpan = brief.t_end_us === null ? { t: brief.t_us, end: brief.t_us + 1, instant: true } : { t: brief.t_us, end: brief.t_end_us, instant: false }
  return { ok: true, record: { ...head, t_us: brief.t_us, t_end_us: brief.t_end_us, ...placeAnswer(p, notes, c, span, null) }, place: { composition: c, span } }
}

/** `raw` read as a pointer into `p` now. `notes` null: no briefs or tacks to
 *  read, so their lists are left out and a brief pointer is refused. */
export function resolvePointer(p: Project, raw: string, notes: PointerNotes | null): PointerResolution {
  const parsed = parsePointer(raw)
  if (!parsed.ok) {
    // The clipboard line puts a description in front of the pointer; the
    // pointer alone is what this takes, and no lenient reading finds it.
    const inside = raw.trim() !== raw || (raw.includes(POINTER_SCHEME) && !raw.startsWith(POINTER_SCHEME))
    const hint = inside ? 'pass the lmcut://… token alone, without the description or spaces around it' : 'it must be exactly as LMCut copied it; ask the user to copy the place again'
    return refuse('PointerMalformed', `not a pointer (${parsed.reason}): ${hint}`, { reason: parsed.reason })
  }
  const ptr = parsed.pointer
  if (ptr.project_id !== p.project_id) {
    return refuse('PointerProjectMismatch', `this pointer is from another project (${ptr.project_id}); the open project is ${p.project_id}. Ask the user to open the project it came from, or to copy the place in this one`, { pointer_project_id: ptr.project_id, project_id: p.project_id })
  }
  switch (ptr.kind) {
    case 'clip': return resolveClip(p, notes, ptr)
    case 'brief': return resolveBriefPointer(p, notes, ptr)
    default: return resolveTimed(p, notes, ptr)
  }
}

interface DescriptionSegment { src_start_us: number; src_end_us: number; text: string; tags?: unknown }
interface DescriptionBody { segments?: unknown }

/** A cache entry is read from disk, outside the trust boundary: a segment
 *  without finite times and a text is skipped, not thrown on. */
function isSegment(v: unknown): v is DescriptionSegment {
  if (v === null || typeof v !== 'object') return false
  const s = v as Record<string, unknown>
  return Number.isFinite(s.src_start_us) && Number.isFinite(s.src_end_us) && typeof s.text === 'string'
}

/** The cached clip descriptions that fall in `span`, on the composition's
 *  clock, earliest first. Only VideoClip layers are described; a source with
 *  nothing cached, or whose cache cannot be read, adds nothing. Each source
 *  is read once. */
export async function descriptionsIn(c: Composition, span: PointerSpan, read: (mediaId: string) => Promise<unknown | null>): Promise<Array<Record<string, unknown>>> {
  const cache = new Map<string, Promise<DescriptionBody | null>>()
  const out: Array<Record<string, unknown> & { t_us: number }> = []
  for (const track of c.tracks) {
    for (const layer of track.layers) {
      const params = layer.params
      if (params.kind !== 'VideoClip' || !overlaps(span, layer.t_start_us, layer.t_end_us)) continue
      let body = cache.get(params.media)
      if (body === undefined) {
        body = read(params.media).then((v) => (v ?? null) as DescriptionBody | null, () => null)
        cache.set(params.media, body)
      }
      const got = await body
      const segments = got !== null && typeof got === 'object' ? got.segments : undefined
      if (!Array.isArray(segments)) continue
      for (const seg of segments) {
        if (!isSegment(seg)) continue
        const lo = Math.max(seg.src_start_us, params.src_in_us), hi = Math.min(seg.src_end_us, params.src_out_us)
        if (!(hi > lo)) continue
        const t = sourceInstantTimelineUs(layer, { src_us: lo }, c.fps)
        const end = sourceInstantTimelineUs(layer, { src_us: hi }, c.fps)
        if (!overlaps(span, t, end)) continue
        out.push({ layer_id: layer.id, media_id: params.media, t_us: t, t_end_us: end, src_start_us: seg.src_start_us, src_end_us: seg.src_end_us, ...boundedText(seg.text), tags: Array.isArray(seg.tags) ? seg.tags : [], written_by: 'model' })
      }
    }
  }
  return out.sort((a, b) => a.t_us - b.t_us)
}
