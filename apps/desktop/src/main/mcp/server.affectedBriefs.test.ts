// A committing call reports the user's briefs whose place it moved, lost or
// carried elsewhere, as `affected_briefs` (ADR 0165 § Place): before and
// after, for every client and in or out of a work session.
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { handleCallTool } from './server'
import { AgentActivityService } from '../agent/activity'
import { BriefStore } from '../briefs/store'
import { BriefOperations } from '../briefs/operations'
import { followOf } from '../briefs/resolve'
import { createActor } from '../state/actor'
import { seededGen } from '../state/ids'
import { blankProject, rootComposition } from '../state/model'
import { applyAddLayer } from '../state/mutations/add'
import { mediaItemTemplate, videoClipParams } from '../state/mutations/media'
import { briefId } from '../briefs/__tests__/fixtures'

const RUST_CATALOG = readFileSync('fixtures/mcp/rust-catalog-snapshot.json', 'utf8')
const MEDIA = '00000000-0000-0000-0000-0000000000cc'
type Res = { isError?: boolean; content: Array<{ text: string }>; structuredContent?: Record<string, any> }

function host() {
  const ids = seededGen()
  const p = blankProject(ids, 'briefs')
  p.media_pool[MEDIA] = mediaItemTemplate(MEDIA, 'Video', 10_000_000)
  const track = rootComposition(p).tracks[0]!.id
  // The clip plays source 2 s..6 s at timeline 1 s..5 s.
  const clip = applyAddLayer(p, ids, track, videoClipParams(MEDIA, 2_000_000, 6_000_000), 1_000_000, 5_000_000)
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  const store = new BriefStore({ changed: () => {} })
  const agent = new AgentActivityService(actor, vi.fn(), undefined, undefined, () => store.list())
  agent.start()
  let n = 0
  const operations = new BriefOperations({ store, followOf: place => followOf(actor.snapshot(), place), newId: () => briefId(++n), liveTack: () => false })
  const ts = {
    actor, agent, briefs: { store, operations },
    mcpCall: (name: string, argsJson: string) => actor.mcpCall(name, argsJson),
    motifTool: () => [], handleInvoke: async () => null, start: () => {}, stop: () => {},
  } as any
  const backend = { mcpCallTool: async () => { throw new Error('rust must not be called') }, mcpReadResource: async () => { throw new Error('rust must not be read') }, mcpCatalog: async () => RUST_CATALOG } as any
  const call = (name: string, args: Record<string, unknown> = {}, connection = 'one') =>
    agent.run(connection, `client-${connection}`, name, args, false, () => handleCallTool(backend, () => ts, name, args)) as Promise<Res>
  return { operations, call, clip, track, rootId: p.root_id }
}

describe('affected_briefs on a committing call', () => {
  it('lists a followed brief a move shifted, with where it stands now and where it stood', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Tighten this', place: { kind: 'range', composition_id: h.rootId, t_us: 2_000_000, end_t_us: 3_000_000 } })
    const moved = await h.call('move_layers', { layer_ids: [h.clip], t_start_us: 2_000_000, track_id: h.track })
    expect(moved.isError).toBeFalsy()
    const expected = [{
      brief_id: brief.id, status: 'open', placed: true, composition_id: h.rootId, t_us: 3_000_000, t_end_us: 4_000_000,
      was: { placed: true, composition_id: h.rootId, t_us: 2_000_000, t_end_us: 3_000_000 },
    }]
    expect(moved.structuredContent!.affected_briefs).toEqual(expected)
    expect(JSON.parse(moved.content[0]!.text).affected_briefs).toEqual(expected)
  })

  it('a delete of the followed clip makes the brief lost', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Fix this clip', place: { kind: 'clip', composition_id: h.rootId, layer_id: h.clip } })
    const deleted = await h.call('delete_layers', { layer_ids: [h.clip] })
    expect(deleted.structuredContent!.affected_briefs).toEqual([{
      brief_id: brief.id, status: 'open', placed: false, composition_id: h.rootId, t_us: null, t_end_us: null,
      was: { placed: true, composition_id: h.rootId, t_us: 1_000_000, t_end_us: 5_000_000 },
    }])
  })

  it('an edit that leaves every brief where it was carries no field', async () => {
    const h = host()
    h.operations.create({ text: 'Tighten this', place: { kind: 'frame', composition_id: h.rootId, t_us: 2_000_000 } })
    const added = await h.call('add_track', { label: 'More' })
    expect(added.isError).toBeFalsy()
    expect(added.structuredContent).not.toHaveProperty('affected_briefs')
    expect(JSON.parse(added.content[0]!.text)).not.toHaveProperty('affected_briefs')
  })

  it('leaves closed briefs out', async () => {
    const h = host()
    const open = h.operations.create({ text: 'Still to do', place: { kind: 'frame', composition_id: h.rootId, t_us: 2_000_000 } })
    const closed = h.operations.create({ text: 'Never mind', place: { kind: 'frame', composition_id: h.rootId, t_us: 3_000_000 } })
    h.operations.setStatus(closed.id, 'closed')
    const moved = await h.call('move_layers', { layer_ids: [h.clip], t_start_us: 2_000_000, track_id: h.track })
    expect(moved.structuredContent!.affected_briefs.map((b: { brief_id: string }) => b.brief_id)).toEqual([open.id])
  })

  it('reports to any client, in or out of a work session', async () => {
    const h = host()
    const brief = h.operations.create({ text: 'Tighten this', place: { kind: 'frame', composition_id: h.rootId, t_us: 2_000_000 } })
    const outside = await h.call('move_layers', { layer_ids: [h.clip], t_start_us: 2_000_000, track_id: h.track }, 'two')
    expect(outside.structuredContent!.affected_briefs.map((b: { brief_id: string }) => b.brief_id)).toEqual([brief.id])
    expect((await h.call('begin_agent_session', { reason: 'Pauses' })).isError).toBeFalsy()
    const inside = await h.call('move_layers', { layer_ids: [h.clip], t_start_us: 1_000_000, track_id: h.track })
    expect(inside.structuredContent!.affected_briefs).toMatchObject([{ brief_id: brief.id, t_us: 2_000_000, was: { t_us: 3_000_000 } }])
  })
})
