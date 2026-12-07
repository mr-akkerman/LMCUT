// The renderer's brief Revert channels (ADR 0166 § Three ways, path 2): the
// brief's entries found through the sessions serving it, the check the card
// reads, and the revert checked against the view token the user confirmed.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from '../mcp/server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { routeChannel } from '../state/router'
import { BriefStore } from './store'
import { BriefOperations } from './operations'
import { followOf } from './resolve'
import { briefId } from './__tests__/fixtures'
import { runBriefRevertIpc, type BriefRevertDeps } from './revert'
import { BRIEF_REVERT_CHANNEL, BRIEF_REVERT_CHECK_CHANNEL, type BriefRevertCheck, type BriefRevertResult } from '../../shared/review'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MISSING = '00000000-0000-4000-8000-00000000beef'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host() {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-revert-ipc'), idGen: ids, clock: () => '<TS>' })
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
  const track = async (connection: string, label: string) => {
    const out = await call(connection, 'add_track', { label })
    expect(out.isError).toBeFalsy()
    return (out.structuredContent as { track_id: string }).track_id
  }
  // The publication the host would name: one revision per project change.
  let revision = 0
  actor.subscribe(() => { revision += 1 })
  let open = true
  const deps: BriefRevertDeps = {
    actor, sessionsServing: (id) => agent.sessionsServing(id), briefRevision: () => agent.briefAttributionRevision(),
    hasBrief: (id) => store.get(id) !== undefined,
    reviewVersion: () => open ? { session: 1, revision, baseline_revision: actor.reviewRevision() } : null,
  }
  const check = (id: string) => runBriefRevertIpc(deps, BRIEF_REVERT_CHECK_CHANNEL, { brief_id: id }) as BriefRevertCheck
  const revert = (id: string, version: unknown) => runBriefRevertIpc(deps, BRIEF_REVERT_CHANNEL, { brief_id: id, version }) as BriefRevertResult
  return { actor, agent, call, brief, track, check, revert, deps, close: () => { open = false } }
}

const refusal = (fn: () => unknown) => {
  try { fn() } catch (e) { return JSON.parse((e as Error).message) }
  throw new Error('expected a refusal')
}

describe('brief revert channels', () => {
  it('route to the review kind, never as a command', () => {
    for (const ch of [BRIEF_REVERT_CHECK_CHANNEL, BRIEF_REVERT_CHANNEL]) expect(routeChannel(ch)).toEqual({ kind: 'review' })
  })

  it('reverts the brief its sessions served as one recorded step, with the token from the check', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    const x = await h.track('one', 'mine')
    await h.call('one', 'end_agent_session')

    const check = h.check(mine.id)
    expect(check).toMatchObject({ brief_id: mine.id, allowed: true, reason: null, discarded: [] })
    expect(check.version).toMatchObject({ brief_revision: h.agent.briefAttributionRevision() })
    const len = h.actor.historyStatus().len
    const r = h.revert(mine.id, check.version)
    expect(r).toMatchObject({ applied: true, reason: null, check: { allowed: false, reason: 'HistoryNotAtTip' } })
    expect(h.actor.historyStatus().len).toBe(len + 1)
    expect(root(h.actor.snapshot()).tracks.some((t) => t.id === x)).toBe(false)
  })

  it('lists the user’s own entries the revert would discard', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    await h.track('one', 'mine')
    expect(h.actor.dispatch('add_track', {}).ok).toBe(true)
    const op = h.actor.historyView(10).ops.at(-1)!
    expect(h.check(mine.id).discarded).toEqual([{ op_id: op.op_id, summary: op.summary, label_key: op.label_key, timestamp: op.timestamp }])
  })

  it('refuses another brief’s earlier work with the reason, recording nothing', async () => {
    const h = host()
    const first = h.brief('First'), second = h.brief('Second')
    await h.call('one', 'begin_agent_session', { reason: 'First', brief: first.id, lock: false })
    await h.track('one', 'first')
    await h.call('one', 'end_agent_session')
    await h.call('two', 'begin_agent_session', { reason: 'Second', brief: second.id, lock: false })
    await h.track('two', 'second')
    const check = h.check(first.id)
    expect(check).toMatchObject({ allowed: false, reason: 'BriefNotLatest' })
    const len = h.actor.historyStatus().len
    expect(h.revert(first.id, check.version)).toMatchObject({ applied: false, reason: 'BriefNotLatest' })
    expect(h.actor.historyStatus().len).toBe(len)
  })

  it('refuses under the lock the brief’s own session holds', async () => {
    const h = host()
    const mine = h.brief('Mine')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id })
    await h.track('one', 'mine')
    expect(h.check(mine.id)).toMatchObject({ allowed: false, reason: 'HistoryLocked' })
  })

  it('does nothing when the view moved since the check: a commit, or a session beginning for a brief', async () => {
    const h = host()
    const mine = h.brief('Mine'), other = h.brief('Other')
    await h.call('one', 'begin_agent_session', { reason: 'Mine', brief: mine.id, lock: false })
    await h.track('one', 'mine')
    await h.call('one', 'end_agent_session')
    const seen = h.check(mine.id)
    expect(h.actor.dispatch('add_track', {}).ok).toBe(true)
    const len = h.actor.historyStatus().len
    const moved = h.revert(mine.id, seen.version)
    expect(moved).toMatchObject({ applied: false, reason: 'ViewMoved', check: { allowed: true } })
    expect(h.actor.historyStatus().len).toBe(len)

    const fresh = moved.check
    await h.call('two', 'begin_agent_session', { reason: 'Other', brief: other.id, lock: false })
    expect(h.revert(mine.id, fresh.version)).toMatchObject({ applied: false, reason: 'ViewMoved' })
    expect(h.revert(mine.id, undefined)).toMatchObject({ applied: false, reason: 'ViewMoved' })
    expect(h.actor.historyStatus().len).toBe(len)
  })

  it('has no current view with no project open', async () => {
    const h = host()
    const mine = h.brief('Mine')
    h.close()
    expect(h.check(mine.id)).toEqual({ brief_id: mine.id, version: null, allowed: false, reason: 'ViewMoved', discarded: [] })
  })

  it('rejects an unknown brief or a malformed id as the brief channels do', () => {
    const h = host()
    expect(refusal(() => h.check(MISSING)).error).toBe('BriefNotFound')
    expect(refusal(() => runBriefRevertIpc(h.deps, BRIEF_REVERT_CHANNEL, { brief_id: 'x' })).error).toBe('InvalidArgument')
  })
})
