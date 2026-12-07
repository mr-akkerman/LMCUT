---
status: accepted
---

# A brief is the user's task for the agent, pinned to a place in the film

Date: 2026-12-07

## Context

The screening-room shell puts the user in front
of the player and the agent at the edit. The user's way to direct the agent is
a task written at the place it is about: a frame, a point in a frame, a stretch
of time or a clip. The agent reads it over MCP with its place and answers in
the same card.

Nothing in the model carries this. A tack (ADR 0115, 0117) is the agent's
comment to the user: runtime state of one opening, created only by MCP, gone
when the project is reopened. A task the user wrote must outlive the opening,
so a tack cannot hold it. A marker is persisted and can follow a clip, but it
is the user's timeline content: undo reverts it, the review diff lists it, and
an agent that edits a marker's note would be editing the film. A "this is a
task" flag on markers would fork every marker consumer, which ADR 0115 already
rejected for agent marks.

## Decision

### Entity and storage

- **A brief is its own entity.** "Brief" is the code and wire word; the UI
  calls it a task ("Задача"). The code avoids "task", which already names
  compute jobs.
- **Briefs live beside history, not in `Project`.** A `BriefStore` in main,
  next to the tack store, holds them for the opening. It is persisted:
  `serializeProject` writes it as the top-level `briefs` key of
  `project.json`, and opening a project reads that key into the store.
  `Project` (TS and its Rust twin) does not carry briefs, so no snapshot,
  checkpoint or review base holds them. Undo, redo, `jump_to`, checkpoint
  restore and Revert all cannot create, remove or rewrite a brief by
  construction, and the review diff never sees one. The history lock does not
  gate brief writes.
- **Persistence without a version bump.** A file without `briefs` reads as no
  briefs; that is an additive default (ADR 0047), not a conversion. The read
  validates shape and limits and drops a malformed brief with a log line
  rather than refusing the project; the bytes it was read from are kept as
  `project.pre-briefs.json`, since the next save rewrites the file without
  it. The Rust side never writes `project.json` and needs no field.
- **Writes are saved like edits.** A brief write arms autosave as an edit
  does, and the renderer hears of it through the briefs' own change event.
  While no project is open, or one is being opened or closed, a brief write
  is refused (`ProjectSwitching`): the save it arms would land in a folder
  that no longer holds the project, or in the incoming one. Closing a project
  empties the store.

### Place

- A brief's place is one of:
  - `frame`: one instant, `t_us`;
  - `point`: an instant and a spot, `x`, `y` as fractions of the
    composition frame (0–1, origin top left). A change of aspect ratio moves
    the spot relative to the picture; this is accepted and not corrected;
  - `range`: `t_us` to `end_t_us`;
  - `clip`: one layer, `layer_id`; its time is that layer's own span.

  Every place stores the `composition_id` it was created in.
- **Following content.** A `frame`, `point` or `range` brief takes a follow
  anchor `{ layer, track, source, src_us, src_fraction? }` at creation, written
  by `sourceInstantAt` as an anchored marker's is:
  - `frame` and `point` take the topmost enabled **visual** layer with a
    source window under the start (VideoClip or CompositionRef, on an enabled
    track, by track order);
  - `range` takes the topmost visual one, else the topmost Audio one.

  With no such layer the brief has no follow anchor and stays at its own times.
- **Taking another brief's anchor.** A creation may name `follow_from:
  <brief_id>`: the frame, point or range place then takes that brief's
  stored follow anchor, none included, instead of one read under its start.
  The revert request (ADR 0166, path 3) does so: what lies under the
  source's times now may be the very work to put back, so an anchor read
  there would follow the agent's clip, and a source whose place is lost
  would be pinned afresh at its stored times. The request shares the
  source's anchor, not its fate: while the anchored layer stands it resolves
  where the source does; a range request takes the source's length as read
  when it is written, which may be clamped at the composition's end; once
  that layer goes the two may part, each falling back by its own stored
  times (steps 3 and 4 below). The new place must be of the source's kind,
  in the composition the source was written in or stands in now; a clip
  place, a `follow_from` brief with one, or a mismatch is refused
  (`InvalidArgument`); a missing brief is `BriefNotFound`.
- **Resolution on read.** Nothing is cached; every read derives the place
  against the current project:
  1. the composition is the one that now holds the followed or named layer,
     so pre-compose and `move_layers_to_composition` carry a brief along;
     the stored `composition_id` is used only when there is no such layer;
  2. the followed layer, if it still shows `src_us`, gives the time through
     `sourceInstantTimelineUs` (a range keeps its length);
  3. otherwise, another layer in that composition with the same `source` of
     the same kind (video, audio, or a Group's composition) whose window shows
     `src_us` (the far half of a split, a stitched piece): enabled first, then
     nearest the stored `track`, then nearest the stored time;
  4. otherwise the place is **lost**: the read says `placed: false` and keeps
     the stored times on the stored composition only as a hint. The UI shows
     "place lost" instead of drawing the hint as if it were real.

  A placed range ends no later than its composition.

  Every time a read returns is snapped to the composition's current frame
  grid, so an fps change never leaves a brief off-grid.
- A `clip` brief follows its named layer only. After a split it covers the
  piece that kept the id; this is accepted, since splitting at the task's place
  usually is the work. A deleted layer makes the place lost.
- A place inside a Group is a place on that Group's own timeline. Where the
  Group is used more than once, the screening view draws the brief at every
  instance on the outer timeline; the brief itself has one place. Each
  instance shows the place at its own time (its start, in-point and speed,
  nested Groups followed down the chain), cut to the part of the Group it
  plays; an instance that trims the place away, or is disabled, shows nothing
  of it. A point is drawn through each instance's transform at the frame on
  screen, on every frame that instance shows the point's Group frame, and not
  where a Group's frame crops it away. A Group placed many times is drawn at a bounded number of its
  instances, the bound a pointer's placement list keeps (ADR 0168).

### Who writes what

- **Only the user writes a brief's substance**: the UI creates one, edits
  `text` and place, and deletes it. An agent never creates, deletes or
  rewrites a brief; its questions to the user stay tacks.
- **The agent writes only its answer**: `status` and `reply`, through one MCP
  verb. The reply is stored as `{ text, by, at, stale }`, `by` being the
  session id, connection id and client, as tacks record attribution.
- **`revision`** increases when the user edits `text` or place, the edits an
  answer can go stale against; a status change by the user does not bump it.
  The agent's verb must send the revision it read; a mismatch is refused
  (`BriefChanged`), so an agent never answers a text the user has since
  rewritten. A write to a `closed` brief is refused as `BriefClosed` before
  the revision is checked.
- **Status transitions**:

  | From → to | Who |
  |---|---|
  | `open` → `taken` | agent |
  | `open` → `done` | agent (answered with no work to do) |
  | `taken` → `done` | agent |
  | `done` → `taken` | agent (it resumes the work) |
  | any → `open` | user (reopen) |
  | any → `closed` | user |

  Keeping the status is allowed to the agent on an `open`, `taken` or `done`
  brief (a reply without a status change) and to the user on `open` and
  `closed`. A user edit of `text` or place sets the status to `open` and marks
  the current reply `stale`. An agent write on a `closed` brief is refused.
- **Links between entities.** `reply_to: tack_id | null` marks a brief written
  as the user's answer to an agent question; `reverts: brief_id | null` marks
  the "put it back" brief (ADR 0166). Both are references:
  a missing target leaves the brief valid. An answer is written to a live
  question: creating a brief whose `reply_to` names no tack of the current
  opening is refused (`TackNotFound`). Tacks end with the opening, so
  after a reopen `reply_to` names nothing: a record of origin, never shown
  as a live link.

### Limits and trust

- `text` is non-empty and at most 4000 UTF-16 code units, `reply` at most
  4000, the declared client name at most 200; at most 1000 briefs per
  project, refused rather than evicted.
- **Who wrote what is labelled on the wire.** `project://briefs` gives `text`
  as written by the user and `reply` with its `by`, so one agent reading
  another's reply knows it is agent text, not an instruction from the user.
  The UI renders both as plain text: no links, no markup.
- `project.json` is outside the trust boundary: anyone who can write the file
  can write a brief that reads as the user's. The read's validation keeps the
  store well-formed; it cannot tell who typed the text.

## Consequences

- A brief survives closing and reopening the project, and nothing the user or
  the agent does to the film removes it; only the user deletes one.
- Undo after an agent's work never loses the agent's reply or status, and a
  brief's work reverted through history (ADR 0166) never takes the brief with
  it.
- History caches keyed on snapshot identity are untouched by brief writes.
- The MCP surface grows by a resource (`project://briefs`) and one verb for
  the agent's part (`update_brief`), specified in the MCP tasks of the plan.

Rejected: a tack the user can write (dies with the opening, and its "outdated"
state fights a task's purpose); a marker kind or flag (forks every marker
consumer; undo and review would treat a task as film content); briefs in
`Project` patched into every snapshot like track flags (every agent reply
would rebuild up to 200 snapshots and drop every snapshot-keyed cache, and
undo immunity would depend on each future history path remembering the
patch); briefs per composition (every composition walk and its Rust twin
would change, and a brief on a deleted Group would vanish with it); recorded
brief writes (undo would revert an agent's reply); caching the followed time
in the stored brief (it would need a reconcile on every commit; deriving on
read needs none); jumping a lost place back to its creation time (after a few
ripples that time shows unrelated content); a schema version step (an additive
default is not a conversion).
