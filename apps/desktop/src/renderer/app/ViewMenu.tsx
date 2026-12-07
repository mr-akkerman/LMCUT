import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import {
  commandAvailable,
  commandRegistryVersion,
  getCommand,
  subscribeCommandRegistry,
} from "../commands/registry";
import { useAgentActivity } from "../agent/activityStore";
import { useShellMode } from "../shell/shellStore";
import { Menu, MenuHeading, MenuItem, MenuSeparator } from "../menu/Menu";
import {
  useDisplayMode,
  useFollowPlayheadEnabled,
  useMarkersVisible,
  useSafeAreaGuidesVisible,
} from "../settings/appSettingsStore";
import type { ActionId } from "../shortcuts/defs";

/// The View menu — the A/B Roll vs All Tracks track-display radio, the
/// follow-playhead, marker-display and safe-area toggles, the review overlay,
/// the preview's Fit and Hand tool, the two editing switches (clip snapping,
/// link override), and the two shell modes. Every checkmark here reads the
/// store behind the value, so it stays in sync however the value changed —
/// whether from `Shift+T` / `Shift+F` or the search palette. Panels have no
/// rows here: Editing's layout is fixed, and its drawer rail names every
/// rarer panel (ADR 0169).
///
/// Items with a command form dispatch through `getCommand(...).run()`: the
/// registry funnel logs one `Shortcut` row per dispatch, same as the chord
/// (commands/registry.ts).
export function ViewMenu() {
  const { t } = useTranslation();
  const mode = useDisplayMode();
  const followPlayhead = useFollowPlayheadEnabled();
  const markersVisible = useMarkersVisible();
  const safeAreaGuides = useSafeAreaGuidesVisible();
  const reviewOverlay = useAgentActivity((s) => s.reviewOverlay);
  return (
    <Menu label={t("menu.view", { defaultValue: "View" })}>
      <MenuHeading
        label={t("view.display_mode_heading", {
          defaultValue: "Track display",
        })}
      />
      {/* The four rows below set how Editing's timeline shows, so Screening
          greys them with the palette and the keys (`commandAvailable`). */}
      <CommandViewItem
        id="showAbRollTracks"
        actionId="toggleDisplayMode"
        label={t("view.display_ab_roll", {
          defaultValue: "A/B Roll",
        })}
        checked={mode === "AbRoll"}
      />
      <CommandViewItem
        id="showAllTracks"
        label={t("view.display_all_tracks", {
          defaultValue: "All Tracks",
        })}
        checked={mode === "AllTracks"}
      />
      <MenuSeparator />
      <CommandViewItem
        id="toggleFollowPlayhead"
        actionId="toggleFollowPlayhead"
        label={t("view.follow_playhead", {
          defaultValue: "Timeline auto-scroll",
        })}
        checked={followPlayhead}
      />
      {/* Directly below Timeline auto-scroll: both are "how my timeline is
          displayed". No `actionId`, so no accelerator to right-align — see
          `MENU_ONLY_COMMAND_IDS` in `commands/appCommands.ts` for why this
          toggle has no binding. */}
      <CommandViewItem
        id="toggleMarkersVisible"
        label={t("view.show_markers", { defaultValue: "Show markers" })}
        checked={markersVisible}
      />
      {/* Preview chrome rather than timeline display, so it sits below the two
          timeline toggles. Bindingless like the marker toggle — see
          `SELF_CONTAINED_COMMAND_IDS` in `commands/appCommands.ts`. */}
      <MenuItem
        label={t("view.show_safe_areas", { defaultValue: "Show safe areas" })}
        checked={safeAreaGuides}
        onSelect={() => void getCommand("toggleSafeAreaGuides")?.run()}
      />
      {/* The Review overlay (ADR 0115): agent review material painted on the
          timeline — the Review lane of tack chips, unreviewed changes on the
          clips (edges, removed-clip ghosts, Group badges). Runtime state of the agent
          panel's store, like the material it shows; no binding. Last of the
          display toggles: it shows agent material, not the user's project. */}
      <MenuItem
        label={t("view.review_overlay")}
        checked={reviewOverlay}
        onSelect={() => void getCommand("toggleReviewOverlay")?.run()}
      />
      {/* The preview's view, with its own chrome. Fit only: the two stepping
          commands read as an errand from a menu, and the toolbar's zoom
          readout is a menu of the scales already. Labelled from the command so
          the row, the palette and Settings → Keyboard cannot drift. */}
      <MenuItem
        actionId="previewZoomFit"
        label={t("actions.preview_zoom_fit")}
        onSelect={() => void getCommand("previewZoomFit")?.run()}
      />
      {/* The Hand pans the preview's view, so it sits with the preview's zoom.
          Its one menu home (ADR 0169): the transport row carries only
          Selection, Blade and Text. Checked while it is the armed tool. */}
      <CommandToggleItem
        id="selectHandTool"
        actionId="selectHandTool"
        label={t("actions.select_hand_tool")}
      />
      <MenuSeparator />
      {/* How an edit behaves rather than what the screen shows: the magnet and
          the link override, each a registry toggle that reports its own state.
          This menu and the palette are their home (ADR 0169). */}
      <CommandToggleItem id="toggleTailSnap" label={t("view.clip_snapping")} />
      <CommandToggleItem
        id="toggleLinkOverride"
        actionId="toggleLinkOverride"
        label={t("view.link_override")}
      />
      <MenuSeparator />
      {/* The header's mode switch as two rows (ADR 0169), checked on the mode
          shown and labelled as the switch names them; the two-way toggle
          stays in the palette and Settings → Keyboard. */}
      <CommandToggleItem
        id="goToScreening"
        actionId="goToScreening"
        label={t("shell.mode.screening")}
      />
      <CommandToggleItem
        id="goToEditing"
        actionId="goToEditing"
        label={t("shell.mode.editing")}
      />
      <MenuSeparator />
      {/* The zones' sizes, the drawer and a maximised zone back to their
          defaults (ADR 0169): the one layout recovery a fixed layout needs.
          The `resetLayout` command, so the palette reaches it too. */}
      <MenuItem
        label={t("actions.reset_layout")}
        onSelect={() => void getCommand("resetLayout")?.run()}
      />
    </Menu>
  );
}

/// A View row backed by a registry toggle whose check state the command itself
/// reports (`CommandDef.checked`), read in this row's own render the way
/// `CommandMenu`'s items read theirs: Base UI mounts the popup on open, so each
/// open re-reads the live value. Omitted while no provider registers the id, the
/// absent-id policy of the spec-driven menus.
function CommandToggleItem({
  id,
  label,
  actionId,
}: {
  id: string;
  label: string;
  actionId?: ActionId;
}) {
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const screening = useShellMode() === "screening";
  const command = getCommand(id);
  if (!command) return null;
  // Greyed in Screening when the command's flag says so, `CommandMenu`'s rule
  // (`commandAvailable`): what Screening does not do is edit the project, use
  // an Editing tool or change how an edit behaves (ADR 0169 § Keyboard).
  return (
    <MenuItem
      label={label}
      checked={command.checked?.() ?? false}
      disabled={!commandAvailable(command, screening)}
      {...(actionId ? { actionId } : {})}
      onSelect={() => {
        if (commandAvailable(command, screening)) void command.run();
      }}
    />
  );
}

/// A View row whose check state is a setting the menu reads itself, run
/// through a registry command and greyed by the same `commandAvailable` rule as
/// `CommandToggleItem`. Kept while no provider registers the id, as a no-op:
/// the row names a setting that exists whether or not its command does.
function CommandViewItem({
  id,
  label,
  checked,
  actionId,
}: {
  id: string;
  label: string;
  checked: boolean;
  actionId?: ActionId;
}) {
  useSyncExternalStore(subscribeCommandRegistry, commandRegistryVersion);
  const screening = useShellMode() === "screening";
  const command = getCommand(id);
  const available = command !== undefined && commandAvailable(command, screening);
  return (
    <MenuItem
      label={label}
      checked={checked}
      disabled={command !== undefined && !available}
      {...(actionId ? { actionId } : {})}
      onSelect={() => {
        if (available) void command.run();
      }}
    />
  );
}
