// apps/desktop/src/main/state/reviewSessions.test.ts
// Per-session attribution beside `agentTouched` (ADR 0166 § Attribution) and
// what a set of work sessions did since the Review baseline
// (`History.sessionReview`, served as a brief's changes).
import { describe, it, expect } from 'vitest'
import { createActor, type ActorHandle } from './actor'
import type { Actor } from './history'
import { seededGen } from './ids'
import { blankProject, type Uuid } from './model'
import { root } from './__tests__/fixtures/project'
import { entityKey } from './reviewEntities'
import type { EntityKey } from '../../shared/review'

const S = 1_000_000
const IN = (session: string): Actor => ({ kind: 'Agent', client: 'claude', session_id: session })
const OUTSIDE: Actor = { kind: 'Agent', client: 'claude' }

function setup() {
  const gen = seededGen()
  const a = createActor({ initial: blankProject(gen, 'review-sessions'), idGen: gen, clock: () => '<TS>' })
  const [tA, tB] = root(a.snapshot()).tracks.map((t) => t.id)
  return { a, tA: tA!, tB: tB! }
}
function ok(r: ReturnType<ActorHandle['dispatch']>): unknown { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value }
const color = (a: ActorHandle, track: Uuid, s: number, e: number, by?: Actor) =>
  ok(a.dispatch('add_layer', { track, kind: 'color', t_start_us: s, t_end_us: e }, by)) as Uuid
const label = (a: ActorHandle, layer: Uuid, text: string, by?: Actor) => ok(a.dispatch('update_layer', { layer, patch: { label: text } }, by))
const L = (id: Uuid): EntityKey => entityKey('Layer', id)
const lastOp = (a: ActorHandle) => { const v = a.historyView(50); return v.ops[v.ops.length - 1]!.op_id }

describe('per-session attribution', () => {
  it('lists the changes a session touched, each with every attribution of its entity', () => {
    const { a, tA, tB } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const y = color(a, tB, 0, S, IN('s2'))
    const r = a.reviewSessions(new Set(['s1']))
    expect(r.has_baseline).toBe(true)
    expect(r.changes.map((c) => c.change.id)).toEqual([L(x)])
    expect(r.changes[0]!.touched_by).toEqual(['s1'])
    expect(a.reviewSessions(new Set(['s2'])).changes.map((c) => c.change.id)).toEqual([L(y)])
  })

  it('an entity another session or a session-less agent commit also touched names them', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'theirs', IN('s2'))
    label(a, x, 'outside', OUTSIDE)
    const [only] = a.reviewSessions(new Set(['s1'])).changes
    expect(only!.change.id).toBe(L(x))
    expect(new Set(only!.touched_by)).toEqual(new Set(['s1', 's2', null]))
  })

  it('a user edit attributes nothing, and an entity only the user touched is not a session’s', () => {
    const { a, tA, tB } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'mine')
    color(a, tB, 0, S)
    const r = a.reviewSessions(new Set(['s1']))
    expect(r.changes.map((c) => c.change.id)).toEqual([L(x)])
    expect(r.changes[0]!.touched_by).toEqual(['s1'])
  })

  it('a new session on an already listed entity moves the baseline revision', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const before = a.reviewRevision()
    label(a, x, 'again', IN('s1'))
    expect(a.reviewRevision()).toBe(before)
    label(a, x, 'other', IN('s2'))
    expect(a.reviewRevision()).toBeGreaterThan(before)
  })

  it('lists each of the sessions’ entries with what it alone did', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const add = lastOp(a)
    label(a, x, 'other', IN('s2'))
    label(a, x, 'named', IN('s1'))
    const rename = lastOp(a)
    const r = a.reviewSessions(new Set(['s1']))
    expect(r.entries_complete).toBe(true)
    expect(r.entries.map((e) => e.op_id)).toEqual([add, rename])
    expect(r.entries[0]).toMatchObject({ session_id: 's1', reverted: false, changes: [{ id: L(x), class: 'added' }] })
    expect(r.entries[1]).toMatchObject({ changes: [{ id: L(x), class: 'modified' }] })
  })

  it('an undone entry reads as reverted; one dropped by a later commit leaves the entries incomplete', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'named', IN('s1'))
    ok(a.dispatch('undo', {}))
    expect(a.reviewSessions(new Set(['s1'])).entries[1]).toMatchObject({ reverted: true })
    label(a, x, 'mine')
    const r = a.reviewSessions(new Set(['s1']))
    expect(r.entries).toHaveLength(1)
    expect(r.entries_complete).toBe(false)
  })

  it('approve clears the attribution: nothing is listed until the session commits again', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    a.approveReviewAll()
    expect(a.reviewSessions(new Set(['s1']))).toMatchObject({ has_baseline: true, changes: [], entries: [] })
    label(a, x, 'later', IN('s2'))
    const [c] = a.reviewSessions(new Set(['s2'])).changes
    expect(c!.touched_by).toEqual(['s2'])
    expect(a.reviewSessions(new Set(['s1'])).changes).toEqual([])
  })

  it('a re-pin with nothing unreviewed clears it too', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'mine')
    ok(a.dispatch('undo', {})); ok(a.dispatch('undo', {})) // back to the baseline: nothing unreviewed
    expect(a.pinReviewBaseline()).toBe(true)
    expect(a.reviewSessions(new Set(['s1']))).toMatchObject({ changes: [], entries: [], entries_complete: true })
  })

  it('no baseline: nothing to list', () => {
    const { a } = setup()
    expect(a.reviewSessions(new Set(['s1']))).toEqual({ has_baseline: false, changes: [], entries: [], entries_complete: true })
  })
})

describe('changed after the sessions last touched it', () => {
  it('an edit after the session’s last touch of that entity reads as changed after, by entity', () => {
    const { a, tA, tB } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'mine') // the user, between the session's two entries
    const y = color(a, tB, 0, S, IN('s1'))
    const byId = new Map(a.reviewSessions(new Set(['s1'])).changes.map((c) => [c.change.id, c.changed_after]))
    expect(byId.get(L(x))).toBe(true)
    expect(byId.get(L(y))).toBe(false)
  })

  it('an edit the session itself made last is not', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'mine')
    label(a, x, 'theirs again', IN('s1'))
    expect(a.reviewSessions(new Set(['s1'])).changes[0]).toMatchObject({ changed_after: false })
  })

  it('measures from the latest entry still applied: an undone one is not the session’s last word', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'named', IN('s1'))
    ok(a.dispatch('undo', {}))
    expect(a.reviewSessions(new Set(['s1'])).changes[0]).toMatchObject({ change: { id: L(x) }, changed_after: false })
  })

  it('a reverting session’s later edit counts as the work’s own, another session’s does not', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'named', IN('s1'))
    label(a, x, 'put back', IN('r1'))
    expect(a.reviewSessions(new Set(['s1']), new Set(['r1'])).changes[0]).toMatchObject({ changed_after: false })
    expect(a.reviewSessions(new Set(['s1'])).changes[0]).toMatchObject({ changed_after: true })
  })
})

describe('session review reuse', () => {
  it('answers the same review while nothing moved, and a fresh one after a commit or an undo', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const first = a.reviewSessions(new Set(['s1']))
    expect(a.reviewSessions(new Set(['s1']))).toBe(first)
    expect(a.reviewSessions(new Set(['s2']))).not.toBe(first)
    label(a, x, 'mine')
    const second = a.reviewSessions(new Set(['s1']))
    expect(second).not.toBe(first)
    expect(second.changes[0]).toMatchObject({ changed_after: true })
    ok(a.dispatch('undo', {}))
    expect(a.reviewSessions(new Set(['s1'])).changes[0]).toMatchObject({ changed_after: false })
  })

  it('an entry’s reverted mark follows the cursor', () => {
    const { a, tA } = setup()
    color(a, tA, 0, S, IN('s1'))
    expect(a.reviewSessions(new Set(['s1'])).entries[0]).toMatchObject({ reverted: false })
    ok(a.dispatch('undo', {}))
    expect(a.reviewSessions(new Set(['s1'])).entries[0]).toMatchObject({ reverted: true })
    ok(a.dispatch('redo', {}))
    expect(a.reviewSessions(new Set(['s1'])).entries[0]).toMatchObject({ reverted: false })
  })
})

describe('changed before the sessions first touched it', () => {
  it('an edit between the baseline and the session’s first touch reads as changed before, by entity', () => {
    const { a, tA, tB } = setup()
    const x = color(a, tA, 0, S, IN('s0')) // pins the baseline; another session's
    const y = color(a, tB, 0, S, IN('s0'))
    a.approveReviewAll()
    label(a, x, 'the user’s')
    label(a, x, 'mine', IN('s1'))
    label(a, y, 'mine', IN('s1'))
    const byId = new Map(a.reviewSessions(new Set(['s1'])).changes.map((c) => [c.change.id, c.changed_before]))
    expect(byId.get(L(x))).toBe(true)
    expect(byId.get(L(y))).toBe(false)
  })

  it('measures from the earliest entry still applied, a reverting session’s included', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s0'))
    a.approveReviewAll()
    label(a, x, 'first', IN('s1'))
    ok(a.dispatch('undo', {}))
    label(a, x, 'the user’s')
    label(a, x, 'second', IN('s1'))
    // The undone entry found the baseline; the applied one found the user's edit.
    expect(a.reviewSessions(new Set(['s1'])).changes[0]).toMatchObject({ changed_before: true })
  })

  it('an entity the work added was not there before: not changed before', () => {
    const { a, tA } = setup()
    color(a, tA, 0, S, IN('s1'))
    expect(a.reviewSessions(new Set(['s1'])).changes[0]).toMatchObject({ changed_before: false })
  })
})

