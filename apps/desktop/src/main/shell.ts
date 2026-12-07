// The app-level shell document at <userData>/shell.json (ADR 0169 § Persistence),
// owned by main. Reads repair field by field (`normalizeShellDocument`); writes
// are atomic (temp + rename) and immediate: a mode switch is a deliberate act,
// rare enough that no debounce is worth a lost write on quit.
//
// The file path and field names are a compatibility surface.

import {
  normalizeShellDocument,
  SHELL_DOCUMENT_VERSION,
  shellDocumentDefaults,
  shellDocumentVersion,
  type ShellDocument,
} from '../shared/shell'

/** Minimal fs surface — injected so tests run in-memory; node:fs in production. */
export interface ShellFs {
  exists(path: string): boolean
  readFile(path: string): string
  writeFile(path: string, text: string): void
  rename(from: string, to: string): void
  mkdirp(dir: string): void
}

export interface ShellStore {
  /** The document on disk, repaired; defaults when missing, unreadable or newer. */
  get(): ShellDocument
  /** Write `doc` (normalized) and return what was kept. A file of a newer
   *  version is left untouched and the call answers `doc` as normalized. */
  set(doc: unknown): ShellDocument
}

/** A document within `SHELL_LIMITS` serializes far below this; a larger file
 *  is not one this app wrote and reads as defaults without being parsed. */
export const SHELL_FILE_MAX_CHARS = 256 * 1024

export function createShellStore(deps: { fs: ShellFs; path: string; dir: string }): ShellStore {
  /** The parsed file, or undefined when it is missing or unreadable. */
  function readRaw(): unknown {
    if (!deps.fs.exists(deps.path)) return undefined
    try {
      const body = deps.fs.readFile(deps.path)
      if (body.length > SHELL_FILE_MAX_CHARS) {
        console.warn(`[shell] ${deps.path}: ${body.length} chars, over ${SHELL_FILE_MAX_CHARS}; reading defaults`)
        return undefined
      }
      return body.trim() === '' ? undefined : JSON.parse(body)
    } catch (e) {
      console.warn(`[shell] read ${deps.path}:`, e)
      return undefined
    }
  }

  return {
    get() {
      const raw = readRaw()
      return raw === undefined ? shellDocumentDefaults() : normalizeShellDocument(raw)
    },
    set(doc) {
      const next = normalizeShellDocument(doc)
      const onDisk = shellDocumentVersion(readRaw())
      if (onDisk !== null && onDisk > SHELL_DOCUMENT_VERSION) return next
      try {
        deps.fs.mkdirp(deps.dir)
        const tmp = deps.path + '.tmp'
        deps.fs.writeFile(tmp, JSON.stringify(next, null, 2))
        deps.fs.rename(tmp, deps.path)
      } catch (e) {
        console.warn(`[shell] write ${deps.path}:`, e)
      }
      return next
    },
  }
}
