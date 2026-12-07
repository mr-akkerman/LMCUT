/** Pointers: the pasteable `lmcut://` address of a place in a project by ids.
 *  The one writer and the one parser, shared by the renderer (copy) and main
 *  (resolve). Spelling, kinds and what may enter a pointer: ADR 0168. */

export const POINTER_KINDS = ['frame', 'point', 'range', 'clip', 'brief'] as const
export type PointerKind = (typeof POINTER_KINDS)[number]

/** A pointer as data. Times are µs as written; snapping to the frame grid is
 *  the resolver's (ADR 0168 § Times). `end_t_us` is exclusive. `x`, `y` are
 *  fractions of the composition frame, origin top left, on a 1/10000 grid.
 *  `placement` is the Group layer that places a Group's timeline in the
 *  film, or null when the pointer names no placement. */
export type Pointer =
  | { project_id: string; kind: 'frame'; composition_id: string; t_us: number; placement: string | null }
  | { project_id: string; kind: 'point'; composition_id: string; t_us: number; x: number; y: number; placement: string | null }
  | { project_id: string; kind: 'range'; composition_id: string; t_us: number; end_t_us: number; placement: string | null }
  | { project_id: string; kind: 'clip'; layer_id: string }
  | { project_id: string; kind: 'brief'; brief_id: string }

/** Why a string is not a pointer. All of them answer as `PointerMalformed`
 *  over MCP; the reason is for logs and tests. */
export type PointerRefusal =
  | 'not_string'
  | 'too_long'
  | 'scheme'
  | 'kind'
  | 'shape'
  | 'id'
  | 'time'
  | 'order'
  | 'fraction'

export type PointerParse = { ok: true; pointer: Pointer } | { ok: false; reason: PointerRefusal }

export const POINTER_SCHEME = 'lmcut://'

/** Longer than the longest canonical pointer (a range with a placement and
 *  both times sixteen digits long is under 160 characters), so only
 *  garbage is cut off; checked before any pattern runs on the input. */
export const POINTER_MAX_LENGTH = 256

/** Lowercase only: ADR 0168 refuses near-miss spellings, so an uppercase id
 *  is malformed even though the model would accept it. Any version: model
 *  ids are UUIDv7, deterministic test ids are version 0. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** No leading zeros, no sign; the bound (`MAX_SAFE_INTEGER`) is checked on
 *  the number so every accepted time is exact in a JS number. */
const TIME = /^(0|[1-9][0-9]{0,15})$/
/** Exactly four digits after the point, value in [0, 1]. */
const FRACTION = /^(0\.[0-9]{4}|1\.0000)$/

const FRACTION_STEPS = 10_000

function isId(s: string): boolean {
  return UUID.test(s)
}

/** Whether `s` is an id in the pointer's spelling (a lowercase UUID); for a
 *  reader that matches a stored id against a pointer's. */
export function isPointerId(s: unknown): s is string {
  return typeof s === 'string' && isId(s)
}

function isTime(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 0
}

/** A fraction the format can hold: in [0, 1] and on the 1/10000 grid, so
 *  that writing and reading it back gives the same number. */
function isFraction(v: number): boolean {
  return Number.isFinite(v) && v >= 0 && v <= 1 && Math.round(v * FRACTION_STEPS) / FRACTION_STEPS === v
}

/** Puts a frame fraction on the pointer's 1/10000 grid, clamped to [0, 1];
 *  for callers that hold a fraction measured from the screen. */
export function pointerFraction(v: number): number {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))
  return Math.round(clamped * FRACTION_STEPS) / FRACTION_STEPS
}

function readTime(s: string): number | null {
  if (!TIME.test(s)) return null
  const n = Number(s)
  return isTime(n) ? n : null
}

/** The canonical string of `p`. Throws a `RangeError` on a value the format
 *  cannot hold (a non-UUID id, a negative or fractional time, an empty
 *  range, an off-grid fraction): those are the caller's bugs, and a writer
 *  that bent them would emit a pointer naming another place. */
export function writePointer(p: Pointer): string {
  const id = (v: string, field: string): string => {
    if (typeof v !== 'string' || !isId(v)) throw new RangeError(`pointer ${field} is not a lowercase UUID`)
    return v
  }
  const time = (v: number, field: string): string => {
    if (!isTime(v)) throw new RangeError(`pointer ${field} is not a non-negative safe integer`)
    return String(v)
  }
  const fraction = (v: number, field: string): string => {
    if (!isFraction(v)) throw new RangeError(`pointer ${field} is not in [0, 1] on the 1/10000 grid`)
    return v.toFixed(4)
  }
  const at = (placement: string | null): string => (placement === null ? '' : `@${id(placement, 'placement')}`)

  const head = `${POINTER_SCHEME}${id(p.project_id, 'project_id')}/${p.kind}/`
  switch (p.kind) {
    case 'frame':
      return `${head}${id(p.composition_id, 'composition_id')}/${time(p.t_us, 't_us')}${at(p.placement)}`
    case 'point':
      return `${head}${id(p.composition_id, 'composition_id')}/${time(p.t_us, 't_us')}/${fraction(p.x, 'x')},${fraction(p.y, 'y')}${at(p.placement)}`
    case 'range':
      if (!(p.end_t_us > p.t_us)) throw new RangeError('pointer end_t_us must be after t_us')
      return `${head}${id(p.composition_id, 'composition_id')}/${time(p.t_us, 't_us')}-${time(p.end_t_us, 'end_t_us')}${at(p.placement)}`
    case 'clip':
      return `${head}${id(p.layer_id, 'layer_id')}`
    case 'brief':
      return `${head}${id(p.brief_id, 'brief_id')}`
    default:
      throw new RangeError(`pointer kind ${String((p as { kind: unknown }).kind)} is unknown`)
  }
}

/** Reads a pointer spelled exactly as `writePointer` writes it; anything
 *  else, surrounding whitespace included, is refused with a reason. Never
 *  throws. Accepts the string alone: finding a pointer inside pasted text
 *  is the caller's step. */
export function parsePointer(input: unknown): PointerParse {
  const refuse = (reason: PointerRefusal): PointerParse => ({ ok: false, reason })
  if (typeof input !== 'string') return refuse('not_string')
  if (input.length > POINTER_MAX_LENGTH) return refuse('too_long')
  if (!input.startsWith(POINTER_SCHEME)) return refuse('scheme')

  const parts = input.slice(POINTER_SCHEME.length).split('/')
  if (parts.length < 3) return refuse('shape')
  const [project_id, kind, ...rest] = parts as [string, string, ...string[]]
  if (!isId(project_id)) return refuse('id')
  if (!(POINTER_KINDS as readonly string[]).includes(kind)) return refuse('kind')

  if (kind === 'clip' || kind === 'brief') {
    if (rest.length !== 1) return refuse('shape')
    const [target] = rest as [string]
    if (!isId(target)) return refuse('id')
    return { ok: true, pointer: kind === 'clip' ? { project_id, kind, layer_id: target } : { project_id, kind, brief_id: target } }
  }

  // frame, point, range: the composition, then the time segment(s); the
  // placement, if any, hangs off the last segment.
  if (rest.length !== (kind === 'point' ? 3 : 2)) return refuse('shape')
  const composition_id = rest[0]!
  if (!isId(composition_id)) return refuse('id')
  let last = rest[rest.length - 1]!
  let placement: string | null = null
  const atIndex = last.indexOf('@')
  if (atIndex !== -1) {
    placement = last.slice(atIndex + 1)
    last = last.slice(0, atIndex)
    if (!isId(placement)) return refuse('id')
  }

  if (kind === 'frame') {
    const t_us = readTime(last)
    if (t_us === null) return refuse('time')
    return { ok: true, pointer: { project_id, kind, composition_id, t_us, placement } }
  }

  if (kind === 'range') {
    const span = last.split('-')
    if (span.length !== 2) return refuse('shape')
    const t_us = readTime(span[0]!)
    const end_t_us = readTime(span[1]!)
    if (t_us === null || end_t_us === null) return refuse('time')
    if (!(end_t_us > t_us)) return refuse('order')
    return { ok: true, pointer: { project_id, kind, composition_id, t_us, end_t_us, placement } }
  }

  const t_us = readTime(rest[1]!)
  if (t_us === null) return refuse('time')
  const xy = last.split(',')
  if (xy.length !== 2) return refuse('shape')
  if (!FRACTION.test(xy[0]!) || !FRACTION.test(xy[1]!)) return refuse('fraction')
  return { ok: true, pointer: { project_id, kind: 'point', composition_id, t_us, x: Number(xy[0]), y: Number(xy[1]), placement } }
}
