---
status: accepted
---

# A timeline tab is one composition

Date: 2026-09-17

## Context

Entering a Group swapped the timeline, inspector and preview together, so the
film left the screen exactly when an editor needed to see what the Group did to
it. The pieces for a better answer existed: the Compositor already renders a
Group into its own texture inside the root, and
`renderer/render/compositionWalk.ts` already maps a composition's `t = 0` into
root time. A second constraint bounds the design: each preview costs a decode
session, a GPU texture budget and a share of the playback lease budget, already
the binding limit on preview performance.

## Decision

1. **A timeline tab is one composition.** Editing's timeline zone (ADR 0169)
   holds one tab per open composition, at most one per composition; the root's
   tab is always there and never closes, Group tabs follow in the order they
   were opened. The zone shows one composition at a time, the focused tab's;
   there is no second timeline beside it, so a clip crosses to another
   composition through *Move to… ›*. The tab strip is the left of the zone's
   header strip, its right the selection bar (ADR 0169); a tab's menu opens
   on a right-click or on ContextMenu / Shift+F10 with the tab focused.
2. **One playhead, in root time.** `playheadStore` holds one moment on the
   root's clock; each timeline projects it through its entry path, and a scrub
   in any timeline reverse-projects into the same store. A Group not on screen
   at that moment draws no playhead. The playback engine still reads one
   number.
3. **One preview that names its target**: follow focus (default) or a fixed
   composition, which need not have a tab open. The choice is Editing's;
   Screening's player always shows the root (ADR 0169). Export always renders
   the root.
4. **The editing target is passed, not read.** A creation op takes its
   composition from the timeline that caused it; the `ipc/compositionScoped.ts`
   wrappers require the argument.
5. **Each tab anchors one `CompositionRef` instance**, because local-to-root
   projection is ambiguous when a composition is placed more than once. Opened
   by id, a tab takes the shortest path from the root; the anchor is
   switchable from the tab's menu (*Switch instance*, offered only where the
   Group is placed more than once). The tab's tooltip prints the route it was
   opened along.
6. **Geometry and intent persist apart.** Zone geometry is app-level
   (`<userData>/shell.json`) and spans every project, so composition ids never
   enter it. Open tabs, the preview target and each tab's zoom, scroll and
   anchor live in the project's `view.json`.
7. **Open tabs are derived**: `view.json`'s intent intersected with the
   compositions the summary carries. Undoing a pre-compose closes its tab; redo
   brings it back with its zoom and anchor.

## Consequences

- No breadcrumb: leaving a Group is closing or switching a tab.
- Every playhead reader (ruler, timecode, snapping, keyframe placement, range,
  follow-playhead) states whether it reads root time or a projection.
- `scope: "timeline"` resolves to the timeline zone's focused composition.
- A clip crosses compositions through `move_layers_to_composition`
  (features.md § Groups), reached from the clip menu's *Move to… ›*, not by a
  drag: only one timeline is on screen.

Rejected: multiple preview zones (decode/GPU/lease budget); focus-only preview
(cannot watch the film while editing a Group); a playhead per composition (two
authoritative times need a tie-break); a frozen root frame as context (a Group
edit is usually an animation); composition ids in the app-level layout file
(another project's ids); one timeline per composition placed freely in a dock
(per-machine layouts and duplicate entry points, ADR 0169).
