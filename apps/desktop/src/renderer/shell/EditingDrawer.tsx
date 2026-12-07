// Editing's left drawer (ADR 0169): a rail of tabs, one per rarer panel, and
// the open tab's panel beside it. The rail stays when the drawer collapses, so
// every panel is one press away. Tab, open state and width persist in
// shell.json (`drawerModel.ts`); `EditingMode.tsx` places the two parts and
// the splitter between the panel and the preview.
//
// The panel root is the focus region of its kind (ADR 0041), so a shortcut
// scoped to the Media Pool works while it holds the keyboard.
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  Blend,
  Bookmark,
  Captions,
  Clapperboard,
  Film,
  ListOrdered,
  PanelLeftClose,
  PanelLeftOpen,
  SlidersVertical,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { AppIcon } from "@/components/AppIcon";
import { FOCUS_REGION_ATTR } from "../focus/focusRegion";
import {
  CaptionPanelBody,
  HistoryPanelBody,
  MarkerPanelBody,
  MediaPanelBody,
  PlayheadPanelBody,
  RoleMixerPanelBody,
  ShotsPanelBody,
  TransitionsPanelBody,
  type PanelBodyProps,
  type PanelContracts,
} from "../panels/PanelBodies";
import { panelTitleKey } from "./panelKinds";
import { DRAWER_TABS, type DrawerTab } from "./drawerModel";
import { setDrawer, useDrawer } from "./shellStore";

interface DrawerTabDef {
  icon: LucideIcon;
  Body: (props: PanelBodyProps) => ReactElement;
  /** False for a body that owns its scroller. */
  scrolls: boolean;
}

const TAB_DEFS: Readonly<Record<DrawerTab, DrawerTabDef>> = {
  media: { icon: Film, Body: MediaPanelBody, scrolls: false },
  transitions: { icon: Blend, Body: TransitionsPanelBody, scrolls: true },
  caption: { icon: Captions, Body: CaptionPanelBody, scrolls: true },
  marker: { icon: Bookmark, Body: MarkerPanelBody, scrolls: true },
  "role-mixer": { icon: SlidersVertical, Body: RoleMixerPanelBody, scrolls: true },
  shots: { icon: Clapperboard, Body: ShotsPanelBody, scrolls: true },
  playhead: { icon: ListOrdered, Body: PlayheadPanelBody, scrolls: true },
  history: { icon: Undo2, Body: HistoryPanelBody, scrolls: false },
};

const tabId = (tab: DrawerTab) => `editing-drawer-tab-${tab}`;
const PANEL_ID = "editing-drawer-panel";

/** The rail: the tabs as a vertical tablist, and the collapse toggle. A press
 *  on the open tab collapses the drawer; on any other tab, opens it there. */
export function DrawerRail() {
  const { t } = useTranslation();
  const { tab, open } = useDrawer();
  // Arrow keys walk the tabs (WAI-ARIA tabs pattern, automatic activation).
  // Stopped here so the window's arrow seeks do not also fire.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const at = DRAWER_TABS.indexOf(tab);
    const n = DRAWER_TABS.length;
    const next =
      event.key === "ArrowDown" ? DRAWER_TABS[(at + 1) % n]
      : event.key === "ArrowUp" ? DRAWER_TABS[(at - 1 + n) % n]
      : event.key === "Home" ? DRAWER_TABS[0]
      : event.key === "End" ? DRAWER_TABS[n - 1]
      : undefined;
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    setDrawer({ tab: next });
    document.getElementById(tabId(next))?.focus();
  };
  const toggleLabel = t(open ? "shell.drawer.collapse" : "shell.drawer.expand");
  return (
    <nav className="editing-drawer-rail" aria-label={t("shell.drawer.label")}>
      <div
        role="tablist"
        aria-orientation="vertical"
        aria-label={t("shell.drawer.label")}
        className="editing-drawer-tabs"
        onKeyDown={onKeyDown}
      >
        {DRAWER_TABS.map((id) => {
          const label = t(panelTitleKey(id));
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={tabId(id)}
              className="editing-drawer-tab"
              aria-label={label}
              title={label}
              aria-selected={tab === id}
              {...(open && tab === id ? { "aria-controls": PANEL_ID } : {})}
              tabIndex={tab === id ? 0 : -1}
              data-drawer-tab={id}
              onClick={() => setDrawer(open && tab === id ? { open: false } : { tab: id, open: true })}
            >
              <AppIcon icon={TAB_DEFS[id].icon} size="heading" aria-hidden />
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="editing-drawer-toggle"
        aria-label={toggleLabel}
        title={toggleLabel}
        aria-expanded={open}
        {...(open ? { "aria-controls": PANEL_ID } : {})}
        onClick={() => setDrawer({ open: !open })}
      >
        <AppIcon icon={open ? PanelLeftClose : PanelLeftOpen} size="heading" aria-hidden />
      </button>
    </nav>
  );
}

/** The open tab's panel. Only the open tab is mounted, so a body that polls
 *  or subscribes costs nothing while another tab shows. */
export function DrawerPanel({ contracts }: { contracts: PanelContracts }) {
  const { t } = useTranslation();
  const { tab } = useDrawer();
  const { Body, scrolls } = TAB_DEFS[tab];
  const body = <Body contracts={contracts} visible />;
  return (
    <section
      id={PANEL_ID}
      role="tabpanel"
      aria-labelledby={tabId(tab)}
      className="editing-zone editing-drawer-panel"
      data-testid="editing-drawer-panel"
      tabIndex={-1}
      {...{ [FOCUS_REGION_ATTR]: tab }}
    >
      <h2 className="editing-drawer-title">{t(panelTitleKey(tab))}</h2>
      <div className={scrolls ? "editing-drawer-body editing-zone-scroll" : "editing-drawer-body"}>{body}</div>
    </section>
  );
}
