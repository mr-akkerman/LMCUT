// apps/desktop/src/main/mcp/server.briefSession.test.ts
// The agent's write to a brief and a work session's brief (ADR 0165, ADR
// 0166): `update_brief` answers through the host's BriefOperations, attributed
// to the calling connection and its session, outside history and the lock;
// `begin_agent_session { brief }` binds a session to one brief; and every
// history entry an agent records names the work session it ran in.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool, handleReadResource } from './server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { briefId } from '../briefs/__tests__/fixtures'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MISSING = '00000000-0000-4000-8000-00000000beef'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host() {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-session'), idGen: ids, clock: () => '<TS>' })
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
  /** A call as the activity service sees it: attributed to `connection`. */
  const call = (connection: string, name: string, args: Record<string, unknown> = {}) =>
    agent.run(connection, `client-${connection}`, name, args, false, () => handleCallTool(backend, () => ts, name, args, undefined, undefined, undefined, `client-${connection}`)) as Promise<Res>
  const brief = (text = 'Tighten this') => operations.create({ text, place: { kind: 'frame', composition_id: actor.snapshot().root_id, t_us: 0 } })
  const session = async () => JSON.parse(((await handleReadResource(backend, () => ts, 'project://session')) as any).contents[0].text)
  const lastOp = () => { const v = actor.historyView(50); return v.ops[v.ops.length - 1]! }
  return { actor, agent, store, operations, call, brief, session, lastOp }
}

const data = (r: Res) => r.structuredContent as Record<string, unknown>
const json = (r: Res) => JSON.parse(r.content[0]!.text)

describe('update_brief', () => {
  it('answers the brief as project://briefs reads it, signed by the connection and the session it holds', async () => {
    const h = host()
    const b = h.brief()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id }))
    const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status: 'done', reply: 'Trimmed the pause' })
    expect(out.isError).toBeFalsy()
    expect(json(out)).toMatchObject({
      brief_id: b.id, text: 'Tighten this', written_by: 'user', status: 'done', revision: 0,
      reply: { text: 'Trimmed the pause', written_by: 'agent', by: { session_id: began.id, connection_id: 'one', client: 'client-one' }, stale: false },
    })
    expect(h.store.get(b.id)).toMatchObject({ status: 'done', reply: { by: { session_id: began.id } } })
  })

  it('names no session for a connection that holds none, even while another connection holds one', async () => {
    const h = host()
    const b = h.brief()
    await h.call('one', 'begin_agent_session', { reason: 'Other work' })
    const out = await h.call('two', 'update_brief', { brief_id: b.id, revision: 0, reply: 'Looking at it' })
    expect(json(out).reply.by).toEqual({ session_id: null, connection_id: 'two', client: 'client-two' })
  })

  it('records nothing in history and is not held by another connection’s history lock', async () => {
    const h = host()
    const b = h.brief()
    await h.call('one', 'begin_agent_session', { reason: 'Locked work' })
    expect(h.actor.historyStatus().lock_reason).toBe('Locked work')
    const before = h.actor.historyView(50)
    const out = await h.call('two', 'update_brief', { brief_id: b.id, revision: 0, status: 'taken' })
    expect(out.isError).toBeFalsy()
    const after = h.actor.historyView(50)
    expect(after.len).toBe(before.len)
    expect(after.cursor).toBe(before.cursor)
    expect(h.store.get(b.id)!.status).toBe('taken')
  })

  it('refuses a closed brief before looking at the revision', async () => {
    const h = host()
    const b = h.brief()
    h.operations.setStatus(b.id, 'closed')
    const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 7, status: 'done' })
    expect(out.isError).toBe(true)
    expect(data(out)).toMatchObject({ code: 'invalid_request', error: 'BriefClosed' })
  })

  it('refuses a revision the user has moved past, and leaves the brief as it was', async () => {
    const h = host()
    const b = h.brief()
    h.operations.edit(b.id, { text: 'Tighten it more' })
    const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status: 'done', reply: 'Done' })
    expect(data(out)).toMatchObject({ code: 'invalid_request', error: 'BriefChanged' })
    expect(h.store.get(b.id)).toMatchObject({ status: 'open', revision: 1, reply: null })
  })

  it('refuses a status the agent may not set', async () => {
    const h = host()
    const b = h.brief()
    for (const status of ['closed', 'open']) {
      if (status === 'open') h.operations.answer(b.id, { revision: 0, status: 'taken' }, { session_id: null, connection_id: 'x', client: 'x' })
      const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status })
      expect(data(out), status).toMatchObject({ code: 'invalid_params', error: 'BriefStatusNotAllowed' })
    }
    expect(h.store.get(b.id)!.status).toBe('taken')
  })

  it('refuses an unknown brief', async () => {
    const h = host()
    const out = await h.call('one', 'update_brief', { brief_id: MISSING, revision: 0, status: 'taken' })
    expect(data(out)).toMatchObject({ code: 'invalid_params', error: 'BriefNotFound' })
  })

  it('refuses bad arguments with nothing written', async () => {
    const h = host()
    const b = h.brief()
    const cases: Array<[Record<string, unknown>, string | undefined]> = [
      [{ brief_id: 'not-an-id', revision: 0, status: 'taken' }, undefined],
      [{ brief_id: b.id, status: 'taken' }, undefined],
      [{ brief_id: b.id, revision: 0, status: 'finished' }, undefined],
      [{ brief_id: b.id, revision: 0, reply: 42 }, undefined],
      [{ brief_id: b.id, revision: -1, status: 'taken' }, 'InvalidArgument'],
      [{ brief_id: b.id, revision: 0.5, status: 'taken' }, 'InvalidArgument'],
      [{ brief_id: b.id, revision: 0 }, 'InvalidArgument'],
      [{ brief_id: b.id, revision: 0, reply: 'x'.repeat(4001) }, 'InvalidArgument'],
    ]
    for (const [args, error] of cases) {
      const out = await h.call('one', 'update_brief', args)
      expect(out.isError, JSON.stringify(args).slice(0, 80)).toBe(true)
      expect(data(out).code).toBe('invalid_params')
      if (error) expect(data(out).error).toBe(error)
    }
    expect(h.store.get(b.id)).toMatchObject({ status: 'open', reply: null, updated_at: '2026-01-01T00:00:00.000Z' })
  })

  it('is served by the host: a bare actor says so', () => {
    const ids = seededGen()
    const actor = createActor({ initial: blankProject(ids, 'bare'), idGen: ids })
    const r = actor.mcpCall('update_brief', JSON.stringify({ brief_id: MISSING, revision: 0, status: 'taken' }))
    expect(r.ok).toBe(false)
  })
})

describe('begin_agent_session { brief }', () => {
  it('stores the brief on the session, visible in project://session', async () => {
    const h = host()
    const b = h.brief()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id }))
    expect(began.brief_id).toBe(b.id)
    expect((await h.session()).active).toMatchObject({ id: began.id, brief_id: b.id })
  })

  it('a session begun without a brief serves none', async () => {
    const h = host()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Plain work' }))
    expect(began.brief_id).toBeNull()
    expect((await h.session()).active.brief_id).toBeNull()
  })

  it('refuses an unknown brief before beginning anything', async () => {
    const h = host()
    const out = await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: MISSING })
    expect(data(out)).toMatchObject({ code: 'invalid_params', error: 'BriefNotFound' })
    expect(h.agent.snapshot().session).toBeNull()
    expect(h.actor.listCheckpoints()).toEqual([])
    expect(h.actor.historyStatus().lock_reason).toBeUndefined()
  })

  it('refuses a closed brief before beginning anything, and before taking over another session', async () => {
    const h = host()
    const b = h.brief()
    h.operations.setStatus(b.id, 'closed')
    const held = json(await h.call('one', 'begin_agent_session', { reason: 'Held' }))
    const out = await h.call('two', 'begin_agent_session', { reason: 'Brief work', brief: b.id, force: true })
    expect(data(out)).toMatchObject({ code: 'invalid_request', error: 'BriefClosed' })
    expect(h.agent.snapshot().session).toMatchObject({ id: held.id, connection_id: 'one' })
  })

  it('a repeat naming the same brief, or none, returns the session; naming another is refused', async () => {
    const h = host()
    const first = h.brief('First'), second = h.brief('Second')
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: first.id }))
    expect(json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: first.id })).id).toBe(began.id)
    expect(json(await h.call('one', 'begin_agent_session', { reason: 'Brief work' })).id).toBe(began.id)
    const out = await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: second.id })
    expect(data(out)).toMatchObject({ code: 'invalid_request', error: 'AgentSessionBriefMismatch', field: 'brief' })
    expect(h.agent.snapshot().session).toMatchObject({ id: began.id, brief_id: first.id })
  })

  it('a session that serves no brief refuses a repeat naming one', async () => {
    const h = host()
    const b = h.brief()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Plain work' }))
    const out = await h.call('one', 'begin_agent_session', { reason: 'Plain work', brief: b.id })
    expect(data(out)).toMatchObject({ error: 'AgentSessionBriefMismatch' })
    expect(h.agent.snapshot().session).toMatchObject({ id: began.id, brief_id: null })
  })

  it('a new session after the end may serve another brief', async () => {
    const h = host()
    const first = h.brief('First'), second = h.brief('Second')
    await h.call('one', 'begin_agent_session', { reason: 'First', brief: first.id })
    await h.call('one', 'end_agent_session')
    const next = json(await h.call('one', 'begin_agent_session', { reason: 'Second', brief: second.id }))
    expect(next.brief_id).toBe(second.id)
  })
})

describe('history entries name the work session that recorded them', () => {
  it('an agent commit inside its connection’s session carries the session id; outside one, none', async () => {
    const h = host()
    const b = h.brief()
    const before = await h.call('one', 'add_track', { label: 'before' })
    expect(before.isError).toBeFalsy()
    expect(h.lastOp().actor).toEqual({ kind: 'Agent', client: 'client-one' })
    expect(h.lastOp().actor).not.toHaveProperty('session_id')

    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id, lock: false }))
    await h.call('one', 'add_track', { label: 'inside' })
    expect(h.lastOp().actor).toEqual({ kind: 'Agent', client: 'client-one', session_id: began.id })

    // Another connection's commit is not the session's.
    await h.call('two', 'add_track', { label: 'other' })
    expect(h.lastOp().actor).toEqual({ kind: 'Agent', client: 'client-two' })

    // The user's own edit stays the user's.
    h.actor.dispatch('add_track', { label: 'mine' })
    expect(h.lastOp().actor).toEqual({ kind: 'User' })

    await h.call('one', 'end_agent_session')
    await h.call('one', 'add_track', { label: 'after' })
    expect(h.lastOp().actor).not.toHaveProperty('session_id')
  })

  it('a restore the session records carries it too', async () => {
    const h = host()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Work' }))
    await h.call('one', 'add_track', { label: 'inside' })
    const out = await h.call('one', 'restore_checkpoint', { checkpoint_id: began.checkpoint_id })
    expect(out.isError).toBeFalsy()
    expect(h.lastOp().actor).toEqual({ kind: 'Agent', client: 'client-one', session_id: began.id })
  })
})
