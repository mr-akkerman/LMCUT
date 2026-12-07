// apps/desktop/src/main/mcp/server.briefAnswer.test.ts
// Which brief a work session may answer and repeat-begin (ADR 0166), and the
// shape `update_brief` refuses before any brief is looked up: a session
// serving another brief is refused, one serving none signs no session, an
// answer that changes nothing writes nothing, and a repeat begin of the brief
// the session already serves holds even once the brief is closed or deleted.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from './server'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { root } from '../state/__tests__/fixtures/project'
import { mcpDef } from '../state/mcp-commands'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { briefId } from '../briefs/__tests__/fixtures'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MISSING = '00000000-0000-4000-8000-00000000beef'

type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, unknown> }

function host() {
  const ids = seededGen()
  const actor = createActor({ initial: blankProject(ids, 'brief-answer'), idGen: ids, clock: () => '<TS>' })
  const agent = new AgentActivityService(actor, vi.fn())
  agent.start()
  const changed = vi.fn()
  const store = new BriefStore({ changed })
  let n = 0, tick = 0
  const operations = new BriefOperations({ store, followOf: (place) => followOf(actor.snapshot(), place), newId: () => briefId(++n), now: () => `2026-01-01T00:00:0${tick++}.000Z` })
  const ts = {
    actor, agent, briefs: { store, operations },
    mcpCall: (name: string, argsJson: string, client?: string) => actor.mcpCall(name, argsJson, client),
    hybridDeps: { actor, compute: {}, enqueueDerivatives: vi.fn(), enqueueWorkspaceCopy: vi.fn(), workspaceDir: () => null, readFile: () => '', snapshotComposition: () => root(actor.snapshot()) },
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const call = (connection: string, name: string, args: Record<string, unknown> = {}) =>
    agent.run(connection, `client-${connection}`, name, args, false, () => handleCallTool(backend, () => ts, name, args, undefined, undefined, undefined, `client-${connection}`)) as Promise<Res>
  const brief = (text = 'Tighten this') => operations.create({ text, place: { kind: 'frame', composition_id: actor.snapshot().root_id, t_us: 0 } })
  return { agent, store, operations, call, brief, changed }
}

const data = (r: Res) => r.structuredContent as Record<string, unknown>
const json = (r: Res) => JSON.parse(r.content[0]!.text)

describe('update_brief and the session the caller holds', () => {
  it('refuses a caller whose session serves another brief, writing nothing', async () => {
    const h = host()
    const served = h.brief('Served'), other = h.brief('Other')
    await h.call('one', 'begin_agent_session', { reason: 'Served work', brief: served.id })
    const out = await h.call('one', 'update_brief', { brief_id: other.id, revision: 0, status: 'taken', reply: 'On it' })
    expect(out.isError).toBe(true)
    expect(data(out)).toMatchObject({ code: 'invalid_request', error: 'AgentSessionBriefMismatch' })
    expect(h.store.get(other.id)).toMatchObject({ status: 'open', reply: null })
  })

  it('signs no session for a caller whose session serves no brief, and still writes the answer', async () => {
    const h = host()
    const b = h.brief()
    await h.call('one', 'begin_agent_session', { reason: 'Plain work' })
    const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status: 'taken', reply: 'Looking at it' })
    expect(out.isError).toBeFalsy()
    expect(json(out).reply.by).toEqual({ session_id: null, connection_id: 'one', client: 'client-one' })
    expect(h.store.get(b.id)).toMatchObject({ status: 'taken', reply: { by: { session_id: null } } })
  })
})

describe('update_brief refuses a malformed call before looking up the brief', () => {
  it('neither status nor reply, an over-long reply and an unknown key are InvalidArgument even for an unknown brief', async () => {
    const h = host()
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ brief_id: MISSING, revision: 0 }, 'status'],
      [{ brief_id: MISSING, revision: 0, reply: 'x'.repeat(4001) }, 'reply'],
      [{ brief_id: MISSING, revision: 0, status: 'done', text: 'Rewrite the brief' }, 'text'],
    ]
    for (const [args, named] of cases) {
      const out = await h.call('one', 'update_brief', args)
      expect(data(out), named).toMatchObject({ code: 'invalid_params', error: 'InvalidArgument' })
      expect(String(data(out).message), named).toContain(named)
    }
  })

  it('names the unknown key, and the brief stays as it was', async () => {
    const h = host()
    const b = h.brief()
    const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status: 'taken', text: 'Agent text' })
    expect(data(out)).toMatchObject({ code: 'invalid_params', error: 'InvalidArgument' })
    expect(String(data(out).message)).toMatch(/unknown key 'text'/)
    expect(h.store.get(b.id)).toMatchObject({ text: 'Tighten this', status: 'open' })
  })

  it('advertises only the statuses the agent may set, and a 4000-character reply', () => {
    const props = (mcpDef('update_brief').inputSchema as { properties: Record<string, { enum?: string[]; maxLength?: number }> }).properties
    expect(props.status!.enum).toEqual(['taken', 'done'])
    expect(props.reply!.maxLength).toBe(4000)
  })
})

describe('an answer that changes nothing writes nothing', () => {
  it('the same status with no reply, or the same reply from the same signer, returns the brief unwritten', async () => {
    const h = host()
    const b = h.brief()
    const first = json(await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status: 'taken', reply: 'On it' }))
    h.changed.mockClear()
    const stored = h.store.get(b.id)
    for (const args of [{ status: 'taken' }, { reply: 'On it' }, { status: 'taken', reply: 'On it' }]) {
      const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, ...args })
      expect(out.isError, JSON.stringify(args)).toBeFalsy()
      expect(json(out), JSON.stringify(args)).toEqual(first)
    }
    expect(h.store.get(b.id)).toBe(stored)
    expect(h.changed).not.toHaveBeenCalled()
  })

  it('an open brief left open by an agent that sends only status open is not written', async () => {
    const h = host()
    const b = h.brief()
    const out = await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, status: 'open' })
    expect(out.isError).toBeFalsy()
    expect(h.store.get(b.id)).toBe(b)
    expect(h.changed).toHaveBeenCalledTimes(1) // the create only
  })

  it('the same text from another connection is a new signature, and is written', async () => {
    const h = host()
    const b = h.brief()
    await h.call('one', 'update_brief', { brief_id: b.id, revision: 0, reply: 'Same words' })
    const out = json(await h.call('two', 'update_brief', { brief_id: b.id, revision: 0, reply: 'Same words' }))
    expect(out.reply.by.connection_id).toBe('two')
  })
})

describe('a repeat begin_agent_session of the brief the session already serves', () => {
  it('returns the session after the user closed the brief', async () => {
    const h = host()
    const b = h.brief()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id }))
    h.operations.setStatus(b.id, 'closed')
    const again = await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id })
    expect(again.isError).toBeFalsy()
    expect(json(again).id).toBe(began.id)
  })

  it('returns the session after the user deleted the brief', async () => {
    const h = host()
    const b = h.brief()
    const began = json(await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id }))
    h.operations.delete(b.id)
    const again = await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id })
    expect(again.isError).toBeFalsy()
    expect(json(again).id).toBe(began.id)
  })

  it('another connection naming that closed brief is still refused', async () => {
    const h = host()
    const b = h.brief()
    await h.call('one', 'begin_agent_session', { reason: 'Brief work', brief: b.id })
    h.operations.setStatus(b.id, 'closed')
    const out = await h.call('two', 'begin_agent_session', { reason: 'Brief work', brief: b.id, force: true })
    expect(data(out)).toMatchObject({ error: 'BriefClosed' })
  })
})
