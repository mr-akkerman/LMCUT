// `lmcut://` links opened from the operating system (ADR 0168 § Opening a
// pointer from the operating system): what main does with one. It reads the
// link with `shared/pointer.ts`, and the link only moves the user's view: to
// the place in the open project, or, after the user agrees, into the recent
// project the link names and then to the place. Electron's events (`open-url`,
// `second-instance` argv, a cold launch's argv) and the window, dialog and
// project-open calls are wired in `entry.ts` / `index.ts`; the renderer half,
// which finds the place on screen, is `renderer/pointerLinks/`.
import { isPointerId, parsePointer, POINTER_SCHEME, type Pointer } from '../shared/pointer'
import type { RecentEntry } from '../shared/recents'
import type { PointerLinkNoticeCode } from '../shared/pointer-links'

/** Links arriving within this window of the first are one burst: only the
 *  last of them is handled. Long enough to swallow a double click or a page
 *  firing a link several times, short enough not to feel like a delay. */
export const POINTER_LINK_COALESCE_MS = 300

/** The least time between two handled links, so a stream of links cannot
 *  keep the window jumping or stack confirm dialogs. */
export const POINTER_LINK_MIN_INTERVAL_MS = 1_000

/** After the user declines to switch projects, every link is dropped for
 *  this long: a page repeating links, to one project or to several, cannot
 *  put the question up again at once. */
export const POINTER_LINK_DECLINE_COOLDOWN_MS = 10_000

/** How often a link waits on a project open or close already in progress
 *  before it reads which project is open. */
export const POINTER_LINK_BUSY_RETRY_MS = 250

/** The largest project.json the fallback id read opens. Far above a real
 *  project's file, so only garbage is refused. */
export const PROJECT_ID_READ_MAX_BYTES = 4 * 1024 * 1024

/** How long the fallback id read waits on one folder (a stalled network
 *  drive) before it counts the folder as unreadable. */
export const PROJECT_ID_READ_TIMEOUT_MS = 2_000

/** The most characters of a project name the confirm dialog shows. */
export const DIALOG_NAME_MAX_CHARS = 80

/** Why a project switch cannot start now; `project_busy` is the notice. */
export type SwitchBlock = 'export_running' | null

export interface PointerLinkDeps {
  /** The project id of the project open in the editor, or null on the start
   *  screen. */
  openProjectId(): string | null
  /** True while a project open, create or close is under way. */
  operationPending(): boolean
  /** What would make the project open refuse now (a running export), or
   *  null. Read before the user is asked, so a yes is never answered with a
   *  failure. */
  switchBlocked(): SwitchBlock
  /** The Recents list, newest first. The only source of a folder to open. */
  recents(): readonly RecentEntry[]
  /** The `project_id` a recent folder's project.json holds now, or null when
   *  it cannot be read safely (`createProjectIdReader`). For entries written
   *  before Recents recorded the id. Never rejects. */
  readProjectId(dir: string): Promise<string | null>
  /** Ask the user whether to leave the open project (if any) for the recent
   *  one. `name` is already fit for a dialog (`dialogName`). Resolves false
   *  on any answer but yes. */
  confirmSwitch(target: { name: string; path: string; leaving: boolean }): Promise<boolean>
  /** Open the folder as the user's own Open would, the open project flushed
   *  first. Rejects when the folder cannot be opened. */
  openProject(dir: string): Promise<void>
  /** Hand the place to the renderer, which finds it once `pointer`'s project
   *  is the one on screen. */
  navigate(pointer: string): void
  /** Tell the user, without blocking, that the link led nowhere. Codes, not
   *  text: the renderer words them in the UI language. */
  notice(code: PointerLinkNoticeCode): void
  /** Bring the main window to the front: only for a link that shows a place
   *  or asks, never for one that leads nowhere. */
  raise(): void
  log(line: string): void
  now(): number
  setTimer(run: () => void, ms: number): void
}

export interface PointerLinks {
  /** A link as Electron delivers it. Anything but an exact pointer is dropped
   *  with one log line. Before `connect` and `ready` the latest valid link
   *  waits. */
  receive(raw: unknown): void
  connect(deps: PointerLinkDeps): void
  /** The renderer is listening: waiting links may be handled. */
  ready(): void
  /** The renderer went away (window closed or reloading): links wait again. */
  unready(): void
}

/** The `lmcut://` arguments of a process's argv: how Windows and Linux hand
 *  a link to the app, at launch or to the running instance through
 *  `second-instance`. The scheme is matched case-insensitively here because
 *  some shells hand it over capitalised; the parser still refuses anything
 *  but the exact spelling. */
export function pointerLinksInArgv(argv: readonly string[]): string[] {
  return argv.filter(a => typeof a === 'string' && a.slice(0, POINTER_SCHEME.length).toLowerCase() === POINTER_SCHEME)
}

/** Control characters and the bidirectional controls that could make a
 *  name read as other text (a reversed extension, a fake second line). */
const UNSAFE_NAME_CHARS = /[\p{Cc}؜‎‏‪-‮⁦-⁩]/gu

/** A project name as the confirm dialog shows it: the recents file is
 *  hand-editable, so the name is stripped of control and bidi characters and
 *  cut to `DIALOG_NAME_MAX_CHARS`. */
export function dialogName(name: string): string {
  const clean = name.replace(UNSAFE_NAME_CHARS, '').trim()
  const chars = [...clean]
  return chars.length > DIALOG_NAME_MAX_CHARS ? `${chars.slice(0, DIALOG_NAME_MAX_CHARS - 1).join('')}…` : clean
}

export function createPointerLinks(log: (line: string) => void = line => console.warn(line)): PointerLinks {
  let deps: PointerLinkDeps | null = null
  let isReady = false
  /** The link to handle next; a newer one replaces it (one burst, one jump). */
  let pending: { raw: string; pointer: Pointer } | null = null
  let timerSet = false
  let busy = false
  let lastHandledAt = -Infinity
  let declinedAt: number | null = null

  const say = (line: string): void => (deps?.log ?? log)(`[pointer-link] ${line}`)

  function schedule(ms: number): void {
    if (deps === null || timerSet) return
    timerSet = true
    deps.setTimer(() => {
      timerSet = false
      void drain()
    }, ms)
  }

  async function drain(): Promise<void> {
    if (deps === null || !isReady || busy || pending === null) return
    const wait = lastHandledAt + POINTER_LINK_MIN_INTERVAL_MS - deps.now()
    if (wait > 0) return schedule(wait)
    if (deps.operationPending()) return schedule(POINTER_LINK_BUSY_RETRY_MS)
    const link = pending
    pending = null
    busy = true
    try {
      await handle(deps, link.raw, link.pointer)
    } catch (e) {
      say(`failed: ${String(e)}`)
    } finally {
      busy = false
      lastHandledAt = deps.now()
      if (pending !== null) schedule(POINTER_LINK_MIN_INTERVAL_MS)
    }
  }

  /** The recent entry holding `projectId`: by the id Recents recorded, else
   *  (an entry from before it did) by the id its folder holds now. */
  async function findRecent(d: PointerLinkDeps, projectId: string): Promise<RecentEntry | undefined> {
    for (const entry of d.recents()) {
      const recorded = isPointerId(entry.project_id) ? entry.project_id : await d.readProjectId(entry.path)
      if (recorded === projectId) return entry
    }
    return undefined
  }

  async function handle(d: PointerLinkDeps, raw: string, p: Pointer): Promise<void> {
    if (declinedAt !== null && d.now() - declinedAt < POINTER_LINK_DECLINE_COOLDOWN_MS) {
      say('ignored: the user just declined a link')
      d.notice('link_cooldown')
      return
    }
    if (d.openProjectId() === p.project_id) {
      d.raise()
      d.navigate(raw)
      return
    }
    // The folder comes from the Recents list alone: the link carries no path,
    // and nothing in it is ever read as one.
    const recent = await findRecent(d, p.project_id)
    if (recent === undefined) {
      say('ignored: the project is neither open nor recent')
      d.notice('project_not_found')
      return
    }
    if (d.switchBlocked() !== null) {
      say('ignored: the open project cannot be left now')
      d.notice('project_busy')
      return
    }
    d.raise()
    const agreed = await d.confirmSwitch({ name: dialogName(recent.name), path: recent.path, leaving: d.openProjectId() !== null })
    if (!agreed) {
      declinedAt = d.now()
      say('ignored: the user declined to open the project')
      return
    }
    // The user may have opened it some other way while the question was up.
    if (d.openProjectId() !== p.project_id) {
      if (d.switchBlocked() !== null) {
        say('ignored: the open project cannot be left now')
        d.notice('project_busy')
        return
      }
      try {
        await d.openProject(recent.path)
      } catch (e) {
        say(`open failed: ${String(e)}`)
        d.notice('open_failed')
        return
      }
    }
    if (d.openProjectId() !== p.project_id) {
      // The folder held this id when recorded but another one once opened:
      // it changed on disk in between. Nothing to navigate in.
      say('ignored: the opened project is not the one the link names')
      d.notice('project_not_found')
      return
    }
    d.raise()
    d.navigate(raw)
  }

  return {
    receive(raw) {
      if (typeof raw !== 'string') return say('ignored: not a string')
      const parsed = parsePointer(raw)
      // The reason and length only: a malformed link may carry anything.
      if (!parsed.ok) return say(`ignored: malformed (${parsed.reason}, ${raw.length} chars)`)
      pending = { raw, pointer: parsed.pointer }
      schedule(POINTER_LINK_COALESCE_MS)
    },
    connect(next) {
      deps = next
      if (pending !== null) schedule(POINTER_LINK_COALESCE_MS)
    },
    ready() {
      isReady = true
      if (pending !== null) schedule(POINTER_LINK_COALESCE_MS)
    },
    unready() {
      isReady = false
    },
  }
}

/** The one router of the process: `entry.ts` feeds it from its first line (a
 *  cold launch's link arrives before the editor's modules load), `index.ts`
 *  connects it once the window and the project host exist. */
export const pointerLinks: PointerLinks = createPointerLinks()

/** The `project_id` a project.json text holds, or null when it holds none in
 *  the pointer's spelling. A read of one field, not a load: nothing is
 *  validated or migrated, and the caller opens the folder through the normal
 *  open path, which does both. */
export function projectIdOfProjectJson(text: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const id = (parsed as { project_id?: unknown } | null)?.project_id
  return isPointerId(id) ? id : null
}

/** The file system calls the fallback id read makes, async so a slow or
 *  hostile file never blocks main. */
export interface ProjectFileFs {
  /** Stat without following a link. */
  lstat(path: string): Promise<{ isFile(): boolean; size: number; mtimeMs: number }>
  /** The file's text when, opened without following a link and without
   *  blocking on a FIFO, it is still a regular file of at most `maxBytes`;
   *  null otherwise. */
  readRegular(path: string, maxBytes: number): Promise<string | null>
  join(...parts: string[]): string
}

export interface ProjectIdReaderOptions {
  file: string
  maxBytes?: number
  timeoutMs?: number
  setTimer: (run: () => void, ms: number) => void
}

/** `PointerLinkDeps.readProjectId` over `fs`: project.json is read only when
 *  it is a regular file under the size cap, within a time bound, and an id is
 *  reused while the file's mtime and size stand. */
export function createProjectIdReader(fs: ProjectFileFs, opts: ProjectIdReaderOptions): (dir: string) => Promise<string | null> {
  const maxBytes = opts.maxBytes ?? PROJECT_ID_READ_MAX_BYTES
  const timeoutMs = opts.timeoutMs ?? PROJECT_ID_READ_TIMEOUT_MS
  const cache = new Map<string, { mtimeMs: number; size: number; id: string | null }>()

  async function read(path: string): Promise<string | null> {
    const st = await fs.lstat(path)
    if (!st.isFile() || st.size > maxBytes) return null
    const held = cache.get(path)
    if (held && held.mtimeMs === st.mtimeMs && held.size === st.size) return held.id
    const text = await fs.readRegular(path, maxBytes)
    const id = text === null ? null : projectIdOfProjectJson(text)
    cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, id })
    return id
  }

  return dir => {
    const path = fs.join(dir, opts.file)
    return new Promise(resolve => {
      let settled = false
      const settle = (id: string | null): void => {
        if (settled) return
        settled = true
        resolve(id)
      }
      opts.setTimer(() => settle(null), timeoutMs)
      read(path).then(settle, () => settle(null))
    })
  }
}
