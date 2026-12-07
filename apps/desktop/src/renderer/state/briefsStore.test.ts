// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), listeners: new Map<string, (e: { payload: unknown }) => void>() }))
vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/events', () => ({ listen: vi.fn(async (name: string, fn: (e: { payload: unknown }) => void) => { mocks.listeners.set(name, fn); return () => { mocks.listeners.delete(name) } }) }))
import { acquireBriefs, briefRefusal, createBrief, refreshBriefs, resetBriefsForTests, useBriefs } from './briefsStore'
import { useProjectStore } from './projectStore'
import { summaryFixture } from '../testing/summaryFixture'
import type { BriefView } from '../../shared/brief'

const flush = () => new Promise(r => setTimeout(r, 0))
const view = (text: string): BriefView => ({
  id: 'b', text, status: 'open', revision: 0, reply: null, reply_to: null, reverts: null, created_at: 'a', updated_at: 'a',
  place: { kind: 'frame', composition_id: 'c', t_us: 0, follow: null }, placed: true, composition_id: 'c', t_us: 0, end_t_us: null,
})
const lists = () => mocks.invoke.mock.calls.filter(([c]) => c === 'briefs_list').length

beforeEach(() => { resetBriefsForTests(); mocks.invoke.mockReset(); mocks.listeners.clear() })
afterEach(() => resetBriefsForTests())

describe('the briefs store', () => {
  it('reads on acquire, on the change event and on every project publication, and stops when released', async () => {
    mocks.invoke.mockResolvedValue([view('one')])
    const release = acquireBriefs()
    await flush()
    expect(useBriefs.getState()).toMatchObject({ loaded: true, briefs: [{ text: 'one' }] })
    mocks.listeners.get('briefs:changed')!({ payload: {} })
    useProjectStore.getState().apply(summaryFixture())
    await flush()
    expect(lists()).toBe(3)
    release()
    expect(useBriefs.getState()).toMatchObject({ loaded: false, briefs: [] })
    useProjectStore.getState().apply(summaryFixture())
    await flush()
    expect(lists()).toBe(3)
    expect(mocks.listeners.has('briefs:changed')).toBe(false)
  })

  it('never paints an older reply over a newer one', async () => {
    const answers: ((v: BriefView[]) => void)[] = []
    mocks.invoke.mockImplementation(() => new Promise(r => { answers.push(r) }))
    const release = acquireBriefs()
    void refreshBriefs()
    answers[1]!([view('newer')])
    await flush()
    answers[0]!([view('older')])
    await flush()
    expect(useBriefs.getState().briefs.map(b => b.text)).toEqual(['newer'])
    release()
  })

  it('reads again after a write, and reads a refusal back out of the IPC rejection', async () => {
    mocks.invoke.mockImplementation(async (channel: string) => (channel === 'brief_create' ? view('new') : [view('new')]))
    const release = acquireBriefs()
    await flush()
    const before = lists()
    await createBrief({ text: 'new', place: { kind: 'frame', composition_id: 'c', t_us: 0 } })
    expect(lists()).toBe(before + 1)
    const rejection = new Error(`Error invoking remote method 'backend:invoke': Error: {"error":"BriefChanged","message":"read it again"}`)
    expect(briefRefusal(rejection)).toEqual({ error: 'BriefChanged', message: 'read it again' })
    expect(briefRefusal(new Error('disk full'))).toBeNull()
    release()
  })
})

describe('the briefs store under a stream of edits', () => {
  it('paints each landed list while edits keep coming faster than a read', async () => {
    const answers: ((v: BriefView[]) => void)[] = []
    mocks.invoke.mockImplementation(() => new Promise(r => { answers.push(r) }))
    const release = acquireBriefs()
    useProjectStore.getState().apply(summaryFixture())
    useProjectStore.getState().apply(summaryFixture())
    // One read is out; the edits behind it ask for one more, not one each.
    expect(answers).toHaveLength(1)
    answers[0]!([view('first')])
    await flush()
    expect(useBriefs.getState().briefs.map(b => b.text)).toEqual(['first'])
    expect(answers).toHaveLength(2)
    useProjectStore.getState().apply(summaryFixture())
    answers[1]!([view('second')])
    await flush()
    expect(useBriefs.getState().briefs.map(b => b.text)).toEqual(['second'])
    release()
  })

  it('takes only a brief refusal for one', () => {
    expect(briefRefusal(new Error('{"error":"TrackNotFound","message":"x"}'))).toBeNull()
  })
})
