// A brief written as the user's answer to an agent question (ADR 0165 §
// Links between entities): `reply_to` names a tack of the current opening,
// and every read of that tack lists the briefs answering it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentActivityService } from '../agent/activity'
import { createActor } from '../state/actor'
import { blankProject, rootComposition } from '../state/model'
import { seededGen } from '../state/ids'
import { AGENT_ACTIVITY_EVENT, type AgentActivityUpdate } from '../../shared/agent-activity'
import type { BriefRefusal } from '../../shared/brief'
import { BriefOperations } from './operations'
import { BriefStore } from './store'
import { runBriefIpc } from './ipc'
import { briefId } from './__tests__/fixtures'

const UNKNOWN_TACK = '00000000-0000-4000-8000-00000000dead'
const stops: Array<() => void> = []
afterEach(() => { stops.splice(0).forEach(stop => stop()) })

/** The host's wiring in small: the tack store reads the briefs, and every
 *  brief write tells it to read them again. */
function setup() {
  const ids = seededGen()
  const p = blankProject(ids, 'answers')
  const actor = createActor({ initial: p, idGen: ids, clock: () => '<TS>' })
  const send = vi.fn()
  let briefs: BriefStore | null = null
  const service = new AgentActivityService(actor, send, undefined, undefined, () => briefs?.list() ?? [])
  service.start()
  stops.push(() => service.stop())
  briefs = new BriefStore({ changed: () => service.tacks.refreshAnswers() })
  let n = 0
  const operations = new BriefOperations({ store: briefs, followOf: () => null, newId: () => briefId(++n), liveTack: id => service.tacks.has(id) })
  const root = rootComposition(p).id
  const question = async (label = 'Keep the long pause?') => {
    const [id] = await service.run('one', 'client-one', 'create_tacks', {}, false, () =>
      service.tacks.create([{ label, body: '', kind: 'question', t_us: 1_000_000, end_t_us: 2_000_000, composition_id: null }]))
    return id!
  }
  const answer = (tackId: string, text = 'Keep it') =>
    operations.create({ text, place: { kind: 'range', composition_id: root, t_us: 1_000_000, end_t_us: 2_000_000 }, reply_to: tackId })
  const view = (id: string) => service.tacks.views().find(t => t.id === id)!
  const updates = () => send.mock.calls.filter(([e]) => e === AGENT_ACTIVITY_EVENT).map(([, u]) => u as AgentActivityUpdate)
  return { service, briefs, operations, root, question, answer, view, updates, project: () => actor.snapshot() }
}
const flush = () => new Promise<void>(r => queueMicrotask(r))

describe('a brief that answers a tack', () => {
  it('names the tack, and the tack lists its answers oldest first', async () => {
    const s = setup()
    const tack = await s.question()
    const other = await s.question('Which take?')
    expect(s.view(tack).answered_by).toEqual([])
    const first = s.answer(tack)
    const second = s.answer(tack, 'Actually cut it')
    expect(first.reply_to).toBe(tack)
    expect(s.view(tack).answered_by).toEqual([first.id, second.id])
    expect(s.view(other).answered_by).toEqual([])
  })

  it('leaves the tack as it was: answering is not resolving', async () => {
    const s = setup()
    const tack = await s.question()
    const before = s.view(tack)
    s.answer(tack)
    const { answered_by: _a, ...after } = s.view(tack)
    const { answered_by: _b, ...was } = before
    expect(after).toEqual(was)
    expect(after.status).toBe('open')
  })

  it('drops a deleted answer from the tack, and keeps a brief whose tack went away', async () => {
    const s = setup()
    const tack = await s.question()
    const first = s.answer(tack)
    const second = s.answer(tack)
    s.operations.delete(first.id)
    expect(s.view(tack).answered_by).toEqual([second.id])
    s.service.tacks.delete({ tack_ids: [tack] })
    expect(s.briefs.get(second.id)).toMatchObject({ reply_to: tack })
  })

  it('publishes the answered tack in the next activity delta', async () => {
    const s = setup()
    const tack = await s.question()
    await flush()
    const seen = s.updates().length
    const brief = s.answer(tack)
    await flush()
    const delta = s.updates().slice(seen)
    expect(delta.flatMap(u => u.tacks)).toEqual([expect.objectContaining({ id: tack, answered_by: [brief.id] })])
  })

  it('is refused for a tack that is not in this opening, and nothing is written', async () => {
    const s = setup()
    expect(() => s.answer(UNKNOWN_TACK)).toThrow(/reply_to/)
    const tack = await s.question()
    s.service.tacks.delete({ tack_ids: [tack] })
    expect(() => s.answer(tack)).toThrow(/reply_to/)
    expect(s.briefs.list()).toEqual([])
  })

  it('is refused when nothing can say which tacks are live', () => {
    const store = new BriefStore({ changed: vi.fn() })
    const operations = new BriefOperations({ store, followOf: () => null })
    expect(() => operations.create({ text: 'x', place: { kind: 'frame', composition_id: briefId(9), t_us: 0 }, reply_to: UNKNOWN_TACK }))
      .toThrow(/reply_to/)
    expect(store.list()).toEqual([])
  })

  it('crosses the renderer channel: an answer is written, an unknown tack refused as TackNotFound', async () => {
    const s = setup()
    const tack = await s.question()
    const call = (args: Record<string, unknown>) => runBriefIpc({ store: s.briefs, operations: s.operations, project: s.project }, 'brief_create', args)
    const place = { kind: 'frame', composition_id: s.root, t_us: 1_000_000 }
    expect(call({ text: 'Keep it', place, reply_to: tack })).toMatchObject({ reply_to: tack, status: 'open' })
    let refusal: BriefRefusal | null = null
    try { call({ text: 'Keep it', place, reply_to: UNKNOWN_TACK }) } catch (e) { refusal = JSON.parse((e as Error).message) as BriefRefusal }
    expect(refusal?.error).toBe('TackNotFound')
    expect(s.briefs.list()).toHaveLength(1)
  })

  it('refuses an answer to a question removed since it was shown as TackNotFound, not as a malformed brief', async () => {
    const s = setup()
    const tack = await s.question()
    s.service.tacks.delete({ tack_ids: [tack] })
    const call = (args: Record<string, unknown>) => runBriefIpc({ store: s.briefs, operations: s.operations, project: s.project }, 'brief_create', args)
    let refusal: BriefRefusal | null = null
    try { call({ text: 'Keep it', place: { kind: 'frame', composition_id: s.root, t_us: 1_000_000 }, reply_to: tack }) } catch (e) { refusal = JSON.parse((e as Error).message) as BriefRefusal }
    expect(refusal).toMatchObject({ error: 'TackNotFound', message: expect.stringContaining(tack) })
    expect(s.briefs.list()).toEqual([])
  })
})
