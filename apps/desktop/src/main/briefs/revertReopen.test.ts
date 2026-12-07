// A brief's Revert after the project was reopened (ADR 0166 § Three ways,
// path 2): its work's history went with the reopen, which is
// `BriefHistoryGone`, never `BriefBeforeBaseline` (work the user approved).
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from '../mcp/server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { BriefStore } from './store'
import { BriefOperations } from './operations'
import { followOf } from './resolve'
import { briefId } from './__tests__/fixtures'
import { runBriefRevertIpc, workedInEarlierOpening, type BriefRevertDeps } from './revert'
import { BRIEF_REVERT_CHANNEL, BRIEF_REVERT_CHECK_CHANNEL, type BriefRevertCheck, type BriefRevertResult } from '../../shared/review'
import type { Brief } from '../../shared/brief'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host() {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-revert-reopen'), idGen: ids, clock: () => '<TS>' })
  const agent = new AgentActivityService(actor, vi.fn())
  agent.start()
  const store = new BriefStore({ changed: vi.fn() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: (place) => followOf(actor.snapshot(), place), newId: () => briefId(++n), now: () => '2026-01-01T00:00:00.000Z' })
  const ts = {
    actor, agent, briefs: { store, operations },
    mcpCall: (name: string, argsJson: string, client?: string) => actor.mcpCall(name, argsJson, client),
    hybridDeps: { actor, compute: {}, enqueueDerivatives: vi.fn(), enqueueWorkspaceCopy: vi.fn(), workspaceDir: () => null, readFile: () => '', snapshotComposition: () => root(actor.snapshot()) },
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const call = (connection: string, name: string, args: Record<string, unknown> = {}) =>
    agent.run(connection, `client-${connection}`, name, args, false, () => handleCallTool(backend, () => ts, name, args, undefined, undefined, undefined, `client-${connection}`)) as Promise<Res>
  const brief = (text: string) => operations.create({ text, place: { kind: 'frame', composition_id: actor.snapshot().root_id, t_us: 0 } })
  /** The agent's answer, signed by the session the connection holds now. */
  const answer = (id: string, status: Brief['status'], reply?: string) => operations.answer(id, { revision: store.get(id)!.revision, status, ...(reply ? { reply } : {}) },
    { session_id: agent.snapshot().session?.id ?? null, connection_id: 'one', client: 'client-one' })
  let revision = 0
  actor.subscribe(() => { revision += 1 })
  const deps: BriefRevertDeps = {
    actor, sessionsServing: (id) => agent.sessionsServing(id), briefRevision: () => agent.briefAttributionRevision(),
    hasBrief: (id) => store.get(id) !== undefined,
    reviewVersion: () => ({ session: 1, revision, baseline_revision: actor.reviewRevision() }),
    // As the host wires it.
    workedEarlier: (id) => { const b = store.get(id); return b !== undefined && workedInEarlierOpening(b, (s) => agent.briefOf(s) !== undefined) },
  }
  const check = (id: string) => runBriefRevertIpc(deps, BRIEF_REVERT_CHECK_CHANNEL, { brief_id: id }) as BriefRevertCheck
  const revert = (id: string, version: unknown) => runBriefRevertIpc(deps, BRIEF_REVERT_CHANNEL, { brief_id: id, version }) as BriefRevertResult
  /** What a project opening does to the history and the sessions; the
   *  briefs, stored in the project, stay. */
  const reopen = () => { actor.replaceState(actor.snapshot()); agent.reset() }
  return { actor, agent, call, brief, answer, check, revert, reopen }
}

describe('a brief revert after a reopen', () => {
  it('answers BriefHistoryGone for work done in an earlier opening, recording nothing', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    expect((await h.call('one', 'add_track', { label: 'mine' })).isError).toBeFalsy()
    h.answer(mine.id, 'done', 'Added a track.')
    await h.call('one', 'end_agent_session')
    h.reopen()

    const check = h.check(mine.id)
    expect(check).toMatchObject({ allowed: false, reason: 'BriefHistoryGone', discarded: [] })
    const len = h.actor.historyStatus().len
    expect(h.revert(mine.id, check.version)).toMatchObject({ applied: false, reason: 'BriefHistoryGone' })
    expect(h.actor.historyStatus().len).toBe(len)
  })

  it('answers BriefHistoryGone for a brief an agent took without replying', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    h.answer(mine.id, 'taken')
    h.reopen()
    // Another brief's session in the new opening does not make it this one's.
    await h.call('two', 'begin_agent_session', { reason: 'Other', lock: false })
    expect(h.check(mine.id)).toMatchObject({ allowed: false, reason: 'BriefHistoryGone' })
  })

  it('keeps BriefBeforeBaseline for a brief no agent answered, and for one approved in this opening', async () => {
    const h = host()
    const untouched = h.brief('Untouched')
    h.reopen()
    expect(h.check(untouched.id)).toMatchObject({ allowed: false, reason: 'BriefBeforeBaseline' })

    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    expect((await h.call('one', 'add_track', { label: 'mine' })).isError).toBeFalsy()
    h.answer(mine.id, 'done', 'Added a track.')
    await h.call('one', 'end_agent_session')
    h.actor.approveReviewAll()
    expect(h.check(mine.id)).toMatchObject({ allowed: false, reason: 'BriefBeforeBaseline' })
  })

  it('tells an answer signed in this opening from one signed in an earlier one', () => {
    const answered = (session_id: string | null): Pick<Brief, 'status' | 'reply'> =>
      ({ status: 'done', reply: { text: 'done', by: { session_id, connection_id: 'c', client: 'x' }, at: '<TS>', stale: false } })
    const ofOpening = (s: string) => s === 'now'
    expect(workedInEarlierOpening(answered('before'), ofOpening)).toBe(true)
    expect(workedInEarlierOpening(answered(null), ofOpening)).toBe(true)
    expect(workedInEarlierOpening(answered('now'), ofOpening)).toBe(false)
    expect(workedInEarlierOpening({ status: 'open', reply: null }, ofOpening)).toBe(false)
    expect(workedInEarlierOpening({ status: 'closed', reply: null }, ofOpening)).toBe(false)
  })
})
