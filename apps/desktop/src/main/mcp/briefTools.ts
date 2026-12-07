// apps/desktop/src/main/mcp/briefTools.ts
// The agent's side of briefs (ADR 0165): the `project://briefs` read, its
// `read_project` view, a brief's changes (`project://briefs/{id}/changes`,
// ADR 0166) and the agent's one write, `update_brief`. Served by the host from the BriefStore beside the
// project, never through the actor: a brief records no history, advances no
// actor revision and ignores the history lock.
import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import { BRIEF_STATUSES, BRIEFS_URI, type BriefPlace, type BriefStatus, type BriefView } from '../../shared/brief.js'
import { resourceNotFound } from '../state/resource-views.js'
import type { Project } from '../state/model.js'
import { resolveBrief } from '../briefs/resolve.js'
import { BriefError, type BriefStore } from '../briefs/store.js'
import type { BriefOperations } from '../briefs/operations.js'
import { mcpDef, McpArgError } from '../state/mcp-commands.js'
import { toolRecord } from '../state/mcp-results.js'
import type { TackAttribution } from '../agent/tacks.js'
import type { SessionReview } from '../state/history.js'
import { toolErrorResult } from './toolResult.js'

/** Whether `uri` names the briefs resource (with or without its query). */
export function isBriefsUri(uri: string): boolean {
  return uri === BRIEFS_URI || uri.startsWith(`${BRIEFS_URI}?`)
}

const BRIEF_CHANGES_URI = /^project:\/\/briefs\/([^/?#]+)\/changes$/

/** The brief id `uri` names when it is a brief's changes resource
 *  (`project://briefs/{id}/changes`), else null. */
export function briefChangesId(uri: string): string | null {
  const m = BRIEF_CHANGES_URI.exec(uri)
  if (m === null) return null
  try { return decodeURIComponent(m[1]!) } catch { return m[1]! }
}

/** Where a brief's changes read the sessions: which serve the brief, and
 *  which brief another session serves (the activity service's records). */
export interface BriefSessions {
  sessionsServing(briefId: string): Set<string>
  briefOf(sessionId: string): string | null | undefined
}

/** `project://briefs/{id}/changes` (ADR 0166 § Three ways, path 3): what the
 *  work sessions serving brief `id` did since the review baseline, from
 *  `review` (`History.sessionReview` of those sessions). `changes` are the
 *  unreviewed changes, baseline against current, whose entities those
 *  sessions touched; `shared_with` names every other session, or agent commit
 *  outside any session, that touched one too, and `shared` marks those but the
 *  `reverting` sessions — ones serving a brief whose `reverts` is `id`, named
 *  with `reverting: true`: their edits are this work being put back and must
 *  not stop that work. A change
 *  `changed_after` was changed since the brief last touched it (the user's
 *  edits included, which attribution never names); one `changed_before` was
 *  changed between the baseline and the brief's first touch, so its `before`
 *  is not what the brief found. `entries` are the
 *  sessions' own history entries with what each did. `sessions_known` is
 *  false when no session of this opening served the brief: the list is empty
 *  whether its work came from an earlier opening or never was. An unknown
 *  brief is not found; an approved brief's work is no longer unreviewed, so
 *  it lists nothing. */
export function readBriefChangesResource(store: BriefStore, sessions: BriefSessions, reviewSessions: (ids: ReadonlySet<string>, reverting: ReadonlySet<string>) => SessionReview, uri: string, briefId: string): ServerResult {
  if (store.get(briefId) === undefined) resourceNotFound(`no brief ${briefId} — project://briefs lists them`)
  const own = sessions.sessionsServing(briefId)
  const reverting = new Set<string>()
  for (const b of store.list()) if (b.reverts === briefId) for (const s of sessions.sessionsServing(b.id)) reverting.add(s)
  const review = reviewSessions(own, reverting)
  const changes = review.changes.map(({ change, touched_by, changed_after, changed_before }) => {
    const others = touched_by.filter(s => s === null || !own.has(s))
    return {
      ...change,
      shared: others.some(s => s === null || !reverting.has(s)),
      shared_with: others.map(s => ({
        session_id: s, brief_id: s === null ? null : sessions.briefOf(s) ?? null,
        ...(s !== null && reverting.has(s) ? { reverting: true } : {}),
      })),
      changed_after,
      changed_before,
    }
  })
  const body = {
    brief_id: briefId,
    has_baseline: review.has_baseline,
    sessions_known: own.size > 0,
    sessions: [...own],
    changes,
    entries: review.entries,
    entries_complete: review.entries_complete,
  }
  return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(body, null, 2) }] } as unknown as ServerResult
}

/** The place as the user set it, in the surface's names: `t_end_us` for a
 *  range's end, and no follow anchor, which is the app's bookkeeping. */
function placeWire(place: BriefPlace): Record<string, unknown> {
  switch (place.kind) {
    case 'frame': return { kind: 'frame', composition_id: place.composition_id, t_us: place.t_us }
    case 'point': return { kind: 'point', composition_id: place.composition_id, t_us: place.t_us, x: place.x, y: place.y }
    case 'range': return { kind: 'range', composition_id: place.composition_id, t_us: place.t_us, t_end_us: place.end_t_us }
    case 'clip': return { kind: 'clip', composition_id: place.composition_id, layer_id: place.layer_id }
  }
}

/** A brief as MCP shows it. `text` is the user's, labelled as such; `reply`
 *  carries who wrote it, so one agent reading another's reply knows it is
 *  agent text, not the user's instruction. Where the brief stands now is at
 *  the top level (`placed`, `composition_id`, `t_us`, `t_end_us`). */
export function briefWire(b: BriefView): Record<string, unknown> {
  return {
    brief_id: b.id,
    text: b.text,
    written_by: 'user',
    status: b.status,
    revision: b.revision,
    placed: b.placed,
    composition_id: b.composition_id,
    t_us: b.t_us,
    t_end_us: b.end_t_us,
    place: placeWire(b.place),
    reply: b.reply === null ? null : { text: b.reply.text, written_by: 'agent', by: b.reply.by, at: b.reply.at, stale: b.reply.stale },
    reply_to: b.reply_to,
    reverts: b.reverts,
    created_at: b.created_at,
    updated_at: b.updated_at,
  }
}

const isStatus = (v: string): v is BriefStatus => (BRIEF_STATUSES as readonly string[]).includes(v)

interface BriefFilter { status: BriefStatus | null; composition: string | null }

/** The briefs of the project, oldest first, as MCP shows them, keeping those
 *  with the filter's status and placed now in its composition. A lost place
 *  is kept by a composition filter only while its stored composition matches,
 *  which is what `composition_id` reads. */
function briefRecords(store: BriefStore, project: Project, filter: BriefFilter): Record<string, unknown>[] {
  return store.list()
    .map(b => resolveBrief(project, b))
    .filter(b => (filter.status === null || b.status === filter.status) && (filter.composition === null || b.composition_id === filter.composition))
    .map(briefWire)
}

/** The query of a briefs URI, checked for shape: each key at most once, only
 *  `status` and `composition`, a known status. Answers the filter, or why the
 *  query is refused. Whether the composition exists is the read's to check: it
 *  can change while a subscription stands. */
export function parseBriefsQuery(uri: string): { filter: BriefFilter } | { problem: string } {
  const filter: BriefFilter = { status: null, composition: null }
  const q = uri.indexOf('?')
  if (q === -1) return { filter }
  const seen = new Set<string>()
  for (const [k, v] of new URLSearchParams(uri.slice(q + 1))) {
    if (seen.has(k)) return { problem: `query key '${k}' given twice on ${BRIEFS_URI} — give each at most once` }
    seen.add(k)
    if (k === 'status') {
      if (!isStatus(v)) return { problem: `unknown status '${v}' on ${BRIEFS_URI} — one of ${BRIEF_STATUSES.join(', ')}` }
      filter.status = v
    } else if (k === 'composition') {
      filter.composition = v
    } else {
      return { problem: `unknown query key '${k}' on ${BRIEFS_URI} — the queries are ?status=<status> and ?composition=<id>` }
    }
  }
  return { filter }
}

/** `project://briefs{?status,composition}`: every brief of the project, or
 *  those with one status or placed in one composition now. An unknown or
 *  repeated key, an unknown status or composition is not-found, as on the
 *  other scoped reads. */
export function readBriefsResource(store: BriefStore, project: Project, uri: string): ServerResult {
  const parsed = parseBriefsQuery(uri)
  if ('problem' in parsed) resourceNotFound(parsed.problem)
  const { filter } = parsed
  if (filter.composition !== null && project.compositions[filter.composition] === undefined) {
    resourceNotFound(`no composition ${filter.composition} — project://compositions lists them`)
  }
  return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(briefRecords(store, project, filter), null, 2) }] } as unknown as ServerResult
}

/** `read_project { view: "briefs", composition_id? }`: the records the
 *  resource serves, as text. */
export function readBriefsView(store: BriefStore, project: Project, compositionId: string | null): ServerResult {
  if (compositionId !== null && project.compositions[compositionId] === undefined) {
    return toolErrorResult({ code: 'invalid_params', message: `no composition ${compositionId} — project://compositions lists them`, data: { field: 'composition_id' } })
  }
  return { content: [{ type: 'text', text: JSON.stringify(briefRecords(store, project, { status: null, composition: compositionId })) }] } as unknown as ServerResult
}

/** A refusal an argument could fix — another id, a whole revision, a status
 *  the table allows — is `invalid_params`, as for tacks. A closed brief, one
 *  the user rewrote since it was read, and a project being switched are not:
 *  the agent has to re-read or wait, so they are `invalid_request`. */
function briefErrorResult(e: BriefError): ServerResult {
  const code = e.error === 'BriefClosed' || e.error === 'BriefChanged' || e.error === 'ProjectSwitching' || e.error === 'BriefLimit' ? 'invalid_request' : 'invalid_params'
  return toolErrorResult({ code, message: e.message, data: { error: e.error } })
}

/** The work session the calling connection holds, as `update_brief` reads
 *  it: its id and the brief it serves (null: none). */
export interface CallerSession { id: string; brief_id: string | null }

/** `update_brief`: the agent's answer, attributed to the calling connection
 *  (`call`, from the activity service) and to the work session it holds
 *  (`session`) when that session serves this brief. A session serving another
 *  brief is refused, as `begin_agent_session` refuses it (ADR 0166): its
 *  answer would read as that brief's work. Never through the actor, so it
 *  records nothing and the history lock does not apply. */
export function runUpdateBrief(operations: BriefOperations, project: Project, call: TackAttribution | null, session: CallerSession | null, args: Record<string, unknown>): ServerResult {
  try {
    const p = mcpDef('update_brief').parseDedicated!(args)
    if (call === null) return toolErrorResult({ code: 'internal', message: 'update_brief needs a current MCP connection to name who replied, and this call has none', data: { error: 'NoMcpConnection' } })
    const briefId = p.brief_id as string
    if (session !== null && session.brief_id !== null && session.brief_id !== briefId) {
      return toolErrorResult({ code: 'invalid_request', message: `Your work session serves brief ${session.brief_id}; a session answers only the brief it serves. End it with end_agent_session, or begin one with brief ${briefId}, then answer.`, data: { error: 'AgentSessionBriefMismatch', field: 'brief_id' } })
    }
    const brief = operations.answer(briefId, {
      revision: p.revision as number,
      ...(p.status !== undefined ? { status: p.status as BriefStatus } : {}),
      ...(p.reply !== undefined ? { reply: p.reply as string } : {}),
    }, { session_id: session?.brief_id === briefId ? session.id : null, connection_id: call.connection_id, client: call.client })
    return toolRecord(briefWire(resolveBrief(project, brief))) as unknown as ServerResult
  } catch (e) {
    if (e instanceof BriefError) return briefErrorResult(e)
    if (e instanceof McpArgError) return toolErrorResult(e.toJson())
    throw e
  }
}
