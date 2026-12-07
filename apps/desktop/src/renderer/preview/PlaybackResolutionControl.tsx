import { Menu } from "@base-ui/react/menu";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AppIcon } from "@/components/AppIcon";
import { AppMenuPositioner } from "../components/PopupPositioner";
import { getCommand } from "../commands/registry";
import type { AppSettings } from "../ipc";
import { usePlaybackResolution } from "../settings/appSettingsStore";

/// The rungs in menu order, each with the absolute setter command it runs.
const RESOLUTION_RUNGS: readonly {
  value: AppSettings["playback_resolution"];
  command: string;
  labelKey: string;
}[] = [
  { value: "full", command: "setPlaybackResolutionFull", labelKey: "settings.playback_resolution_full" },
  { value: "half", command: "setPlaybackResolutionHalf", labelKey: "settings.playback_resolution_half" },
  { value: "quarter", command: "setPlaybackResolutionQuarter", labelKey: "settings.playback_resolution_quarter" },
];

/// The preview's decode resolution, on the transport it governs (ADR 0169).
/// A radio menu like the zoom readout above the canvas: the trigger names the
/// rung in force, and each item runs one of the three absolute setter commands,
/// so this menu, the palette, Settings and the cycle command all write the one
/// `playback_resolution` field.
export function PlaybackResolutionControl() {
  const { t } = useTranslation();
  const resolution = usePlaybackResolution();
  const label = t("settings.playback_resolution");
  const current = RESOLUTION_RUNGS.find((rung) => rung.value === resolution);
  return (
    <Menu.Root>
      <Menu.Trigger
        className="app-select preview-resolution-select"
        aria-label={label}
        title={label}
        data-testid="preview-resolution"
      >
        <span>{current ? t(current.labelKey) : resolution}</span>
        <span className="menu-chevron" aria-hidden="true">
          <AppIcon icon={ChevronDownIcon} size="caption" />
        </span>
      </Menu.Trigger>
      <Menu.Portal>
        <AppMenuPositioner align="end" sideOffset={4} className="app-popup-positioner">
          <Menu.Popup className="app-menu-list app-select-popup preview-select-popup">
            <Menu.RadioGroup value={resolution}>
              {RESOLUTION_RUNGS.map((rung) => (
                <Menu.RadioItem
                  key={rung.value}
                  value={rung.value}
                  label={t(rung.labelKey)}
                  closeOnClick
                  className="app-menu-item"
                  onClick={() => void getCommand(rung.command)?.run()}
                >
                  <span className="app-menu-item-check" aria-hidden="true">
                    <Menu.RadioItemIndicator>
                      <AppIcon icon={CheckIcon} size="body" />
                    </Menu.RadioItemIndicator>
                  </span>
                  <span className="app-menu-item-label">{t(rung.labelKey)}</span>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </AppMenuPositioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
