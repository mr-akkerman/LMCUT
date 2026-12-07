// The briefs of the open project (ADR 0165): held beside history, never in
// `Project`, so no snapshot, undo step, checkpoint or review diff holds one.
// Loaded from and written to the `briefs` key of `project.json` by the
// workspace orchestrator and autosave; this module owns the records only.
import { BRIEF_CAPACITY, type Brief, type BriefRefusal } from '../../shared/brief'
import { parseBrief, parseBriefs } from './parse'

export type BriefErrorName = BriefRefusal['error']

/** A refusal. Every one is raised before the store changes. */
export class BriefError extends Error {
  constructor(readonly error: BriefErrorName, message: string) {
    super(message)
    this.name = 'BriefError'
  }
}

export interface BriefStoreDeps {
  /** A write changed (`dirty`) or deleted (`removed`) briefs. Marks the
   *  project unsaved, like any edit. */
  changed: (dirty: readonly string[], removed: readonly string[]) => void
  /** The whole set was replaced by a project opening. Not a change to save:
   *  the set is what the file already holds. */
  reset?: () => void
  /** A brief the file held was left out, with why. */
  dropped?: (reasons: readonly string[]) => void
  /** False while the open project is being replaced: the autosave a write
   *  arms would land the old project's briefs in the new project's folder.
   *  Defaults to always writable. */
  writable?: () => boolean
  capacity?: number
}

export class BriefStore {
  /** Insertion order is creation order. Records are frozen copies, so no
   *  caller can change one without going through `put`. */
  private readonly briefs = new Map<string, Readonly<Brief>>()
  private readonly capacity: number

  constructor(private readonly deps: BriefStoreDeps) {
    this.capacity = deps.capacity ?? BRIEF_CAPACITY
  }

  /** Replace every brief with those of a project file's `briefs` key
   *  (`undefined`: the file has none). Answers the reasons for any brief left
   *  out, empty when the file was read whole. */
  load(raw: unknown): readonly string[] {
    const { briefs, dropped } = parseBriefs(raw, this.capacity)
    this.briefs.clear()
    for (const brief of briefs) this.briefs.set(brief.id, deepFreeze(brief))
    if (dropped.length > 0) this.deps.dropped?.(dropped)
    this.deps.reset?.()
    return dropped
  }

  list(): readonly Readonly<Brief>[] {
    return [...this.briefs.values()]
  }

  get(id: string): Readonly<Brief> | undefined {
    return this.briefs.get(id)
  }

  /** Write one brief whole, new or replacing the one with its id. The record
   *  must pass the same shape check as a loaded one. */
  put(brief: Brief): Readonly<Brief> {
    this.requireWritable()
    const parsed = parseBrief(brief)
    if ('problem' in parsed) throw new BriefError('InvalidArgument', `brief ${String(brief?.id)}: ${parsed.problem}`)
    if (!this.briefs.has(parsed.brief.id) && this.briefs.size >= this.capacity) {
      throw new BriefError('BriefLimit', `a project holds at most ${this.capacity} briefs; delete one first`)
    }
    const stored = deepFreeze(parsed.brief)
    this.briefs.set(stored.id, stored)
    this.deps.changed([stored.id], [])
    return stored
  }

  remove(id: string): void {
    this.requireWritable()
    if (!this.briefs.delete(id)) throw new BriefError('BriefNotFound', `no brief ${id}`)
    this.deps.changed([], [id])
  }

  private requireWritable(): void {
    if (this.deps.writable?.() === false) throw new BriefError('ProjectSwitching', 'no project is open, or one is being opened or closed; try again once it is open')
  }
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object') {
    for (const v of Object.values(value)) deepFreeze(v)
    Object.freeze(value)
  }
  return value
}
