// The renderer's copy of the open project's briefs (ADR 0165), each with its
// place as main resolves it against the current project. Main owns them; this
// store only reads and forwards the user's writes.
//
// One owner: consumers `acquireBriefs()` (or `useBriefsConsumer()`); the first
// one subscribes to `briefs:changed` and to project publications and reads,
// the last one to leave unsubscribes. A place moves with project edits, which
// send no brief event, so every publication reads again. One read is out at a
// time: a trigger while it is out reads once more when it lands, so a stream
// of edits faster than a round trip still paints each landed list.
// `refreshBriefs` reads at once and drops a read still out. Release drops
// the read that is out.
import { useEffect } from 'react'
import { create } from 'zustand'
import { listen, type UnlistenFn } from '@/bridge/events'
import { BRIEFS_CHANGED_EVENT, briefCreate, briefDelete, briefEdit, briefSetStatus, briefsList } from '../ipc'
import { BRIEF_ERRORS, type BriefPlaceInput, type BriefRefusal, type BriefView } from '../../shared/brief'
import type { TackView } from '../../shared/agent-activity'
import { LatestRequestCoordinator } from './latestRequest'
import { useProjectStore } from './projectStore'

interface BriefsState {
  /** Creation order. Empty until the first read lands. */
  briefs: readonly BriefView[]
  /** Whether a read has landed since the store was acquired. */
  loaded: boolean
}

export const useBriefs = create<BriefsState>(() => ({ briefs: [], loaded: false }))

const reads = new LatestRequestCoordinator()
let consumers = 0
let teardown: (() => void) | null = null
let reading: Promise<void> | null = null
let again = false

function startRead(): Promise<void> {
  const read: Promise<void> = reads.run(briefsList, briefs => {
    if (consumers > 0) useBriefs.setState({ briefs, loaded: true })
  }, () => { /* keep the last good list */ }).then(() => {
    // A later read replaced this one and owns any read still asked for.
    if (reading !== read) return
    reading = null
    if (again && consumers > 0) { again = false; void startRead() }
    else again = false
  })
  reading = read
  return read
}

/** An event or an edit asks for a read: start one, or, while one is out,
 *  read once more when it lands. */
function requestRead(): void {
  if (consumers === 0) return
  if (reading !== null) again = true
  else void startRead()
}

/** Read every brief now; a read still out is dropped when it lands. A failed
 *  read keeps the list held. */
export function refreshBriefs(): Promise<void> {
  if (consumers === 0) return Promise.resolve()
  return startRead()
}

function wire(): () => void {
  let disposed = false
  let stopEvent: UnlistenFn | null = null
  listen(BRIEFS_CHANGED_EVENT, () => { if (!disposed) requestRead() })
    .then(stop => { if (disposed) stop(); else stopEvent = stop })
    .catch(() => { /* no bridge (tests, closed window): publications still re-read */ })
  const stopProject = useProjectStore.subscribe((s, prev) => {
    if (s.summary !== prev.summary) requestRead()
  })
  requestRead()
  return () => {
    disposed = true
    stopEvent?.()
    stopProject()
    reads.invalidate()
    reading = null
    again = false
  }
}

/** Register a consumer; the returned function releases it. */
export function acquireBriefs(): () => void {
  consumers += 1
  if (consumers === 1) teardown = wire()
  let released = false
  return () => {
    if (released) return
    released = true
    consumers -= 1
    if (consumers === 0) {
      teardown?.()
      teardown = null
      useBriefs.setState({ briefs: [], loaded: false })
    }
  }
}

/** Keep the briefs fresh while the calling component is mounted. */
export function useBriefsConsumer(enabled = true): void {
  useEffect(() => (enabled ? acquireBriefs() : undefined), [enabled])
}

/** The `{ error, message }` JSON a rejection carries, of any code. The JSON
 *  is the message's tail: Electron prefixes its own prose. */
function rejectionJson(err: unknown): { error: unknown; message: unknown } | null {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : null
  if (raw === null) return null
  const start = raw.indexOf('{')
  if (start < 0) return null
  try {
    const parsed: unknown = JSON.parse(raw.slice(start))
    if (typeof parsed !== 'object' || parsed === null) return null
    const { error, message } = parsed as Record<string, unknown>
    return { error, message }
  } catch {
    return null
  }
}

/** The refusal a brief write rejected with, or null for any other failure
 *  (a closed window, a plumbing throw). */
export function briefRefusal(err: unknown): BriefRefusal | null {
  const json = rejectionJson(err)
  if (json === null) return null
  const known = (BRIEF_ERRORS as readonly unknown[]).includes(json.error)
  return known && typeof json.message === 'string' ? { error: json.error as BriefRefusal['error'], message: json.message } : null
}

/** The text a failed brief write shows the user: a known refusal's own
 *  translated text by its code (main's message is English and written for
 *  the agent), main's message for a refusal of a code this renderer does not
 *  know, else `fallbackKey`'s text. */
export function briefRefusalText(err: unknown, t: (key: string) => string, fallbackKey: string): string {
  const refusal = briefRefusal(err)
  if (refusal !== null) return t(`shell.brief_refused.${refusal.error}`)
  const json = rejectionJson(err)
  if (json !== null && typeof json.error === 'string' && typeof json.message === 'string' && json.message.trim() !== '') return json.message
  return t(fallbackKey)
}

// The user's writes. Each answers the brief as written and re-reads, so the
// list is current even before the change event arrives. A refusal rejects
// as main sent it; read it with `briefRefusalText`.

export async function createBrief(input: { text: string; place: BriefPlaceInput; reply_to?: string | null; reverts?: string | null; follow_from?: string | null }): Promise<BriefView> {
  const brief = await briefCreate(input)
  requestRead()
  return brief
}

/** Where an answer to a tack is written: where the tack stands now — its
 *  range, or the frame of a point tack. Null for a tack whose composition is
 *  gone, which has no place to answer at. */
export function tackBriefPlace(tack: Pick<TackView, 'composition_id' | 't_us' | 'end_t_us'>): BriefPlaceInput | null {
  if (tack.composition_id === null || tack.t_us === null) return null
  return tack.end_t_us === null
    ? { kind: 'frame', composition_id: tack.composition_id, t_us: tack.t_us }
    : { kind: 'range', composition_id: tack.composition_id, t_us: tack.t_us, end_t_us: tack.end_t_us }
}

/** The user's answer to an agent question: a brief at the tack's place with
 *  `reply_to` naming the tack (ADR 0165 § Links between entities). Main
 *  refuses a tack that no longer exists (`TackNotFound`). */
export async function answerTack(tackId: string, text: string, place: Pick<TackView, 'composition_id' | 't_us' | 'end_t_us'>): Promise<BriefView> {
  const at = tackBriefPlace(place)
  if (at === null) throw new Error(`tack ${tackId} has no place in the project; it cannot be answered there`)
  return createBrief({ text, place: at, reply_to: tackId })
}

/** Where the revert request for `brief` is written: the same place. A place
 *  that resolves is taken where it stands now, a lost one as written; a range
 *  keeps its length either way. For a timed place these times are only a
 *  hint: the request takes the source's follow anchor (`askToRevert`), so it
 *  resolves where the source does while the anchored layer stands (ADR 0165
 *  § Place). */
export function revertBriefPlace(
  brief: Pick<BriefView, 'place' | 'placed' | 'composition_id' | 't_us' | 'end_t_us'>,
): BriefPlaceInput {
  const p = brief.place
  if (p.kind === 'clip') return { kind: 'clip', composition_id: p.composition_id, layer_id: p.layer_id }
  const now = brief.placed && brief.composition_id !== null && brief.t_us !== null
  const comp = now ? brief.composition_id! : p.composition_id
  const t = now ? brief.t_us! : p.t_us
  switch (p.kind) {
    case 'frame': return { kind: 'frame', composition_id: comp, t_us: t }
    case 'point': return { kind: 'point', composition_id: comp, t_us: t, x: p.x, y: p.y }
    case 'range': {
      const end = now && brief.end_t_us !== null && brief.end_t_us > t ? brief.end_t_us : t + (p.end_t_us - p.t_us)
      return { kind: 'range', composition_id: comp, t_us: t, end_t_us: end }
    }
  }
}

/** The user's "Ask the agent to revert" (ADR 0166 § Three ways, path 3): a
 *  brief at the source's place with `reverts` naming it. A timed place takes
 *  the source's follow anchor, not one read under its times now, where the
 *  work to put back may itself lie (ADR 0165 § Place). The agent puts the
 *  source's work back with ordinary edits, which come to review like any
 *  work. */
export async function askToRevert(source: BriefView, text: string): Promise<BriefView> {
  const place = revertBriefPlace(source)
  return createBrief({ text, place, reverts: source.id, ...(place.kind === 'clip' ? {} : { follow_from: source.id }) })
}

export async function editBrief(id: string, change: { text?: string; place?: BriefPlaceInput }): Promise<BriefView> {
  const brief = await briefEdit(id, change)
  requestRead()
  return brief
}

export async function setBriefStatus(id: string, status: 'open' | 'closed'): Promise<BriefView> {
  const brief = await briefSetStatus(id, status)
  requestRead()
  return brief
}

export async function deleteBrief(id: string): Promise<void> {
  await briefDelete(id)
  requestRead()
}

/** Drop every consumer and the list, for tests. */
export function resetBriefsForTests(): void {
  teardown?.()
  teardown = null
  reading = null
  again = false
  consumers = 0
  useBriefs.setState({ briefs: [], loaded: false })
}
