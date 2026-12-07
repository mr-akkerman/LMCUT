// apps/desktop/src/main/state/briefRevert.test.ts
// Reverting the latest brief through history (ADR 0166 § Three ways, path 2):
// the restore point, every refusal, and the restore as one undo step whose
// lineage reads the brief's ops as reverted.
import { describe, it, expect } from 'vitest'
import { createActor, type ActorHandle } from './actor'
import type { Actor } from './history'
import { seededGen } from './ids'
import { blankProject, type Project, type Uuid } from './model'
import { root } from './__tests__/fixtures/project'
import { HISTORY_SUMMARY } from './history-labels'

const S = 1_000_000
const IN = (session: string): Actor => ({ kind: 'Agent', client: 'claude', session_id: session })
const OUTSIDE: Actor = { kind: 'Agent', client: 'claude' }
const BRIEF = new Set(['s1'])

function setup() {
  const gen = seededGen()
  const a = createActor({ initial: blankProject(gen, 'brief-revert'), idGen: gen, clock: () => '<TS>' })
  const [tA, tB] = root(a.snapshot()).tracks.map((t) => t.id)
  return { a, tA: tA!, tB: tB! }
}
function ok(r: ReturnType<ActorHandle['dispatch']>): unknown { if (!r.ok) throw new Error(JSON.stringify(r.error)); return r.value }
const color = (a: ActorHandle, track: Uuid, s: number, e: number, by?: Actor) =>
  ok(a.dispatch('add_layer', { track, kind: 'color', t_start_us: s, t_end_us: e }, by)) as Uuid
const label = (a: ActorHandle, layer: Uuid, text: string, by?: Actor) => ok(a.dispatch('update_layer', { layer, patch: { label: text } }, by))
const lastOp = (a: ActorHandle) => { const v = a.historyView(500); return v.ops[v.ops.length - 1]!.op_id }
const layerIds = (p: Project) => root(p).tracks.flatMap((t) => t.layers.map((l) => l.id))

describe('reverting the latest brief through history', () => {
  it('restores the entry before the brief’s first one as one undo step, listing the user’s entries it discards', () => {
    const { a, tA, tB } = setup()
    const before = color(a, tA, 0, S) // the user's, before any agent work
    const x = color(a, tA, 2 * S, 3 * S, IN('s1'))
    const add = lastOp(a)
    label(a, x, 'named', IN('s1'))
    const rename = lastOp(a)
    const u = color(a, tB, 0, S) // the user's, after the brief
    const mine = lastOp(a)

    const check = a.briefRevertCheck(BRIEF)
    expect(check.ok).toBe(true)
    expect(check.discarded.map((e) => e.op_id)).toEqual([mine])
    expect(check.discarded[0]!.actor).toEqual({ kind: 'User' })

    const len = a.historyStatus().len
    expect(a.revertBrief(BRIEF)).toEqual(check)
    expect(a.historyStatus()).toMatchObject({ len: len + 1, can_redo: false })
    const row = a.historyView(500).ops.at(-1)!
    expect(row).toMatchObject({ label_key: HISTORY_SUMMARY.reviewRevertBrief.key, actor: { kind: 'User' } })
    expect(layerIds(a.snapshot())).toEqual([before])
    // The restore carries the restore point's lineage: the brief's ops, and
    // the user's discarded one, read as reverted.
    expect(a.historyEffects([add, rename, mine])).toEqual(['reverted', 'reverted', 'reverted'])
    expect(a.reviewSessions(BRIEF).entries.map((e) => e.reverted)).toEqual([true, true])
    expect(a.reviewState().unreviewed).toEqual([])

    // One undo brings all of it back.
    ok(a.dispatch('undo', {}))
    expect(new Set(layerIds(a.snapshot()))).toEqual(new Set([before, x, u]))
    expect(a.historyEffects([add, rename, mine])).toEqual(['applied', 'applied', 'applied'])
  })

  it('records nothing and burns no id when refused', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    color(a, tB, 0, S, IN('s2'))
    const status = a.historyStatus()
    expect(a.revertBrief(BRIEF)).toMatchObject({ ok: false, reason: 'BriefNotLatest' })
    expect(a.historyStatus()).toEqual(status)
  })

  it('is refused when another session committed after the brief (BriefNotLatest), and allowed for that later brief', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    const u = color(a, tA, 2 * S, 3 * S)
    const mine = lastOp(a)
    color(a, tB, 0, S, IN('s2'))
    label(a, u, 'mine')
    const check = a.briefRevertCheck(BRIEF)
    expect(check).toMatchObject({ ok: false, reason: 'BriefNotLatest' })
    expect(check.discarded.map((e) => e.op_id)).toEqual([mine, lastOp(a)])
    expect(a.briefRevertCheck(new Set(['s2']))).toMatchObject({ ok: true })
  })

  it('is refused when a session-less agent commit came after the brief (BriefNotLatest)', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    color(a, tB, 0, S, OUTSIDE)
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefNotLatest' })
  })

  it('counts every session serving the brief as its own', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    color(a, tB, 0, S, IN('s1b'))
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefNotLatest' })
    expect(a.briefRevertCheck(new Set(['s1', 's1b']))).toMatchObject({ ok: true })
  })

  it('is refused with a redo tail, and once the brief’s work is undone (HistoryNotAtTip)', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    label(a, x, 'named', IN('s1'))
    ok(a.dispatch('undo', {}))
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'HistoryNotAtTip' })
    ok(a.dispatch('undo', {}))
    color(a, tA, 2 * S, 3 * S) // drops the brief's undone entries
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'HistoryNotAtTip' })
  })

  it('is refused once it has reverted: the cursor is past nothing of the brief’s', () => {
    const { a, tA } = setup()
    color(a, tA, 0, S, IN('s1'))
    expect(a.revertBrief(BRIEF).ok).toBe(true)
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'HistoryNotAtTip' })
  })

  it('passes over the brief’s entries a later commit dropped, restoring before the first still applied', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S, IN('s1'))
    ok(a.dispatch('undo', {}))
    const u = color(a, tB, 0, S) // drops the brief's first entry
    color(a, tA, 2 * S, 3 * S, IN('s1'))
    const check = a.briefRevertCheck(BRIEF)
    expect(check).toEqual({ ok: true, discarded: [] })
    expect(a.revertBrief(BRIEF).ok).toBe(true)
    expect(layerIds(a.snapshot())).toEqual([u])
  })

  it('is refused when the brief’s work was approved (BriefBeforeBaseline)', () => {
    const { a, tA } = setup()
    color(a, tA, 0, S, IN('s1'))
    a.approveReviewAll()
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefBeforeBaseline' })
    // A brief with no entry at all, and a project with no baseline, alike.
    expect(a.briefRevertCheck(new Set(['nobody']))).toMatchObject({ ok: false, reason: 'BriefBeforeBaseline' })
    expect(setup().a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefBeforeBaseline' })
  })

  it('is refused when the restore point precedes the approved state (BriefBeforeBaseline)', () => {
    const { a, tA, tB } = setup()
    color(a, tA, 0, S)
    color(a, tB, 0, S, IN('s0'))
    a.approveReviewAll() // the baseline is the state after both
    ok(a.dispatch('undo', {})); ok(a.dispatch('undo', {})) // the user steps back past it
    color(a, tA, 2 * S, 3 * S, IN('s1'))
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefBeforeBaseline' })
  })

  it('is refused when the brief’s first entry still applied has left the stack (BriefHistoryGone)', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const cap = a.historyCapacity()
    for (let i = 0; i < cap; i++) label(a, x, `take ${i}`, IN('s1'))
    expect(a.historyView(cap).evicted).toBeGreaterThan(0)
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefHistoryGone' })
  })

  it('is refused when its first entry is the oldest one left, with no predecessor (BriefHistoryGone)', () => {
    const { a, tA } = setup()
    const x = color(a, tA, 0, S, IN('s1'))
    const first = lastOp(a)
    const cap = a.historyCapacity()
    for (let i = 0; i < cap - 1; i++) label(a, x, `take ${i}`, IN('s1')) // evicts the Initial entry alone
    expect(a.historyView(cap).ops[0]!.op_id).toBe(first)
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'BriefHistoryGone' })
  })

  it('is refused under the history lock, even for a holder its own reverts are open to (HistoryLocked)', () => {
    const { a, tA } = setup()
    color(a, tA, 0, S, IN('s1'))
    a.lockHistory('agent at work', () => true)
    const status = a.historyStatus()
    expect(a.briefRevertCheck(BRIEF)).toMatchObject({ ok: false, reason: 'HistoryLocked' })
    expect(a.revertBrief(BRIEF)).toMatchObject({ ok: false, reason: 'HistoryLocked' })
    expect(a.historyStatus()).toEqual(status)
    a.unlockHistory()
    expect(a.revertBrief(BRIEF).ok).toBe(true)
  })
})
