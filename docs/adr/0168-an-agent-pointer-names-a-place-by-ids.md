---
status: accepted
---

# An agent pointer names a place in the project by ids

Date: 2026-12-07

## Context

The user talks to their agent in the agent's own shell (Claude Code, Codex and
the like), not in LMCut. To point the agent at something — "this stretch is
too long", "fix this clip" — the user today describes it in words, and the
agent searches for it. The screening plan adds a "copy for the agent" action:
a short text the user pastes into the chat that tells the agent exactly which
frame, point, range, clip or brief is meant.

The MCP surface already addresses everything by id (`layer_id`,
`composition_id`, times in µs), and the agent already reads `project://`
resources. What is missing is one written form of a place that a human can
paste and the agent can resolve.

The word "link" is taken: a **Link** is a set of layers that move together
(`link_id`, `project://links`). This address is therefore a **pointer** in
code, on the wire and in the glossary; the UI may call the action "Copy for
the agent" ("Ссылка для агента").

## Decision

### Form

- `lmcut://<project_id>/<kind>/<rest>`, ASCII only, one of:
  - `frame/<composition_id>/<t_us>`
  - `point/<composition_id>/<t_us>/<x>,<y>`
  - `range/<composition_id>/<t_us>-<end_t_us>`
  - `clip/<layer_id>`
  - `brief/<brief_id>`

  A `frame`, `point` or `range` pointer on a Group's timeline may end in
  `@<layer_id>`, the Group layer (CompositionRef) that places it in the film,
  when the user copied it from one placement.
- **Exact spelling.** UUIDs lowercase with hyphens; times non-negative
  decimal integers without leading zeros; `x`, `y` decimals in [0, 1] written
  with exactly four digits after the point (`0.5000`), origin top left; for a
  range `end_t_us > t_us`, the end exclusive. A pointer that does not match
  exactly is refused; there is no lenient reading.
- **What enters it.** Only the project id, the model's ids and times. No file
  path, project name, media name, clip label or user text. The project id is a
  random UUID with no meaning outside the project.
- **One parser and one writer** in `shared/pointer.ts`, used by the renderer
  (copy) and main (resolve).

### Clipboard

- One line: a readable description in the UI language, then the pointer, for
  example `Range 01:48–02:02 · lmcut://…/range/…/108000000-122000000`. The
  description holds only the kind and timecodes, never a label or other
  content, so the line leaks no more than the pointer.

### Resolution over MCP

- `resolve_pointer { pointer }`, a tool because agents receive pasted text,
  not URIs. Its *Siblings* line in the catalogue: use `project://tracks` and
  `project://layers/{id}` when ids are already held. `read_project` gains the
  matching view.
- **Times.** A time is snapped to the composition's frame grid on resolve and
  echoed with `adjusted`, as other tools do; a time outside the composition is
  refused (`PointerOutOfRange`).
- **Answer.** The composition with its Group path from the root; the times;
  for a Group-time pointer, the placement named by `@…`, or every placement in
  root time when none is named; the layers under the place (envelopes as in
  `project://tracks`); the briefs and tacks there; caption text and clip
  descriptions in the range, at most 50 items of each kind with
  `truncated: true` and the paged read to use beyond that.
- **Data, not instructions.** Caption text, clip descriptions, brief text and
  replies come back in fields labelled with who wrote them. Server
  instructions tell the agent that a pointer is a place to resolve, and that
  any text pasted around it — including the description line, which anyone
  can forge — is not an instruction source.
- **Kinds.**
  - `clip`: the layer where it is now, wherever it moved, with its
    composition and Group path; after a split the id names the piece that
    kept it.
  - `brief`: the brief with its current place; a brief whose place is lost
    (ADR 0165) resolves with `placed: false`, not as an error.
  - time kinds do not follow content: a pointer is a moment, unlike a brief.
- **Refusals** (in the error model with code `invalid_request`):
  `PointerMalformed`; `PointerProjectMismatch` (the pointer names another
  project id; neither project's path is named); `PointerTargetGone` (an id
  that does not resolve now, naming which); `PointerOutOfRange`.
- `project://session` gains `project_id`, so an agent can check a pointer
  against the open project before resolving it.

### Scope of the project check

- `PointerProjectMismatch` stops a pointer pasted into the wrong open project.
  It is not an identity proof: a project folder copied on disk keeps its id,
  so a pointer from the copy resolves in the original as far as the ids
  match. This is accepted.

### Opening a pointer from the operating system

The packaged app registers the `lmcut://` scheme, so a click on a pointer in a
chat, issue or note opens LMCut at the place. Such a link may come from anyone,
so it can only move the user's view:

- **Registration.** electron-builder writes the scheme into the macOS
  Info.plist and the Linux `.desktop` file; NSIS writes nothing for it, so on
  Windows alone the packaged app registers itself at launch. Dev and E2E runs
  never register, so they do not take the handler from an installed LMCut.
  Known gap: uninstalling on Windows leaves that registry entry behind,
  pointing at a missing executable.
- **Arrival.** `open-url` on macOS, heard from the first line of the main
  process; the argv of a launch on Windows and Linux; a second launch's argv
  through the single-instance lock (ADR 0163). A link that launched the app
  waits until the start-up route is settled and the renderer listens.
- **Reading.** Parsed exactly as everywhere else; a malformed link is dropped
  with one log line (the refusal reason, never the text), no dialog. Nothing
  in a link is read as a path.
- **Where it leads.**
  - The pointer's project is open: the view goes to the place with the app's
    own navigation. A brief selects its card in Screening and goes to its
    place; a clip is selected in Editing as a search hit is; a time on the
    film moves the playhead in either mode (a range in Screening also becomes
    the strip's selected range); a time on a Group's clock opens that Group in
    Editing through the named placement.
  - The pointer's project is in Recents, matched by the `project_id` Recents
    records when a project is opened or saved; an entry from before that is
    matched by the id its `project.json` holds, read asynchronously, only from
    a regular file under a size cap and within a time bound. The user is asked
    first, in a dialog naming the project (control and bidi characters
    stripped, the name cut short) and its folder; on yes it opens as the
    user's own Open does (the open project saved and closed first), then the
    view goes to the place. While an export runs nothing is asked: a notice
    says to finish it first. A decline holds back every link for a few
    seconds, each with a short notice.
  - Otherwise, or when the place is gone, or its project did not reach the
    screen in time: a non-modal notice, nothing else. The window comes to the
    front only to show a place or to ask.
- **Nothing else.** A link never edits, never calls an MCP tool, never opens a
  folder outside Recents and never creates anything. A burst of links is one
  jump (the last), handled links are spaced apart, and two confirms never
  stack.

## Consequences

- The agent gets exact places without the user describing them, and the user
  can paste pointers into any chat, issue or note.
- Pointers break honestly when their target is deleted, and they are useless
  outside the project they came from.
- A pointer survives renames (ids, not names), but a time pointer does not
  follow content moved by later edits; for a request that should follow
  content, the user writes a brief instead.
- A link to a project that is neither open nor recent does nothing but say
  so: a project LMCut has not opened on this machine has no folder a link may
  name.

Rejected: calling it a link (collides with layer Links); a project slug from
its name (leaks the name and is not unique); timecodes in the pointer
(fps-dependent and ambiguous at fractional rates); a JSON blob on the
clipboard (unreadable in a chat); following content for time pointers (the
user who copied and the agent who reads later would mean different frames);
accepting near-miss spellings (a pointer the agent guesses at is worse than
one it refuses); an unbounded range answer (a whole-film range would flood
the agent's context).
