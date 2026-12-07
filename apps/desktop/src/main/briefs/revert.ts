// A brief's Revert through history (ADR 0166 § Three ways, path 2): the
// renderer's check and revert channels, and the scope read that picks a
// card's path. Which entries are the brief's is the activity service's
// session-to-brief map; what may be restored is `History.briefRestorePlan`;
// a brief none of this opening's sessions serve is told apart by its record
// (`workedInEarlierOpening`). No MCP verb reaches this file.
import {
  BRIEF_REVERT_CHANNEL, BRIEF_REVERT_CHECK_CHANNEL,
  type BriefReviewScope, type BriefReviewVersion, type BriefRevertCheck, type BriefRevertDiscarded, type BriefRevertResult, type ReviewVersion,
} from '../../shared/review'
import type { Brief, BriefRefusal } from '../../shared/brief'
import type { ActorHandle, BriefRevertOutcome } from '../state/actor'
import { isUuid } from '../state/ids'

export interface BriefRevertDeps {
  actor: Pick<ActorHandle, 'briefRevertCheck' | 'revertBrief'>
  /** The work sessions of this opening serving the brief. */
  sessionsServing: (briefId: string) => ReadonlySet<string>
  /** `AgentActivityService.briefAttributionRevision`. */
  briefRevision: () => number
  hasBrief: (briefId: string) => boolean
  /** Whether the brief's work was done in an earlier opening of the project
   *  (`workedInEarlierOpening` on its record); absent, no brief's was. */
  workedEarlier?: (briefId: string) => boolean
  /** The current review view's token, null while nothing is current (no
   *  project open, or one being replaced): what Approve all checks too. */
  reviewVersion: () => ReviewVersion | null
}

/** A brief that no session of this opening serves, whose record says an
 *  agent answered it (a reply, or the status `taken` or `done`), was worked
 *  in an earlier opening — unless its reply names a session of this one,
 *  which then served another brief or none. That work's history went with
 *  the reopen (ADR 0166 § Three ways, path 2: `BriefHistoryGone`); a brief
 *  nobody answered has no work to revert. */
export function workedInEarlierOpening(brief: Pick<Brief, 'status' | 'reply'>, sessionOfOpening: (sessionId: string) => boolean): boolean {
  const session = brief.reply?.by.session_id ?? null
  if (session !== null && sessionOfOpening(session)) return false
  return brief.reply !== null || brief.status === 'taken' || brief.status === 'done'
}

function refusal(error: BriefRefusal['error'], message: string): Error {
  return new Error(JSON.stringify({ error, message } satisfies BriefRefusal))
}

function briefId(deps: BriefRevertDeps, args: Record<string, unknown>): string {
  if (!isUuid(args.brief_id)) throw refusal('InvalidArgument', 'brief_id must be a brief id')
  if (!deps.hasBrief(args.brief_id)) throw refusal('BriefNotFound', `no brief ${args.brief_id}`)
  return args.brief_id
}

const discarded = (o: BriefRevertOutcome): BriefRevertDiscarded[] => o.discarded.map(e => ({
  op_id: e.op_id, summary: e.summary, label_key: e.label_key, ...(e.label_args ? { label_args: e.label_args } : {}), timestamp: e.timestamp,
}))

function version(deps: BriefRevertDeps): BriefReviewVersion | null {
  const v = deps.reviewVersion()
  return v === null ? null : { ...v, brief_revision: deps.briefRevision() }
}

/** The brief's sessions, or why its work is not in this opening's history:
 *  with none serving it, history alone would answer `BriefBeforeBaseline`,
 *  which says the user approved work that was in fact lost to a reopen. */
function sessionsOf(deps: BriefRevertDeps, id: string): ReadonlySet<string> | BriefRevertOutcome {
  const sessions = deps.sessionsServing(id)
  if (sessions.size === 0 && deps.workedEarlier?.(id) === true) return { ok: false, reason: 'BriefHistoryGone', discarded: [] }
  return sessions
}
const isOutcome = (x: ReadonlySet<string> | BriefRevertOutcome): x is BriefRevertOutcome => 'ok' in x

function check(deps: BriefRevertDeps, id: string): BriefRevertCheck {
  const v = version(deps)
  if (v === null) return { brief_id: id, version: null, allowed: false, reason: 'ViewMoved', discarded: [] }
  const s = sessionsOf(deps, id)
  const o = isOutcome(s) ? s : deps.actor.briefRevertCheck(s)
  return { brief_id: id, version: v, allowed: o.ok, reason: o.ok ? null : o.reason, discarded: discarded(o) }
}

function sameVersion(held: unknown, current: BriefReviewVersion | null): boolean {
  if (current === null || typeof held !== 'object' || held === null) return false
  const h = held as Partial<BriefReviewVersion>
  return h.session === current.session && h.revision === current.revision
    && h.baseline_revision === current.baseline_revision && h.brief_revision === current.brief_revision
}

function revert(deps: BriefRevertDeps, id: string, held: unknown): BriefRevertResult {
  if (!sameVersion(held, version(deps))) return { applied: false, reason: 'ViewMoved', check: check(deps, id) }
  const s = sessionsOf(deps, id)
  const o = isOutcome(s) ? s : deps.actor.revertBrief(s)
  return { applied: o.ok, reason: o.ok ? null : o.reason, check: check(deps, id) }
}

/** Run one of the two channels. A refusal ADR 0166 lists is the answer's
 *  `reason`; an unknown brief or a malformed id rejects with the
 *  `BriefRefusal` JSON as its message, as the brief channels do. */
export function runBriefRevertIpc(deps: BriefRevertDeps, channel: string, args: Record<string, unknown>): BriefRevertCheck | BriefRevertResult {
  const id = briefId(deps, args)
  if (channel === BRIEF_REVERT_CHECK_CHANNEL) return check(deps, id)
  if (channel === BRIEF_REVERT_CHANNEL) return revert(deps, id, args.version)
  throw refusal('InvalidArgument', `unknown brief revert channel ${channel}`)
}

export interface BriefScopeDeps {
  actor: Pick<ActorHandle, 'reviewScope'>
  sessionsServing: (briefId: string) => ReadonlySet<string>
  hasBrief: (briefId: string) => boolean
  reviewVersion: () => ReviewVersion | null
}

/** `review_brief_scope { brief_id }`: whether the brief's work is all that
 *  awaits review (`History.reviewScope`), with the view it was read against.
 *  An unknown brief or a malformed id rejects as the other channels do. */
export function runBriefScopeIpc(deps: BriefScopeDeps, args: Record<string, unknown>): BriefReviewScope {
  if (!isUuid(args.brief_id)) throw refusal('InvalidArgument', 'brief_id must be a brief id')
  if (!deps.hasBrief(args.brief_id)) throw refusal('BriefNotFound', `no brief ${args.brief_id}`)
  const version = deps.reviewVersion()
  if (version === null) return { brief_id: args.brief_id, version: null, scope: 'none' }
  return { brief_id: args.brief_id, version, scope: deps.actor.reviewScope(deps.sessionsServing(args.brief_id)) }
}
