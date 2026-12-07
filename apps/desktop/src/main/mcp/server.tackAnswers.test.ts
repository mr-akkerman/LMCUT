// The briefs answering a tack, as the agent reads the tack (ADR 0165 § Links
// between entities): `answered_by` on project://tacks and read_project's
// tacks view, and `reply_to` on the brief.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool, handleReadResource } from './server'
import { AgentActivityService } from '../agent/activity'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject } from '../state/model'
import { briefId } from '../briefs/__tests__/fixtures'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')

function host() {
  const ids = seededGen()
  const p = blankProject(ids, 'answers')
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  let store: BriefStore | null = null
  const agent = new AgentActivityService(actor, vi.fn(), undefined, undefined, () => store?.list() ?? [])
  agent.start()
  store = new BriefStore({ changed: () => agent.tacks.refreshAnswers() })
  let n = 0
  const operations = new BriefOperations({ store, followOf: () => null, newId: () => briefId(++n), liveTack: id => agent.tacks.has(id) })
  const ts = {
    actor, agent, briefs: { store, operations },
    mcpCall: (name: string, argsJson: string) => actor.mcpCall(name, argsJson),
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const call = (name: string, args: Record<string, unknown> = {}) =>
    agent.run('one', 'client-one', name, args, false, () => handleCallTool(backend, () => ts, name, args)) as Promise<{ isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, any> }>
  const read = async (uri: string) => JSON.parse(((await handleReadResource(backend, () => ts, uri)) as any).contents[0].text)
  return { agent, store, operations, call, read, rootId: p.root_id }
}

describe('a tack read lists the briefs answering it', () => {
  it('as answered_by, oldest first, on the resource and the read_project view alike', async () => {
    const h = host()
    const created = await h.call('create_tacks', { tacks: [{ label: 'Keep the pause?', kind: 'question', t_us: 0 }, { label: 'Other', t_us: 0 }] })
    expect(created.isError).toBeFalsy()
    const [asked, other] = (created.structuredContent!.tacks as Array<{ tack_id: string; answered_by: string[] }>)
    expect(asked!.answered_by).toEqual([])
    const place = { kind: 'frame' as const, composition_id: h.rootId, t_us: 0 }
    const first = h.operations.create({ text: 'Keep it', place, reply_to: asked!.tack_id })
    const second = h.operations.create({ text: 'Shorter, though', place, reply_to: asked!.tack_id })
    const tacks = await h.read('project://tacks')
    expect(tacks.map((t: { tack_id: string; answered_by: string[] }) => [t.tack_id, t.answered_by]))
      .toEqual([[asked!.tack_id, [first.id, second.id]], [other!.tack_id, []]])
    expect(tacks[0].status).toBe('open')
    const viaTool = JSON.parse((await h.call('read_project', { view: 'tacks' })).content[0]!.text)
    expect(viaTool).toEqual(tacks)
  })
})
