// The shape check for briefs read from `project.json`, which is outside the
// trust boundary (ADR 0165 § Limits and trust): a brief that does not match
// `shared/brief.ts` is dropped with a reason, never repaired, and never
// refuses the project.
import { isUuid } from '../state/ids'
import {
  BRIEF_CAPACITY, BRIEF_CLIENT_LIMIT, BRIEF_REPLY_LIMIT, BRIEF_STATUSES, BRIEF_TEXT_LIMIT,
  type Brief, type BriefFollow, type BriefPlace, type BriefReply,
} from '../../shared/brief'

/** Opaque strings the app writes (timestamps, connection ids) are short;
 *  the bound only keeps a hand-edited file from carrying megabytes. */
const TOKEN_LIMIT = 200

type Fields = Record<string, unknown>

const isObject = (v: unknown): v is Fields => v !== null && typeof v === 'object' && !Array.isArray(v)
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const isToken = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= TOKEN_LIMIT
const isFraction = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1

/** A problem with one brief, or null when it matches. */
export type BriefProblem = string | null

function followProblem(v: unknown): BriefProblem {
  if (v === null) return null
  if (!isObject(v)) return 'follow is not an object'
  if (!isUuid(v.layer)) return 'follow.layer is not a uuid'
  if (!isUuid(v.track)) return 'follow.track is not a uuid'
  const source = v.source
  if (!isObject(source) || !['video', 'audio', 'composition'].includes(source.kind as string) || !isUuid(source.id)) return 'follow.source is malformed'
  if (!isTime(v.src_us)) return 'follow.src_us is not a time'
  if (v.src_fraction !== undefined) {
    const f = v.src_fraction
    if (!isObject(f) || !Number.isSafeInteger(f.num) || !Number.isSafeInteger(f.den) || (f.den as number) <= 0) return 'follow.src_fraction is malformed'
  }
  return null
}

export function placeProblem(v: unknown): BriefProblem {
  if (!isObject(v)) return 'place is not an object'
  if (!isUuid(v.composition_id)) return 'place.composition_id is not a uuid'
  switch (v.kind) {
    case 'clip':
      return isUuid(v.layer_id) ? null : 'place.layer_id is not a uuid'
    case 'frame':
    case 'point':
    case 'range':
      if (!isTime(v.t_us)) return 'place.t_us is not a time'
      if (v.kind === 'point' && (!isFraction(v.x) || !isFraction(v.y))) return 'place.x or place.y is outside 0..1'
      if (v.kind === 'range' && (!isTime(v.end_t_us) || (v.end_t_us as number) <= (v.t_us as number))) return 'place.end_t_us does not end after t_us'
      return followProblem(v.follow)
    default:
      return 'place.kind is unknown'
  }
}

function replyProblem(v: unknown): BriefProblem {
  if (v === null) return null
  if (!isObject(v)) return 'reply is not an object'
  if (typeof v.text !== 'string' || v.text.length > BRIEF_REPLY_LIMIT) return 'reply.text is not text within its limit'
  const by = v.by
  if (!isObject(by)) return 'reply.by is not an object'
  if (by.session_id !== null && !isToken(by.session_id)) return 'reply.by.session_id is malformed'
  if (!isToken(by.connection_id)) return 'reply.by.connection_id is malformed'
  if (typeof by.client !== 'string' || by.client.length > BRIEF_CLIENT_LIMIT) return 'reply.by.client is not text within its limit'
  if (!isToken(v.at)) return 'reply.at is malformed'
  if (typeof v.stale !== 'boolean') return 'reply.stale is not a boolean'
  return null
}

/** Why `v` is not a well-formed brief, or null. */
export function briefProblem(v: unknown): BriefProblem {
  if (!isObject(v)) return 'not an object'
  if (!isUuid(v.id)) return 'id is not a uuid'
  if (typeof v.text !== 'string' || v.text.trim().length === 0 || v.text.length > BRIEF_TEXT_LIMIT) return 'text is empty or over its limit'
  if (!(BRIEF_STATUSES as readonly unknown[]).includes(v.status)) return 'status is unknown'
  if (!isTime(v.revision)) return 'revision is not a count'
  if (v.reply_to !== null && !isToken(v.reply_to)) return 'reply_to is malformed'
  if (v.reverts !== null && !isUuid(v.reverts)) return 'reverts is not a uuid'
  if (!isToken(v.created_at) || !isToken(v.updated_at)) return 'created_at or updated_at is malformed'
  return placeProblem(v.place) ?? replyProblem(v.reply)
}

/** Only the fields `Brief` declares, so a hand-added field never rides along
 *  into the store or back out on save. */
function canonical(v: Fields): Brief {
  const p = v.place as Fields
  const follow = (f: unknown): BriefFollow | null => {
    if (f === null) return null
    const o = f as Fields & BriefFollow
    return { layer: o.layer, track: o.track, source: { kind: o.source.kind, id: o.source.id }, src_us: o.src_us,
      ...(o.src_fraction ? { src_fraction: { num: o.src_fraction.num, den: o.src_fraction.den } } : {}) }
  }
  let place: BriefPlace
  switch (p.kind) {
    case 'clip': place = { kind: 'clip', composition_id: p.composition_id as string, layer_id: p.layer_id as string }; break
    case 'frame': place = { kind: 'frame', composition_id: p.composition_id as string, t_us: p.t_us as number, follow: follow(p.follow) }; break
    case 'point': place = { kind: 'point', composition_id: p.composition_id as string, t_us: p.t_us as number, x: p.x as number, y: p.y as number, follow: follow(p.follow) }; break
    default: place = { kind: 'range', composition_id: p.composition_id as string, t_us: p.t_us as number, end_t_us: p.end_t_us as number, follow: follow(p.follow) }
  }
  const r = v.reply as (Fields & BriefReply) | null
  const reply: BriefReply | null = r === null ? null : {
    text: r.text, by: { session_id: r.by.session_id, connection_id: r.by.connection_id, client: r.by.client }, at: r.at, stale: r.stale,
  }
  return {
    id: v.id as string, text: v.text as string, place, status: v.status as Brief['status'], revision: v.revision as number,
    reply, reply_to: v.reply_to as string | null, reverts: v.reverts as string | null,
    created_at: v.created_at as string, updated_at: v.updated_at as string,
  }
}

/** One brief as the store holds it, or the reason it cannot be held. */
export function parseBrief(v: unknown): { brief: Brief } | { problem: string } {
  const problem = briefProblem(v)
  return problem === null ? { brief: canonical(v as Fields) } : { problem }
}

export interface ParsedBriefs {
  briefs: Brief[]
  /** One line per brief left out, naming its index in the file. */
  dropped: string[]
}

/** Reasons named one by one; the rest are counted, so a hostile file of a
 *  million entries makes one short log row. */
const REASONS_LISTED = 20

/** The `briefs` key of a project file. Absent reads as none; the first of
 *  duplicate ids wins; past `capacity` the rest are left out unread. */
export function parseBriefs(raw: unknown, capacity = BRIEF_CAPACITY): ParsedBriefs {
  if (raw === undefined) return { briefs: [], dropped: [] }
  if (!Array.isArray(raw)) return { briefs: [], dropped: ['briefs is not a list'] }
  const briefs: Brief[] = []
  const dropped: string[] = []
  let unlisted = 0
  const drop = (reason: string) => { if (dropped.length < REASONS_LISTED) dropped.push(reason); else unlisted++ }
  const seen = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    if (briefs.length >= capacity) {
      drop(`briefs[${i}..${raw.length - 1}]: over the ${capacity}-brief capacity`)
      break
    }
    const parsed = parseBrief(raw[i])
    if ('problem' in parsed) { drop(`briefs[${i}]: ${parsed.problem}`); continue }
    if (seen.has(parsed.brief.id)) { drop(`briefs[${i}]: duplicate id`); continue }
    seen.add(parsed.brief.id)
    briefs.push(parsed.brief)
  }
  if (unlisted > 0) dropped.push(`and ${unlisted} more`)
  return { briefs, dropped }
}
