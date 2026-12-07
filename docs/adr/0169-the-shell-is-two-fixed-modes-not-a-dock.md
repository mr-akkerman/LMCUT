---
status: accepted
---

# The shell is two fixed modes, screening and editing, not a dock

Date: 2026-12-07

## Context

The editor is a Dockview workspace of 14 Panel kinds (`renderer/workspace/`)
with named profiles in the app-level `<userData>/workspaces.json`, a Quick
Actions strip, and a separate Agent Mode (`renderer/agent/AgentMode.tsx`) that
replaces the whole layout with a preview, a mini timeline and the Agent panel.
`docs/ui-structure.md` §9 lists the same actions reachable from four or five
places each: Quick Actions, menus, context menus, the palette and Panels.

The screening plan reorganises the product
around the user directing their own agent: the user watches, writes briefs at
places (ADR 0165), reviews the agent's work per brief (ADR 0166), sees where
the agent is (ADR 0167) and hands it pointers (ADR 0168). That work needs a
home screen built for watching and reviewing, and an editing screen where
every action has one obvious place. A dock where every Panel can go anywhere
serves neither: it is the main source of duplicate entry points, and the
layout it produces is different on every machine, so no screen can be designed
for.

## Decision

### Two modes in one frame

- **The shell has two modes**, switched from the header, from View and by
  shortcuts from the shortcut registry: one key per mode and a toggle:
  - **Screening** («Просмотр»): the header; the player with the film's
    timecode under it; a lane strip under it (ruler, markers, briefs, a
    compressed edit row, the changes row, the user's and the agent's
    playheads); a right column with tabs Briefs (brief cards, the
    agent's questions as tacks, review buttons), Versions (checkpoints, as a
    list only: a checkpoint has no place in film time, so the lane strip
    draws none) and Activity (the agent activity log with its Errors filter).
  - **Editing** («Монтаж»): the header; preview top left; a slide-in inspector
    on the right that shows only with a selection; a transport row with the
    tools and the palette; the timeline at the bottom with the briefs row,
    under a header strip holding the composition tabs and, while something is
    selected, the selection bar; a left drawer for the rarer panels; the
    status bar.
- **One App frame.** Both modes render inside the same frame, which owns the
  header, the menu bar, the palette and every dialog (export, settings,
  checkpoint prompts, update). A dialog opened in one mode shows in either;
  nothing waits unseen for a mode to mount it.
- **One player surface.** Only the active mode's player or preview is
  mounted, so there is still one decode session and one preview (ADR 0053).
  The playhead store is shared; switching modes pauses playback and keeps the
  playhead.
- **Fixed layouts with collapsible zones.** Each mode is one layout owned by
  code. The user resizes zones along their splitters and collapses or expands
  them, and View ▸ Reset layout (the `resetLayout` command, also in the
  palette) restores the defaults and gives back a maximised zone; nothing
  else moves. There are no tabs to drag, no floating groups and no profiles.
- **Mode is app-level UI state**, one value owned by the shell. It never
  enters the project, its undo or MCP.
- **The agent never switches the mode.** Both modes show the agent pill and
  presence (ADR 0167), and the pill offers a button to Screening. A mode
  switch takes the user's view away, which ADR 0167 already refuses for
  scrolling.

### What each mode shows

- **Screening's player and lanes show the root composition**, always: it is
  the film the user reviews. The preview target choice (follow focus or a
  fixed composition, ADR 0053) applies to Editing only. A brief, open tack
  or change inside a Group is drawn at the Group's instances (ADR 0165, ADR
  0167): a lane mark per instance, and on the player a point's pin per
  instance on screen, placed through that instance's transform. A press on
  one instance's lane mark selects the item and seeks to that instance.
- **Markers and timecode in Screening.** The lane strip draws the root's
  markers in a row under the ruler, read-only: a press or a double-click on
  one seeks to it, and moving, renaming or removing a marker stays in
  Editing. The row shows them whatever Editing's "show markers" toggle says:
  that toggle sets how Editing's timeline shows, and Screening has no other
  view of markers. Under the player, the playhead's timecode and the film's
  length, on the root's frame grid and in the Editing transport's format.
- **Locate in Screening seeks the player and highlights the lane**; it never
  changes mode. A brief card and a row of Activity ▸ Tacks, Activity ▸
  Changes or the Activity list itself also offer "Open in Editing", which
  switches only when the user presses it, and takes the item's place with
  it: Editing opens the composition the place
  stands on — a Group's own timeline, entered through the instance that
  shows the place and that the player is in, else through the first
  instance that shows it, every level of a nested Group included — seeks to
  the place there, and selects the clip a clip brief or a change names. A
  change, its Group entered that way, goes where Editing's Locate takes it.
  A tack opens at its start on its composition, the clip it follows selected
  there. An Activity row opens what the call touched (its `affected`): the
  first clip still in the project, selected, else the first composition
  still in it, at its start; a call that touched only tracks, markers, media
  or transitions offers the action greyed, and its edits are listed with
  their places in Changes. A brief whose place is lost, a tack whose
  composition is gone, or a change or call with nothing left in the project
  offers the action greyed with the reason; a place gone between the render
  and the press moves nothing, the mode included (a navigation refused after
  the switch puts the mode back), and the card or the row says so. The navigation is the user's choice of where Editing looks, so
  the session's stored opening position does not replace it when Editing
  comes up.
- **Work outside any brief** — a session that serves no brief, the user's own
  changes, tacks from such a session — is listed in the Briefs tab under a
  "No brief" group, with Show mine and Convert to marker kept there. ADR 0166
  still governs what Approve and Revert do for it.
- **The agent pill's popover** holds what the Agent panel header holds today:
  MCP status, URL and clients, the connection settings, Unlock undo, End
  session and the operation count.
- **Status in Screening.** The header carries a compact status area: error
  and running-job badges and the Logs toggle, System status, the background
  work pill (derivatives, compute) and the update indicator. The unreviewed
  count opens Screening's Briefs tab, from either mode.
- **Keyboard.** Global in both modes: transport and seeking, undo and redo,
  save, export, the palette, the mode keys and "new brief". Actions that
  edit the timeline (tools, blade, markers, import, selection edits) are
  inert in Screening: a scoped action because its zones are Editing's, an
  unscoped one through `ActionDef.screening`. The In/Out keys (I, O, Clear)
  stay live with Screening's own subject, the lane strip's range a new brief
  takes; the timeline's in/out points are untouched there. Copy range for
  the agent follows them: in Screening it names the lane strip's range and
  is greyed with none dragged.
- **Screening does not edit the project.** Every path to an edit obeys the
  keyboard's rule: the Edit and Insert menus and the palette list such a
  command greyed and do not run it, the native menu leaves it out, and the
  player mounts no canvas tool (gizmo, crop, Text, Hand) and no frame menu;
  its clicks only anchor a brief. A command with no shortcut states its
  answer in `CommandDef.screening`; the menus and the palette read both
  through `commandAvailable`. Undo and redo stay global, so a change made in
  Editing or by the agent can be taken back from Screening. Briefs, review
  (Approve, revert) and checkpoints are Screening's own work and stay there.
  The View rows that set how Editing's timeline shows (track display,
  auto-scroll, markers) are greyed there too, as is copying a pointer to
  Editing's clip selection. Two exceptions stay live: Convert to marker in
  Activity ▸ Tacks, which turns the agent's tack into an ordinary, undoable
  marker, and Settings, except the Project page's Canvas and Duration, the
  root's setup with no undo, which Screening shows read-only and Editing
  changes. "Open in Editing" is navigation, not an edit: it is offered in
  Screening, and the selection it makes is Editing's.

### Where today's pieces go

| Today | After |
|---|---|
| Preview Panel | Screening player; Editing preview zone |
| Timeline Panels, one per composition (ADR 0053) | Editing timeline zone: one tab per composition, one shown at a time; the tab menu keeps "switch anchor"; clips cross compositions through *Move to… ›* |
| MiniTimeline (Agent Mode) | Screening lane strip |
| Attribute + Effect Panels | one Editing inspector: Frame (with Crop), Time, Effects |
| Media Pool, Transitions, Caption, Marker, Role mixer, Shots, Playhead, History | Editing left drawer, one tab each; on first run the drawer is open on Media with Transitions as the next tab, so Transitions stays in sight (#16) |
| Agent Panel: Activity / Tacks / Changes | Screening right column: Activity tab; tacks and changes inside brief cards, the "No brief" group and lanes; header controls in the pill popover |
| Quick Actions: tools | transport row: Selection, Blade, Text; Hand stays on its shortcut and in the View menu |
| Quick Actions: Split, Ripple delete, Link, Group | the selection bar (task 6.2): icon buttons in a fixed slot at the right of the timeline's header strip, shown while something is selected, never over the ruler, a lane or a track row, the ones without room in its "…" menu; also the Edit menu, the clip's context menu and their shortcuts |
| Quick Actions: Ungroup | the Edit menu, the clip's context menu and its shortcut |
| Quick Actions: In, Out, Clear range, Add marker | the Edit menu, the ruler's context menu and their shortcuts |
| Agent Panel's Locate (its editor variant) | Screening's "Open in Editing" on a brief card, a tack row, an Activity row and a change row |
| Quick Actions: toggles (track mode, markers, snapping, follow, safe areas, link override, review overlay) | the View menu and the palette |
| Quick Actions: crop, playback resolution | the inspector's Frame section; the preview's transport |
| Agent Mode | Screening |
| View ▸ Panels, View ▸ Workspaces, the workspace name dialog | gone; View ▸ Reset layout |
| Status bar | Editing; its items also in Screening's header status area |
| Menu bar | in both modes, with the §9 duplicates removed |

The MiniTimeline and Agent Mode rows are not one-for-one: Screening, as it
stands, lacks what Agent Mode had in these respects.

- Opening a composition other than the root, a Group's included: the player
  holds the root, and "Open in Editing" on a card or a change row opens it
  in Editing.
- A resizable right column — by design: Screening's layout is fixed.

Screening's lane strip and right column are linked as Agent Mode's were. The
Briefs row draws every open tack, each kind in its own look, a question in
the agent's hue. A mark and its card or row share hover (the keyboard focus
counts as one) and selection both ways, through the brief selection store
and the review focus, and one item is selected at a time: a brief, or a
tack or change. A double-click on a mark seeks to it and selects it.

Every action keeps exactly one home in a mode, reachable also from the
palette; context menus offer only actions on what was clicked. Checkpoints
show in Editing's History tab and in Screening's Versions tab: one list, two
modes.

### Persistence

- **Zone geometry** (sizes, collapsed flags, the left drawer's tab, the last
  mode) lives in a new app-level `<userData>/shell.json`, versioned and
  written atomically like `workspaces.json` today. It holds no composition id.
  A missing, unreadable or newer-version file reads as defaults. A first
  launch opens in Editing, because a new project has nothing to screen until
  media is imported and cut; every later launch opens in the mode last used.
- **Timeline intent stays in the project's `view.json`** (ADR 0053),
  unchanged. The root's tab is always present; with no dock there is no
  layout snapshot to decide it.
- **`workspaces.json` is no longer read or written once the dock is removed,
  and it is not deleted.** Profiles describe Dock arrangements that have no
  meaning in a fixed layout, so nothing is migrated; leaving the file lets an
  older build still find its profiles. Its store, types, IPC and the workspace
  persistence hook are removed with the dock.
- Layout themes (`shared/layout-theme.ts`) stay: they scale type and widths,
  which the fixed layouts still use, and they set each zone's minimum size.

### Keyboard focus

- A focus region becomes a **shell zone** instead of a dock Panel: the zone
  root keeps `tabIndex={-1}` and `data-focus-region`, and `ActionDef.scope`
  keeps its strict rule. Region kinds are the zones (player, lanes, preview,
  timeline, inspector, drawer tabs, briefs, activity). Ctrl+Shift+. and
  Ctrl+Shift+, cycle zones; the maximise key fills Editing with the zone under
  the pointer, else the focused one, and it, Esc or View ▸ Reset layout
  restores it.

### Order of the change

- **5.1** adds the header, the shared frame and Screening. The mode state
  has one owner from then on: Agent Mode becomes a third value of it until
  5.10, and the palette's `enterAgentMode` (renamed `goToScreening` in 5.14) and
  `AGENT_VIEW_EVENT` keep entering Agent Mode as today, so existing
  behaviour and its tests hold. Editing is today's dock.
- **5.10** removes Agent Mode and MiniTimeline, and with them the automatic
  entry: the `AGENT_VIEW_EVENT` sender (`main/agent/activity.ts`,
  `main/state/ts-actor-host.ts`), its listener (`renderer/agent/activityStore.ts`)
  and the tests that assert it (`e2e/electron/agent-panel.spec.ts`, the
  view-event cases in `main/agent/activity.test.ts` and
  `main/state/__tests__/agent-session-end.test.ts`), listed in PROGRESS as
  that task's permission requires. It also rewrites ADR 0167's mention of the
  agent view's mini timeline.
- **6.7** removes Dockview, Quick Actions, the Effect Panel, workspace
  profiles and the Workspaces menu in one change, and rewrites ADR 0041
  (regions are zones) and ADR 0053 (the timeline zone's tab strip replaces
  Dock tabbing; geometry moves to `shell.json`), as the ADR rule asks for a
  changed decision.

## Consequences

- Every machine shows the same screen, so the screens, their empty states and
  their e2e tests can be designed for one layout.
- Users lose custom arrangements and saved profiles; a user who kept several
  profiles has none after the upgrade. Accepted: the two modes are the
  arrangements, and their zones collapse and resize.
- Removed with the dock, and not coming back: two timelines side by side,
  and with them dragging a clip from one timeline to another (*Move to… ›*
  is the way across); closing the preview (Editing's preview zone stays: it
  resizes along its splitter, and the maximise key fills Editing with the
  timeline). Accepted for one predictable screen.
- A preview on a second monitor is no longer possible; that is a separate,
  later decision (a detached player window), not a reason to keep the dock.
- Dockview leaves the dependency tree, with its CSS and adapter.

Rejected: keeping the dock and adding Screening as one more profile (the
duplicates and per-machine layouts stay, and Screening would be one
arrangement a user can break); migrating profiles to zone sizes (a free dock
layout has no faithful mapping onto fixed zones); deleting `workspaces.json`
(destroys data an older build reads, for no gain); auto-switching to Screening
when the agent starts (takes the user's view away mid-edit); per-project
mode (the same user switching projects should not find the shell moved);
keeping Agent Mode beside Screening (two screens for one job); a player
mounted in both modes (two decode sessions, rejected in ADR 0053); Screening
following the Editing preview target (the film under review would change with
whatever Group the user last edited); a composition id in `shell.json`
(another project's ids, as ADR 0053 rejects for `workspaces.json`).
