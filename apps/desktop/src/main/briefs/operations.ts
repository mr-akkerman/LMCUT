// What the user and the agent may do to a brief (ADR 0165 § Who writes
// what). Every operation checks before it writes, so a refusal leaves the
// store as it was. None goes through history: undo never touches a brief.
import { randomUUID } from 'node:crypto'
import {
  BRIEF_CLIENT_LIMIT, BRIEF_REPLY_LIMIT, BRIEF_STATUSES, BRIEF_TEXT_LIMIT, briefStatusAllowed,
  type Brief, type BriefFollow, type BriefPlace, type BriefPlaceInput, type BriefReplyBy, type BriefStatus,
} from '../../shared/brief'
import { BriefError, type BriefStore } from './store'
import { placeProblem } from './parse'

export type { BriefPlaceInput } from '../../shared/brief'

export interface BriefOperationsDeps {
  store: BriefStore
  /** The content a frame, point or range place moves with, read from the
   *  current project at the moment the place is set; null when none. */
  followOf: (place: Exclude<BriefPlaceInput, { kind: 'clip' }>) => BriefFollow | null
  /** Whether a tack of the current project opening has this id. A brief's
   *  `reply_to` must name one when it is written. Absent: none does. */
  liveTack?: (id: string) => boolean
  /** The composition a brief's place stands in now (pre-compose and moves
   *  carry it along), or null when it is lost. Absent: only the stored one
   *  counts. */
  compositionNow?: (brief: Readonly<Brief>) => string | null
  now?: () => string
  newId?: () => string
}

export interface BriefCreateInput {
  text: string
  place: BriefPlaceInput
  reply_to?: string | null
  reverts?: string | null
  /** A brief whose follow anchor the place takes instead of one read from
   *  the project now, so the new brief follows the content that brief
   *  follows. Only a frame, point or range place takes it, from a brief with
   *  one of those places. */
  follow_from?: string | null
}

export interface BriefEditInput {
  text?: string
  place?: BriefPlaceInput
}

/** The agent's answer: a status, a reply, or both, against the revision it read. */
export interface BriefAnswerInput {
  revision: number
  status?: BriefStatus
  reply?: string
}

export class BriefOperations {
  private readonly now: () => string
  private readonly newId: () => string

  constructor(private readonly deps: BriefOperationsDeps) {
    this.now = deps.now ?? (() => new Date().toISOString())
    this.newId = deps.newId ?? randomUUID
  }

  /** A brief with `reply_to` is the user's answer to an agent question
   *  (ADR 0165 § Links between entities). It answers only a question that is
   *  still asked, so the tack must exist now; it may go away later. The tack
   *  itself is left as it is: answering is not resolving it. */
  create(input: BriefCreateInput): Readonly<Brief> {
    const replyTo = input.reply_to ?? null
    if (replyTo !== null && this.deps.liveTack?.(replyTo) !== true) {
      throw new BriefError('TackNotFound', `reply_to: no tack ${replyTo} in this project opening; a brief answers only a question the agent still asks`)
    }
    const at = this.now()
    return this.deps.store.put({
      id: this.newId(),
      text: userText(input.text),
      place: this.placeOf(input.place, input.follow_from ?? null),
      status: 'open',
      revision: 0,
      reply: null,
      reply_to: replyTo,
      reverts: input.reverts ?? null,
      created_at: at,
      updated_at: at,
    })
  }

  /** A rewrite of what the brief asks or where: a new revision, open again,
   *  and any reply marked stale. */
  edit(id: string, input: BriefEditInput): Readonly<Brief> {
    const brief = this.require(id)
    if (input.text === undefined && input.place === undefined) throw new BriefError('InvalidArgument', 'nothing to change: give text, place or both')
    const text = input.text === undefined ? brief.text : userText(input.text)
    const place = input.place === undefined || samePlaceInput(brief.place, input.place) ? brief.place : this.placeOf(input.place)
    // Nothing the agent read has changed, so nothing it wrote goes stale.
    if (text === brief.text && place === brief.place) return brief
    return this.deps.store.put({
      ...brief,
      text,
      place,
      status: 'open',
      revision: brief.revision + 1,
      reply: brief.reply === null ? null : { ...brief.reply, stale: true },
      updated_at: this.now(),
    })
  }

  /** The user reopens or closes a brief; the text is unchanged, so the
   *  revision is too. */
  setStatus(id: string, status: BriefStatus): Readonly<Brief> {
    const brief = this.require(id)
    if (!briefStatusAllowed('user', brief.status, status)) {
      throw new BriefError('BriefStatusNotAllowed', `the user may only reopen or close a brief, not set it ${status}`)
    }
    if (status === brief.status) return brief
    return this.deps.store.put({ ...brief, status, updated_at: this.now() })
  }

  delete(id: string): void {
    this.deps.store.remove(this.require(id).id)
  }

  /** The agent's only write. Refusals, in order: unknown brief, closed brief,
   *  a revision the user has since moved past, a status the agent may not
   *  set. */
  answer(id: string, input: BriefAnswerInput, by: BriefReplyBy): Readonly<Brief> {
    if (!Number.isSafeInteger(input.revision) || input.revision < 0) throw new BriefError('InvalidArgument', 'revision must be the whole number you read from the brief')
    if (input.status !== undefined && !(BRIEF_STATUSES as readonly unknown[]).includes(input.status)) {
      throw new BriefError('InvalidArgument', `status must be one of ${BRIEF_STATUSES.join(', ')}`)
    }
    if (input.reply !== undefined && typeof input.reply !== 'string') throw new BriefError('InvalidArgument', 'reply must be text')
    const brief = this.require(id)
    if (brief.status === 'closed') throw new BriefError('BriefClosed', `brief ${id} is closed; the user closed it, so there is nothing to answer`)
    if (input.revision !== brief.revision) {
      throw new BriefError('BriefChanged', `you sent revision ${input.revision}, but brief ${id} is at revision ${brief.revision}; read it again`)
    }
    if (input.status === undefined && input.reply === undefined) throw new BriefError('InvalidArgument', 'nothing to answer: give status, reply or both')
    const status = input.status ?? brief.status
    if (!briefStatusAllowed('agent', brief.status, status)) {
      throw new BriefError('BriefStatusNotAllowed', `the agent may not move a brief from ${brief.status} to ${status}`)
    }
    if (input.reply !== undefined && input.reply.length > BRIEF_REPLY_LIMIT) {
      throw new BriefError('InvalidArgument', `reply is longer than ${BRIEF_REPLY_LIMIT} characters`)
    }
    // The client name is the connection's own label, not this call's to fix.
    const signed: BriefReplyBy = { session_id: by.session_id, connection_id: by.connection_id, client: by.client.slice(0, BRIEF_CLIENT_LIMIT) }
    // An answer that changes nothing writes nothing, as edit and setStatus.
    // The same text from another signer, or over a stale reply, is a change.
    const sameReply = input.reply === undefined || (brief.reply !== null && !brief.reply.stale && brief.reply.text === input.reply
      && brief.reply.by.session_id === signed.session_id && brief.reply.by.connection_id === signed.connection_id && brief.reply.by.client === signed.client)
    if (status === brief.status && sameReply) return brief
    const at = this.now()
    return this.deps.store.put({
      ...brief,
      status,
      reply: input.reply === undefined ? brief.reply : { text: input.reply, by: signed, at, stale: false },
      updated_at: at,
    })
  }

  /** The follow anchor `id`'s place holds, null included: a place that keeps
   *  its own times passes that on rather than taking whatever is under them
   *  now. Only a place of the same kind, in the composition the source was
   *  written in or stands in now, takes it: an anchor carried to another
   *  composition or kind would move a place it never described. */
  private followOfBrief(id: string, input: Exclude<BriefPlaceInput, { kind: 'clip' }>): BriefFollow | null {
    const source = this.require(id)
    const place = source.place
    if (place.kind === 'clip') throw new BriefError('InvalidArgument', `follow_from: brief ${id} has a clip place, which has no follow anchor`)
    if (place.kind !== input.kind) throw new BriefError('InvalidArgument', `follow_from: brief ${id} has a ${place.kind} place; only a ${place.kind} place takes its follow anchor`)
    if (input.composition_id !== place.composition_id && input.composition_id !== this.deps.compositionNow?.(source)) {
      throw new BriefError('InvalidArgument', `follow_from: brief ${id} is not in composition ${input.composition_id}; its follow anchor stays in its own composition`)
    }
    return place.follow === null ? null : structuredClone(place.follow)
  }

  private require(id: string): Readonly<Brief> {
    const brief = this.deps.store.get(id)
    if (brief === undefined) throw new BriefError('BriefNotFound', `no brief ${id}`)
    return brief
  }

  private placeOf(input: BriefPlaceInput, followFrom: string | null = null): BriefPlace {
    // Checked before the project is read for the follow anchor.
    const problem = placeProblem(input.kind === 'clip' ? input : { ...input, follow: null })
    if (problem !== null) throw new BriefError('InvalidArgument', problem)
    if (input.kind === 'clip') {
      if (followFrom !== null) throw new BriefError('InvalidArgument', 'follow_from: a clip place follows its layer and takes no follow anchor')
      return { kind: 'clip', composition_id: input.composition_id, layer_id: input.layer_id }
    }
    const follow = followFrom === null ? this.deps.followOf(input) : this.followOfBrief(followFrom, input)
    switch (input.kind) {
      case 'frame': return { kind: 'frame', composition_id: input.composition_id, t_us: input.t_us, follow }
      case 'point': return { kind: 'point', composition_id: input.composition_id, t_us: input.t_us, x: input.x, y: input.y, follow }
      case 'range': return { kind: 'range', composition_id: input.composition_id, t_us: input.t_us, end_t_us: input.end_t_us, follow }
    }
  }
}

/** Whether the user picked the place a brief already has, so its follow
 *  anchor stands. */
function samePlaceInput(place: BriefPlace, input: BriefPlaceInput): boolean {
  const { follow: _follow, ...stored } = place as BriefPlace & { follow?: unknown }
  const keys = Object.keys(stored)
  return keys.length === Object.keys(input).length && keys.every(k => (stored as Record<string, unknown>)[k] === (input as Record<string, unknown>)[k])
}

function userText(text: string): string {
  if (typeof text !== 'string' || text.trim().length === 0) throw new BriefError('InvalidArgument', 'a brief needs text')
  if (text.length > BRIEF_TEXT_LIMIT) throw new BriefError('InvalidArgument', `text is longer than ${BRIEF_TEXT_LIMIT} characters`)
  return text
}
