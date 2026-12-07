// Briefs ride project.json beside the project (ADR 0165): written by the
// project file writers, lifted off before the project is parsed.
import { describe, expect, it, vi } from 'vitest'
import { blankProject } from '../state/model'
import { seededGen } from '../state/ids'
import { BRIEFS_KEY, PROJECT_FILE, parseProjectJson, serializeProjectToJson } from '../state/persistence'
import { createActor } from '../state/actor'
import { createAutosave, type AutosaveFs } from '../state/autosave'
import { newWorkspace, openProject, saveProjectAs, type OrchestratorDeps, type OrchestratorFs } from '../state/workspace-orchestrator'
import { BriefStore } from './store'
import { rangeBrief, repliedBrief } from './__tests__/fixtures'

const posixJoin = (...p: string[]) => p.join('/')

describe('briefs in project.json', () => {
  it('writes no briefs key when there are none, so the bytes stay the project alone', () => {
    const p = blankProject(seededGen(), 'doc')
    expect(serializeProjectToJson(p, [])).toBe(serializeProjectToJson(p))
    expect(BRIEFS_KEY in JSON.parse(serializeProjectToJson(p))).toBe(false)
  })

  it('round-trips briefs beside the project and never into it', () => {
    const p = blankProject(seededGen(), 'doc')
    const briefs = [rangeBrief(1), repliedBrief(2)]
    const parsed = parseProjectJson(serializeProjectToJson(p, briefs))
    expect(parsed.briefs).toEqual(briefs)
    expect(BRIEFS_KEY in parsed.project).toBe(false)
  })
})

function memFs(seed: Record<string, string> = {}): OrchestratorFs & AutosaveFs & { files: Map<string, string>; dirs: Set<string> } {
  const files = new Map<string, string>(Object.entries(seed))
  const dirs = new Set<string>()
  return {
    files, dirs,
    exists: (p) => files.has(p) || dirs.has(p),
    readFile: (p) => { const t = files.get(p); if (t === undefined) throw new Error(`ENOENT ${p}`); return t },
    writeFile: (p, t) => { files.set(p, t) },
    copyFile: (s, d) => { const t = files.get(s); if (t === undefined) throw new Error(`ENOENT ${s}`); files.set(d, t) },
    mkdirp: (d) => { dirs.add(d) },
    readdir: () => [],
    rm: (p) => { files.delete(p) },
  }
}

function orchestrator(fs: ReturnType<typeof memFs>, briefs: BriefStore, project = blankProject(seededGen(), 'snap')): OrchestratorDeps {
  return {
    actor: { replaceState: vi.fn(), snapshot: () => project },
    napi: { commitWorkspace: vi.fn(async () => {}), pushRecent: vi.fn(), setLastNewProjectParent: vi.fn(), enqueueJobsForMedia: vi.fn() },
    fs, join: posixJoin, idGen: seededGen(), briefs,
  }
}

describe('project file writers and readers carry the briefs', () => {
  it('opening a project loads its briefs into the store', async () => {
    const fs = memFs({ [`/ws/${PROJECT_FILE}`]: serializeProjectToJson(blankProject(seededGen(), 'doc'), [rangeBrief(1)]) })
    fs.dirs.add('/ws')
    const briefs = new BriefStore({ changed: vi.fn() })
    briefs.put(repliedBrief(7))
    await openProject(orchestrator(fs, briefs), '/ws')
    expect(briefs.list()).toEqual([rangeBrief(1)])
  })

  it('a failed open leaves the open project its briefs', async () => {
    const fs = memFs({ [`/ws/${PROJECT_FILE}`]: serializeProjectToJson(blankProject(seededGen(), 'doc'), [rangeBrief(1)]) })
    fs.dirs.add('/ws')
    const briefs = new BriefStore({ changed: vi.fn() })
    briefs.put(repliedBrief(7))
    const d = orchestrator(fs, briefs)
    d.actor.replaceState = vi.fn(() => { throw new Error('refused') })
    await expect(openProject(d, '/ws')).rejects.toThrow()
    expect(briefs.list()).toEqual([repliedBrief(7)])
  })

  it('keeps the bytes of a file whose briefs were left out, and only then', async () => {
    const good = serializeProjectToJson(blankProject(seededGen(), 'doc'), [rangeBrief(1)])
    const bad = JSON.stringify({ ...JSON.parse(good), [BRIEFS_KEY]: [rangeBrief(1), { id: 'junk' }] })
    for (const [text, kept] of [[good, false], [bad, true]] as const) {
      const fs = memFs({ [`/ws/${PROJECT_FILE}`]: text })
      fs.dirs.add('/ws')
      await openProject(orchestrator(fs, new BriefStore({ changed: vi.fn() })), '/ws')
      expect(fs.files.get('/ws/project.pre-briefs.json')).toBe(kept ? text : undefined)
    }
  })

  it('a new project starts with no briefs', async () => {
    const briefs = new BriefStore({ changed: vi.fn() })
    briefs.put(rangeBrief(1))
    await newWorkspace(orchestrator(memFs(), briefs), { parentFolder: '/home/u', name: 'Fresh', width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 })
    expect(briefs.list()).toEqual([])
  })

  it('save as writes the store’s briefs', async () => {
    const fs = memFs()
    const briefs = new BriefStore({ changed: vi.fn() })
    briefs.put(rangeBrief(1))
    await saveProjectAs(orchestrator(fs, briefs), '/copy')
    expect(JSON.parse(fs.files.get(`/copy/${PROJECT_FILE}`)!)[BRIEFS_KEY]).toEqual([rangeBrief(1)])
  })

  it('a brief write is saved by autosave like an edit', async () => {
    vi.useFakeTimers()
    try {
      const fs = memFs()
      const idGen = seededGen()
      const actor = createActor({ initial: blankProject(idGen, 'auto'), idGen })
      let autosave: ReturnType<typeof createAutosave> | undefined
      const briefs = new BriefStore({ changed: () => autosave?.noteChange() })
      autosave = createAutosave({ actor, fs, workspaceDir: () => '/ws', join: posixJoin, serialize: (p) => serializeProjectToJson(p, briefs.list()) })
      autosave.start()
      briefs.put(rangeBrief(1))
      expect(fs.files.has(`/ws/${PROJECT_FILE}`)).toBe(false)
      await vi.runAllTimersAsync()
      expect(JSON.parse(fs.files.get(`/ws/${PROJECT_FILE}`)!)[BRIEFS_KEY]).toEqual([rangeBrief(1)])
      autosave.stop()
    } finally {
      vi.useRealTimers()
    }
  })
})
