// Which review path each brief card offers (ADR 0166 § Three ways): the
// brief's review scope as main reads it, for the briefs whose card shows
// review buttons (`reviewOffered`). Main owns the answer; this store only
// keeps it fresh.
//
// One owner: consumers `acquireBriefReview()` (or `useBriefReviewConsumer()`);
// the first one subscribes to `review:changed`, project publications and the
// brief list, and reads; the last one to leave unsubscribes. One read is out
// at a time, and a trigger while it is out reads once more when it lands, as
// in `briefsStore.ts`.
import { useEffect } from 'react'
import { create } from 'zustand'
import { listen, type UnlistenFn } from '@/bridge/events'
import { REVIEW_CHANGED_EVENT, reviewBriefScope } from '../ipc'
import type { BriefReviewScope, BriefReviewScopeKind } from '../../shared/review'
import { reviewOffered } from '../shell/briefColumnModel'
import { useBriefs } from './briefsStore'
import { LatestRequestCoordinator } from './latestRequest'
import { useProjectStore } from './projectStore'

interface BriefReviewState {
  /** By brief id; a brief missing here has no review buttons. */
  scopes: ReadonlyMap<string, BriefReviewScope>
}

const NONE: ReadonlyMap<string, BriefReviewScope> = new Map()

export const useBriefReview = create<BriefReviewState>(() => ({ scopes: NONE }))

const reads = new LatestRequestCoordinator()
let consumers = 0
let teardown: (() => void) | null = null
let reading: Promise<void> | null = null
let again = false

/** Every offered brief's scope; a brief whose read failed (removed meanwhile,
 *  no bridge) is left out. */
async function readScopes(): Promise<ReadonlyMap<string, BriefReviewScope>> {
  const ids = useBriefs.getState().briefs.filter(reviewOffered).map(b => b.id)
  const got = await Promise.all(ids.map(id => reviewBriefScope(id).catch(() => null)))
  const out = new Map<string, BriefReviewScope>()
  for (const s of got) if (s !== null && s.scope !== 'none') out.set(s.brief_id, s)
  return out
}

function startRead(): Promise<void> {
  const read: Promise<void> = reads.run(readScopes, scopes => {
    if (consumers === 0) return
    // An empty answer over an empty map changes nothing a card reads.
    if (scopes.size === 0 && useBriefReview.getState().scopes.size === 0) return
    useBriefReview.setState({ scopes })
  }, () => { /* keep the last good scopes */ }).then(() => {
    if (reading !== read) return
    reading = null
    if (again && consumers > 0) { again = false; void startRead() }
    else again = false
  })
  reading = read
  return read
}

function requestRead(): void {
  if (consumers === 0) return
  if (reading !== null) again = true
  else void startRead()
}

/** Read every offered brief's scope now; a read still out is dropped. */
export function refreshBriefReview(): Promise<void> {
  if (consumers === 0) return Promise.resolve()
  return startRead()
}

function wire(): () => void {
  let disposed = false
  let stopEvent: UnlistenFn | null = null
  listen(REVIEW_CHANGED_EVENT, () => { if (!disposed) requestRead() })
    .then(stop => { if (disposed) stop(); else stopEvent = stop })
    .catch(() => { /* no bridge (tests, closed window): publications still re-read */ })
  const stopProject = useProjectStore.subscribe((s, prev) => {
    if (s.summary !== prev.summary) requestRead()
  })
  // A status change offers or withdraws the buttons; a brief's text or reply
  // changes nothing here, but a re-read is cheap.
  const stopBriefs = useBriefs.subscribe((s, prev) => {
    if (s.briefs !== prev.briefs) requestRead()
  })
  requestRead()
  return () => {
    disposed = true
    stopEvent?.()
    stopProject()
    stopBriefs()
    reads.invalidate()
    reading = null
    again = false
  }
}

/** Register a consumer; the returned function releases it. */
export function acquireBriefReview(): () => void {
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
      useBriefReview.setState({ scopes: NONE })
    }
  }
}

/** Keep the scopes fresh while the calling component is mounted. */
export function useBriefReviewConsumer(enabled = true): void {
  useEffect(() => (enabled ? acquireBriefReview() : undefined), [enabled])
}

/** Brief `id`'s scope kind; `none` while unread. */
export function useBriefReviewScope(id: string): BriefReviewScopeKind {
  return useBriefReview(s => s.scopes.get(id)?.scope ?? 'none')
}

/** The whole read — scope and the view it was read against — as one value,
 *  so a card's label and the version its action names come from the same
 *  read, not from a render and a later lookup. */
export function useBriefReviewRead(id: string): BriefReviewScope | null {
  return useBriefReview(s => s.scopes.get(id) ?? null)
}

/** The scope as last read, with the view it was read against: what an
 *  Approve all or Revert all from the card names. */
export function briefReviewScope(id: string): BriefReviewScope | null {
  return useBriefReview.getState().scopes.get(id) ?? null
}
