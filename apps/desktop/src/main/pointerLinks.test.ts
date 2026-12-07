// The OS link router (pointerLinks.ts): what a link may do, what it is never
// read as, and how a burst of them is folded into one jump; and the guarded
// read of a recent folder's project id. Time runs on vitest's fake clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writePointer, type Pointer } from '../shared/pointer'
import type { RecentEntry } from '../shared/recents'
import {
  createPointerLinks,
  createProjectIdReader,
  dialogName,
  pointerLinksInArgv,
  projectIdOfProjectJson,
  DIALOG_NAME_MAX_CHARS,
  POINTER_LINK_COALESCE_MS,
  POINTER_LINK_DECLINE_COOLDOWN_MS,
  POINTER_LINK_MIN_INTERVAL_MS,
  PROJECT_ID_READ_MAX_BYTES,
  PROJECT_ID_READ_TIMEOUT_MS,
  type PointerLinkDeps,
  type ProjectFileFs,
  type SwitchBlock,
} from './pointerLinks'

const OPEN = '00000000-0000-0000-0000-00000000000a'
const RECENT = '00000000-0000-0000-0000-00000000000b'
const UNKNOWN = '00000000-0000-0000-0000-00000000000c'
const OTHER = '00000000-0000-0000-0000-00000000000d'
const COMP = '00000000-0000-0000-0000-000000000101'
const AT = '2026-01-01T00:00:00.000Z'

const frame = (project_id: string, t_us = 1_000_000): string =>
  writePointer({ project_id, kind: 'frame', composition_id: COMP, t_us, placement: null } satisfies Pointer)

interface World {
  open: string | null
  pending: boolean
  blocked: SwitchBlock
  recents: RecentEntry[]
  /** What each folder's project.json holds now. */
  ids: Record<string, string>
  answer: boolean
}

type Call = [string, ...unknown[]]

/** How long the user takes to answer a confirm, on the fake clock: several
 *  links arrive while it is up. */
const CONFIRM_OPEN_MS = 5 * POINTER_LINK_MIN_INTERVAL_MS

function harness(world: Partial<World> = {}) {
  const w: World = {
    open: OPEN,
    pending: false,
    blocked: null,
    recents: [
      { path: '/home/u/films/other', name: 'Other film', last_opened: AT },
      { path: '/home/u/films/recent', name: 'Recent film', last_opened: AT },
    ],
    ids: { '/home/u/films/other': OTHER, '/home/u/films/recent': RECENT },
    answer: true,
    ...world,
  }
  const calls: Call[] = []
  const logs: string[] = []
  let confirming = 0
  let overlapped = false
  const deps: PointerLinkDeps = {
    openProjectId: () => w.open,
    operationPending: () => w.pending,
    switchBlocked: () => w.blocked,
    recents: () => w.recents,
    readProjectId: async dir => {
      calls.push(['readProjectId', dir])
      return w.ids[dir] ?? null
    },
    confirmSwitch: async target => {
      calls.push(['confirm', target])
      confirming += 1
      if (confirming > 1) overlapped = true
      await new Promise(resolve => setTimeout(resolve, CONFIRM_OPEN_MS))
      confirming -= 1
      return w.answer
    },
    openProject: async dir => {
      calls.push(['open', dir])
      const id = w.ids[dir]
      if (id === undefined) throw new Error('ProjectFolderMissing')
      w.open = id
    },
    navigate: pointer => calls.push(['navigate', pointer]),
    notice: code => calls.push(['notice', code]),
    raise: () => calls.push(['raise']),
    log: line => logs.push(line),
    now: () => Date.now(),
    setTimer: (run, ms) => { setTimeout(run, ms) },
  }
  const links = createPointerLinks(line => logs.push(line))
  links.connect(deps)
  links.ready()
  const of = (name: string) => calls.filter(c => c[0] === name)
  return { w, deps, links, calls, logs, of, overlapped: () => overlapped }
}

/** Long enough for any burst, wait, dialog and cooldown here to settle. */
const settle = () => vi.advanceTimersByTimeAsync(POINTER_LINK_DECLINE_COOLDOWN_MS)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a link into the open project', () => {
  it('raises the window and navigates to the place as written, asking nothing and reading no recent', async () => {
    const h = harness()
    const link = frame(OPEN)
    h.links.receive(link)
    await settle()
    expect(h.calls).toEqual([['raise'], ['navigate', link]])
  })
})

describe('a malformed link', () => {
  it.each([
    ['not a string', 42],
    ['another scheme', `file:///home/u/films/recent/project.json`],
    ['a path where the project id goes', `lmcut:///home/u/films/recent/frame/${COMP}/0`],
    ['a relative path', `lmcut://../../home/u/films/frame/${COMP}/0`],
    ['an uppercase id', frame(OPEN).toUpperCase().replace('LMCUT://', 'lmcut://')],
    ['surrounding whitespace', ` ${frame(OPEN)} `],
    ['a query string', `${frame(OPEN)}?open=/home/u`],
    ['an oversized link', `lmcut://${'a'.repeat(10_000)}`],
  ])('is ignored with one log line: %s', async (_name, raw) => {
    const h = harness()
    h.links.receive(raw)
    await settle()
    expect(h.calls).toEqual([])
    expect(h.logs).toHaveLength(1)
    expect(h.logs[0]).toMatch(/ignored/)
  })

  it('does not echo what it carried into the log', async () => {
    const h = harness()
    h.links.receive('lmcut://secret-token-in-a-link/frame/x/1')
    await settle()
    expect(h.logs.join('\n')).not.toContain('secret-token')
  })
})

describe('a link into a recent project', () => {
  it('asks before switching, then opens the recent folder and navigates', async () => {
    const h = harness()
    const link = frame(RECENT)
    h.links.receive(link)
    await settle()
    expect(h.of('confirm')).toEqual([['confirm', { name: 'Recent film', path: '/home/u/films/recent', leaving: true }]])
    expect(h.of('open')).toEqual([['open', '/home/u/films/recent']])
    expect(h.of('navigate')).toEqual([['navigate', link]])
    const order = h.calls.map(c => c[0]).filter(n => n !== 'readProjectId')
    expect(order).toEqual(['raise', 'confirm', 'open', 'raise', 'navigate'])
  })

  it('says it leaves nothing open when on the start screen', async () => {
    const h = harness({ open: null })
    h.links.receive(frame(RECENT))
    await settle()
    expect(h.of('confirm')).toEqual([['confirm', { name: 'Recent film', path: '/home/u/films/recent', leaving: false }]])
  })

  it('matches by the id Recents recorded, reading no folder', async () => {
    const h = harness({
      recents: [
        { path: '/home/u/films/other', name: 'Other film', last_opened: AT, project_id: OTHER },
        { path: '/home/u/films/recent', name: 'Recent film', last_opened: AT, project_id: RECENT },
      ],
    })
    h.links.receive(frame(RECENT))
    await settle()
    expect(h.of('readProjectId')).toEqual([])
    expect(h.of('open')).toEqual([['open', '/home/u/films/recent']])
  })

  it('reads the folder of an entry Recents recorded no id for, or a misspelt one', async () => {
    const h = harness({
      recents: [
        { path: '/home/u/films/other', name: 'Other film', last_opened: AT, project_id: 'NOT-AN-ID' },
        { path: '/home/u/films/recent', name: 'Recent film', last_opened: AT },
      ],
    })
    h.links.receive(frame(RECENT))
    await settle()
    expect(h.of('readProjectId')).toEqual([['readProjectId', '/home/u/films/other'], ['readProjectId', '/home/u/films/recent']])
    expect(h.of('open')).toEqual([['open', '/home/u/films/recent']])
  })

  it('shows the name fit for a dialog', async () => {
    const h = harness({ recents: [{ path: '/home/u/films/recent', name: 'Film‮gpj.exe\nsecond line', last_opened: AT, project_id: RECENT }] })
    h.links.receive(frame(RECENT))
    await settle()
    expect(h.of('confirm')[0]![1]).toMatchObject({ name: 'Filmgpj.exesecond line' })
  })

  it('opens and navigates nothing when the user declines', async () => {
    const h = harness({ answer: false })
    h.links.receive(frame(RECENT))
    await settle()
    expect(h.of('confirm')).toHaveLength(1)
    expect(h.of('open')).toEqual([])
    expect(h.of('navigate')).toEqual([])
    expect(h.w.open).toBe(OPEN)
  })

  it('after a decline drops every link for a while, with a notice, then asks again', async () => {
    const h = harness({ answer: false })
    h.links.receive(frame(RECENT))
    await vi.advanceTimersByTimeAsync(POINTER_LINK_COALESCE_MS + CONFIRM_OPEN_MS)
    expect(h.of('confirm')).toHaveLength(1)
    // Another project, and even the open one, are dropped while it cools down.
    h.links.receive(frame(OTHER))
    await vi.advanceTimersByTimeAsync(POINTER_LINK_MIN_INTERVAL_MS + POINTER_LINK_COALESCE_MS)
    h.links.receive(frame(OPEN))
    await vi.advanceTimersByTimeAsync(POINTER_LINK_MIN_INTERVAL_MS + POINTER_LINK_COALESCE_MS)
    expect(h.of('confirm')).toHaveLength(1)
    expect(h.of('navigate')).toEqual([])
    expect(h.of('notice')).toEqual([['notice', 'link_cooldown'], ['notice', 'link_cooldown']])
    await vi.advanceTimersByTimeAsync(POINTER_LINK_DECLINE_COOLDOWN_MS)
    h.links.receive(frame(OTHER))
    await settle()
    expect(h.of('confirm')).toHaveLength(2)
  })

  it('asks nothing while an export runs, and says why', async () => {
    const h = harness({ blocked: 'export_running' })
    h.links.receive(frame(RECENT))
    await settle()
    expect(h.of('confirm')).toEqual([])
    expect(h.of('open')).toEqual([])
    expect(h.of('raise')).toEqual([])
    expect(h.of('notice')).toEqual([['notice', 'project_busy']])
  })

  it('opens nothing when an export started while the question was up', async () => {
    const h = harness()
    h.links.receive(frame(RECENT))
    await vi.advanceTimersByTimeAsync(POINTER_LINK_COALESCE_MS)
    expect(h.of('confirm')).toHaveLength(1)
    h.w.blocked = 'export_running'
    await settle()
    expect(h.of('open')).toEqual([])
    expect(h.of('notice')).toEqual([['notice', 'project_busy']])
  })

  it('takes the folder only from Recents, never from the link', async () => {
    const h = harness()
    h.links.receive(frame(RECENT))
    await settle()
    const recentPaths = new Set(h.w.recents.map(r => r.path))
    for (const [, dir] of [...h.of('readProjectId'), ...h.of('open')]) expect(recentPaths.has(dir as string)).toBe(true)
  })

  it('leaves a notice when the recent folder cannot be opened after all', async () => {
    const h = harness()
    h.w.recents = [{ path: '/home/u/films/moved', name: 'Moved', last_opened: AT }]
    h.w.ids = { '/home/u/films/moved': RECENT }
    // The read succeeds, then the folder is gone by the time it opens.
    h.links.receive(frame(RECENT))
    await vi.advanceTimersByTimeAsync(POINTER_LINK_COALESCE_MS)
    delete h.w.ids['/home/u/films/moved']
    await settle()
    expect(h.of('open')).toEqual([['open', '/home/u/films/moved']])
    expect(h.of('notice')).toEqual([['notice', 'open_failed']])
    expect(h.of('navigate')).toEqual([])
  })
})

describe('a link into an unknown project', () => {
  it('leaves a notice and raises, asks, opens and navigates nothing', async () => {
    const h = harness()
    h.links.receive(frame(UNKNOWN))
    await settle()
    expect(h.of('notice')).toEqual([['notice', 'project_not_found']])
    expect(h.of('raise')).toEqual([])
    expect(h.of('confirm')).toEqual([])
    expect(h.of('open')).toEqual([])
    expect(h.of('navigate')).toEqual([])
  })
})

describe('a burst of links', () => {
  it('handles only the last link of a burst', async () => {
    const h = harness()
    const links = [0, 1, 2, 3, 4].map(i => frame(OPEN, i * 1_000_000))
    for (const link of links) {
      h.links.receive(link)
      await vi.advanceTimersByTimeAsync(POINTER_LINK_COALESCE_MS / 10)
    }
    await settle()
    expect(h.of('navigate')).toEqual([['navigate', links[4]]])
  })

  it('handles a steady stream no faster than the minimum interval, the latest each time', async () => {
    const h = harness()
    const handledAt: number[] = []
    let sent = 0
    for (let at = 0; at < 5 * POINTER_LINK_MIN_INTERVAL_MS; at += 100) {
      h.links.receive(frame(OPEN, ++sent))
      const before = h.of('navigate').length
      await vi.advanceTimersByTimeAsync(100)
      if (h.of('navigate').length > before) handledAt.push(Date.now())
    }
    await settle()
    expect(handledAt.length).toBeGreaterThan(1)
    for (let i = 1; i < handledAt.length; i++) {
      expect(handledAt[i]! - handledAt[i - 1]!).toBeGreaterThanOrEqual(POINTER_LINK_MIN_INTERVAL_MS)
    }
    // The last link sent is the last place shown: nothing newer is lost.
    expect(h.of('navigate').at(-1)).toEqual(['navigate', frame(OPEN, sent)])
  })

  it('never stacks two confirm dialogs, nor asks again after a decline, across two recent projects', async () => {
    const h = harness({ answer: false })
    for (let i = 0; i < 20; i++) {
      h.links.receive(frame(i % 2 === 0 ? RECENT : OTHER, i))
      await vi.advanceTimersByTimeAsync(500)
    }
    await settle()
    expect(h.overlapped()).toBe(false)
    // 20 links over 10 s, each decline holding links back for the cooldown:
    // the questions are as far apart as the cooldown makes them.
    const asked = h.of('confirm').length
    expect(asked).toBeGreaterThanOrEqual(1)
    expect(asked).toBeLessThanOrEqual(Math.ceil((20 * 500) / POINTER_LINK_DECLINE_COOLDOWN_MS))
  })
})

describe('when links are handled', () => {
  it('holds links received before the router is connected, and handles the latest once it is and the renderer listens', async () => {
    const h = harness()
    const links = createPointerLinks(() => {})
    const first = frame(OPEN, 1)
    const latest = frame(OPEN, 2)
    links.receive(first)
    links.receive(latest)
    await settle()
    const navigated: string[] = []
    links.connect({ ...h.deps, navigate: p => navigated.push(p) })
    await settle()
    expect(navigated).toEqual([])
    links.ready()
    await settle()
    expect(navigated).toEqual([latest])
  })

  it('waits while a project open or close is under way', async () => {
    const h = harness({ pending: true })
    h.links.receive(frame(OPEN))
    await settle()
    expect(h.of('navigate')).toEqual([])
    h.w.pending = false
    await settle()
    expect(h.of('navigate')).toHaveLength(1)
  })

  it('holds links while the renderer is away and handles the latest when it returns', async () => {
    const h = harness()
    h.links.unready()
    h.links.receive(frame(OPEN, 1))
    h.links.receive(frame(OPEN, 2))
    await settle()
    expect(h.of('navigate')).toEqual([])
    h.links.ready()
    await settle()
    expect(h.of('navigate')).toEqual([['navigate', frame(OPEN, 2)]])
  })
})

describe('dialogName', () => {
  it('drops control and bidi characters', () => {
    expect(dialogName('A\u0000B‮C⁦D‏E\r\nF')).toBe('ABCDEF')
  })
  it(`cuts a long name to ${DIALOG_NAME_MAX_CHARS} characters`, () => {
    const name = dialogName('x'.repeat(DIALOG_NAME_MAX_CHARS * 3))
    expect([...name]).toHaveLength(DIALOG_NAME_MAX_CHARS)
    expect(name.endsWith('…')).toBe(true)
  })
  it('keeps a short name as it is', () => {
    expect(dialogName('Фильм 2')).toBe('Фильм 2')
  })
})

describe('createProjectIdReader', () => {
  interface FakeFile { kind: 'file' | 'fifo' | 'link'; size: number; mtimeMs: number; text: string; stall?: boolean }
  function fakeFs(files: Record<string, FakeFile>) {
    const reads: string[] = []
    const fs: ProjectFileFs = {
      lstat: async path => {
        const f = files[path]
        if (!f) throw new Error('ENOENT')
        if (f.stall) return new Promise(() => {})
        return { isFile: () => f.kind === 'file', size: f.size, mtimeMs: f.mtimeMs }
      },
      readRegular: async (path, max) => {
        reads.push(path)
        const f = files[path]!
        return f.kind === 'file' && f.size <= max ? f.text : null
      },
      join: (...parts) => parts.join('/'),
    }
    const read = createProjectIdReader(fs, { file: 'project.json', setTimer: (run, ms) => { setTimeout(run, ms) } })
    return { read, reads }
  }
  const json = JSON.stringify({ project_id: RECENT })

  it('reads the id of a regular project.json', async () => {
    const { read } = fakeFs({ '/p/project.json': { kind: 'file', size: json.length, mtimeMs: 1, text: json } })
    expect(await read('/p')).toBe(RECENT)
  })

  it.each<[string, FakeFile]>([
    ['a FIFO', { kind: 'fifo', size: 0, mtimeMs: 1, text: json }],
    ['a symlink', { kind: 'link', size: 10, mtimeMs: 1, text: json }],
    ['a file over the cap', { kind: 'file', size: PROJECT_ID_READ_MAX_BYTES + 1, mtimeMs: 1, text: json }],
  ])('opens nothing for %s', async (_name, file) => {
    const { read, reads } = fakeFs({ '/p/project.json': file })
    expect(await read('/p')).toBeNull()
    expect(reads).toEqual([])
  })

  it('answers null for a missing folder', async () => {
    const { read } = fakeFs({})
    expect(await read('/p')).toBeNull()
  })

  it('gives up on a folder that does not answer within the bound', async () => {
    const { read } = fakeFs({ '/p/project.json': { kind: 'file', size: 1, mtimeMs: 1, text: json, stall: true } })
    const answer = read('/p')
    await vi.advanceTimersByTimeAsync(PROJECT_ID_READ_TIMEOUT_MS)
    expect(await answer).toBeNull()
  })

  it('reuses the id while the file is unchanged and reads again once it changes', async () => {
    const files: Record<string, FakeFile> = { '/p/project.json': { kind: 'file', size: json.length, mtimeMs: 1, text: json } }
    const { read, reads } = fakeFs(files)
    await read('/p')
    await read('/p')
    expect(reads).toHaveLength(1)
    const other = JSON.stringify({ project_id: OTHER })
    files['/p/project.json'] = { kind: 'file', size: other.length, mtimeMs: 2, text: other }
    expect(await read('/p')).toBe(OTHER)
    expect(reads).toHaveLength(2)
  })
})

describe('pointerLinksInArgv', () => {
  it('keeps the lmcut:// arguments of an argv and nothing else', () => {
    const link = frame(OPEN)
    expect(pointerLinksInArgv(['/opt/LMCut/lmcut', '--no-sandbox', link, '/home/u/films/recent', 'https://example.com'])).toEqual([link])
  })
})

describe('projectIdOfProjectJson', () => {
  it('reads the project id in the pointer spelling', () => {
    expect(projectIdOfProjectJson(JSON.stringify({ schema_version: 1, project_id: RECENT }))).toBe(RECENT)
  })
  it.each([
    ['not JSON', '{'],
    ['no id', '{}'],
    ['an id of another spelling', JSON.stringify({ project_id: RECENT.toUpperCase() })],
    ['a non-string id', JSON.stringify({ project_id: 7 })],
    ['a JSON null', 'null'],
  ])('answers null for %s', (_name, text) => {
    expect(projectIdOfProjectJson(text)).toBeNull()
  })
})
