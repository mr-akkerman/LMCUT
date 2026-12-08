import { open as openDialog } from "@/bridge/dialog";
import { documentDir } from "@/bridge/path";
import type { TFunction } from "i18next";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";

import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  type Locale,
} from "../i18n";
import { setLocale } from "../settings/appSettingsStore";
import { useNativeMenu } from "../menu/nativeMenu";
import {
  useShortcuts,
  type HandlerMap,
  type OverrideMap,
} from "../shortcuts/useShortcuts";
import { wireDecodeComponent } from "../settings/decodeComponentStore";
import { SettingsPanel } from "../settings/SettingsPanel";
import { AppDialog } from "../components/AppDialog";
import { AppInput } from "../components/AppInput";
import { AppNumberField } from "../components/AppNumberField";
import { WindowControls } from "../components/WindowControls";
import { DiagnosticReport } from '../app/DiagnosticReport';
import { UpdateButton } from '../app/UpdateButton';
import { Button } from "@/components/ui/button";
import {
  ChevronDownIcon,
  BugIcon,
  ClapperboardIcon,
  SearchIcon,
  ChevronUpIcon,
  FolderIcon,
  FolderOpenIcon,
  GlobeIcon,
  PlusIcon,
  SettingsIcon,
  XIcon,
} from "lucide-react";
import {
  keybindingsGet,
  projectNewWorkspace,
  projectOpen,
  recentsLastNewProjectParent,
  recentsList,
  recentsRemove,
  type KeybindingsMap,
  type RecentEntry,
} from "../ipc";
import {
  DEFAULT_CANVAS,
  FPS_OPTIONS,
  canvasSizeError,
  formatFps,
  fpsLabel,
  resolutionLabel,
} from "./canvasPresets";
import { validateProjectName } from "../../shared/newProject";
import {
  cleanIpcDetail,
  describeCreateError,
  describeOpenError,
  isDeadRecentError,
} from "./openError";
import { AppIcon } from "@/components/AppIcon";
import { onProjectFolderDropped } from "@/bridge/startup";
import { isMac } from "../platform";
import {
  CANVAS_FORMATS,
  SHORT_SIDES,
  canvasSize,
  matchCanvas,
  shortSideLabel,
  type CanvasFormatId,
  type ShortSide,
} from "./canvasFormats";

interface Props {
  /// Called once the user has successfully picked or created a workspace.
  /// The host (`main.tsx`) flips the rendered tree to `<App />`.
  onWorkspaceReady: () => void;
}

/// Top-level entry surface per workspace-redesign Q7. Every editor session
/// starts here; the user must pick Create / Open / Recent to advance into
/// the editor.
export function StartupScreen({ onWorkspaceReady }: Props) {
  const { t, i18n } = useTranslation();
  const [recents, setRecents] = useState<RecentEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [keybindings, setKeybindings] = useState<KeybindingsMap>({});
  const [recentsExpanded, setRecentsExpanded] = useState(readRecentsExpanded);
  const [recentQuery, setRecentQuery] = useState("");
  const [newProjectFormat, setNewProjectFormat] = useState<CanvasFormatId | "custom" | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const toggleRecentsExpanded = useCallback(() => {
    const next = !recentsExpanded;
    setRecentsExpanded(next);
    writeRecentsExpanded(next);
  }, [recentsExpanded]);

  // Settings is the only catalogued action this screen can run — there is no
  // project yet to save or export — so it is the only one it dispatches and the
  // only one it projects into the macOS App menu (the editor projects File as
  // well). Both, because Cmd+, must work before any project exists: the
  // dispatcher serves every platform, the menu adds the Mac convention.
  // `keybindings` is a Record<string, string[]> from main; the cast narrows it
  // to the catalogue's ids, exactly as App.tsx does.
  const settingsHandlers = useMemo<HandlerMap>(
    () => ({ openSettings: () => setSettingsOpen(true) }),
    [],
  );
  const settingsOverrides = keybindings as OverrideMap;
  useShortcuts({ handlers: settingsHandlers, overrides: settingsOverrides });
  useNativeMenu({ handlers: settingsHandlers, overrides: settingsOverrides });

  // A first-launch user on a foreign locale needs a way to switch *before*
  // they can read any of the buttons. Mirrors the editor's header toggle.
  const cycleLocale = useCallback(() => {
    const current = i18n.language as Locale;
    const idx = SUPPORTED_LOCALES.indexOf(current);
    const next =
      SUPPORTED_LOCALES[(idx + 1) % SUPPORTED_LOCALES.length] ?? "en-US";
    // Persists to app_settings.json AND switches i18next (see setLocale).
    setLocale(next);
  }, [i18n]);

  const refreshRecents = useCallback(async () => {
    try {
      setRecents(await recentsList());
    } catch (e) {
      // Reading the list has no refusal vocabulary of its own — a failure here
      // is the store's fs or JSON, which stays English (see cleanIpcDetail).
      setError(t("startup.recents_load_failed", { detail: cleanIpcDetail(e) }));
    }
  }, [t]);

  useEffect(() => {
    void refreshRecents();
  }, [refreshRecents]);

  // Effective bindings are needed before the Settings dialog is ever opened:
  // this screen dispatches Cmd+, itself and projects that chord into the macOS
  // App menu. Reading them only alongside the dialog (below) would show — and
  // on macOS bind — the catalogue default to a user who had rebound it.
  useEffect(() => {
    keybindingsGet()
      .then(setKeybindings)
      .catch(() => {});
  }, []);

  // App preferences are wired at the renderer root. Load dialog-only services
  // here and refresh shortcuts in case another window changed them.
  useEffect(() => {
    if (!settingsOpen) return;
    void wireDecodeComponent();
    keybindingsGet()
      .then(setKeybindings)
      .catch(() => {});
  }, [settingsOpen]);

  const runProtected = useCallback(
    async (
      action: () => Promise<void>,
      formatError?: (err: unknown) => string,
    ) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        await action();
      } catch (e) {
        setError(formatError ? formatError(e) : String(e));
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  const openWorkspaceFolder = useCallback(async () => {
    const picked = await openDialog({
      title: t("startup.open_dialog_title"),
      directory: true,
      multiple: false,
    });
    if (typeof picked !== "string") return;
    await runProtected(
      async () => {
        await projectOpen(picked);
        onWorkspaceReady();
      },
      (e) => describeOpenError(e, picked, t),
    );
  }, [t, runProtected, onWorkspaceReady]);

  const openRecent = useCallback(
    async (entry: RecentEntry) => {
      await runProtected(
        async () => {
          try {
            await projectOpen(entry.path);
            onWorkspaceReady();
          } catch (e) {
            // Folder was moved/deleted (PROJECT_FOLDER_MISSING) or stopped
            // being a project (NOT_PROJECT_FOLDER). Either way the entry is
            // permanently dead — drop it so the list doesn't keep offering
            // it. Transient errors keep the entry for a retry.
            if (isDeadRecentError(e)) {
              await recentsRemove(entry.path).catch(() => {});
              await refreshRecents();
            }
            throw e;
          }
        },
        (e) => describeOpenError(e, entry.path, t),
      );
    },
    [t, runProtected, onWorkspaceReady, refreshRecents],
  );

  const shownRecents = useMemo(() => {
    if (recents === null) return [];
    // The query filters only while its field is on screen: removing recents
    // down to the collapsed count hides the field, and with it the filter.
    const q = recents.length > COLLAPSED_RECENT_COUNT ? recentQuery.trim().toLowerCase() : "";
    if (q) {
      return recents.filter(
        (r) => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q),
      );
    }
    return recentsExpanded ? recents : recents.slice(0, COLLAPSED_RECENT_COUNT);
  }, [recents, recentQuery, recentsExpanded]);
  const canSearchRecents = recents !== null && recents.length > COLLAPSED_RECENT_COUNT;

  const startNewProject = useCallback((format: CanvasFormatId | "custom" | null) => {
    setNewProjectFormat(format);
    setNewProjectOpen(true);
  }, []);

  // The screen's two actions on the platform's own chords. Only while nothing
  // sits on top of it: a dialog owns the keyboard. Some dialogs (Update) keep
  // their open state to themselves, so the DOM is asked as well. Matched by
  // physical key, so the chords work on any keyboard layout.
  const overlayOpen = newProjectOpen || settingsOpen || reportOpen;
  useEffect(() => {
    if (overlayOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey || e.shiftKey || e.repeat || busy) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (e.code === "KeyN") {
        e.preventDefault();
        startNewProject(null);
      } else if (e.code === "KeyO") {
        e.preventDefault();
        void openWorkspaceFolder();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlayOpen, busy, startNewProject, openWorkspaceFolder]);

  // A project folder dropped anywhere on the screen opens like Open project….
  const openDroppedFolder = useCallback(
    async (dropped: string) => {
      setDropActive(false);
      // A dropped project.json stands for the folder that holds it.
      const picked = /[\\/]project\.json$/i.test(dropped)
        ? dropped.replace(/[\\/]project\.json$/i, "")
        : dropped;
      await runProtected(
        async () => {
          await projectOpen(picked);
          onWorkspaceReady();
        },
        (e) => describeOpenError(e, picked, t),
      );
    },
    [runProtected, onWorkspaceReady, t],
  );
  // A dialog on top owns the screen: a drop under it opens nothing.
  useEffect(
    () => (overlayOpen ? undefined : onProjectFolderDropped((p) => void openDroppedFolder(p))),
    [overlayOpen, openDroppedFolder],
  );
  const dragDepth = useRef(0);
  // A drag that leaves through the window's drag region may skip dragleave;
  // the drag's end always arrives, so it clears the overlay.
  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setDropActive(false);
    };
    window.addEventListener("dragend", reset);
    window.addEventListener("drop", reset);
    return () => {
      window.removeEventListener("dragend", reset);
      window.removeEventListener("drop", reset);
    };
  }, []);
  const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");

  return (
    <div
      className="startup-screen"
      onDragEnter={(e) => {
        if (!isFileDrag(e) || overlayOpen) return;
        dragDepth.current += 1;
        setDropActive(true);
      }}
      onDragLeave={(e) => {
        if (!isFileDrag(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropActive(false);
      }}
      onDrop={() => {
        dragDepth.current = 0;
        setDropActive(false);
      }}
    >
      {/* Frameless window: the startup screen has no app header, so a
          slim strip along the top carries the drag region + caption
          buttons. */}
      <div className="startup-titlebar" data-drag-region>
        {/* Top-left app-level affordances: settings apply below-project
            scope, so they're reachable before a workspace exists. The
            locale toggle + caption buttons stay on the right. */}
        <div className="startup-titlebar-actions">
          <button
            type="button"
            className="startup-settings-toggle"
            onClick={() => setSettingsOpen(true)}
            title={t("settings.heading")}
            aria-label={t("settings.heading")}
          >
            <AppIcon icon={SettingsIcon} size="heading" strokeWidth={1.5} aria-hidden />
          </button>
          <button type="button" className="startup-report-toggle"
            onClick={() => setReportOpen(true)} title={t('help.report_issue')} aria-label={t('help.report_issue')}>
            <AppIcon icon={BugIcon} size="heading" strokeWidth={1.5} aria-hidden />
          </button>
          <UpdateButton />
        </div>
        {/* The shell header's brand (AppMenuBar's .app-brand), centred in the
            strip because the strip's left edge belongs to the actions above.
            Decorative: the <h1> below names the product. */}
        <span className="startup-titlebar-brand" aria-hidden="true" data-drag-region>
          <img
            className="app-header-logo"
            src="./icons/icon.svg"
            alt=""
            width={18}
            height={18}
            data-drag-region
          />
          <span className="startup-titlebar-wordmark" data-drag-region>
            {t("app.title")}
          </span>
        </span>
        <button
          type="button"
          className="startup-locale-toggle"
          onClick={cycleLocale}
          title={t("language.switch_label")}
          aria-label={t("language.switch_label")}
        >
          <AppIcon icon={GlobeIcon} className="globe-icon" size="title" aria-hidden />
          <span className="locale-toggle-label">
            {LOCALE_LABELS[(i18n.resolvedLanguage ?? "en-US") as Locale] ??
              "English"}
          </span>
        </button>
        <WindowControls />
      </div>

      <div className="startup-home">
        <div className="startup-home-inner">
          <header className="startup-hero">
            <div className="startup-hero-text">
              <h1>{t("app.title")}</h1>
              <p className="startup-subtitle">{t("startup.subtitle")}</p>
            </div>
            <div className="startup-actions">
              <button
                type="button"
                className="startup-action"
                onClick={openWorkspaceFolder}
                disabled={busy}
              >
                <AppIcon icon={FolderOpenIcon} size="title" strokeWidth={1.5} aria-hidden />
                <span className="startup-action-label">{t("startup.open_project")}</span>
                <kbd className="startup-kbd" aria-hidden="true">{chord("O")}</kbd>
              </button>
              <button
                type="button"
                className="startup-action primary"
                onClick={() => startNewProject(null)}
                disabled={busy}
              >
                <AppIcon icon={PlusIcon} size="title" strokeWidth={1.5} aria-hidden />
                <span className="startup-action-label">{t("startup.new_project")}</span>
                <kbd className="startup-kbd" aria-hidden="true">{chord("N")}</kbd>
              </button>
            </div>
          </header>

          {error && <p className="startup-error" role="alert">{error}</p>}

          <section className="startup-formats" aria-labelledby="startup-formats-heading">
            <h2 id="startup-formats-heading" className="startup-section-title">
              {t("startup.formats_heading")}
            </h2>
            <div className="startup-format-grid">
              {[...CANVAS_FORMATS.map((f) => f.id), "custom" as const].map((id) => (
                <button
                  key={id}
                  type="button"
                  className="startup-format"
                  onClick={() => startNewProject(id)}
                  disabled={busy}
                >
                  <span className="startup-format-stage" aria-hidden="true">
                    <FormatGlyph format={id} />
                  </span>
                  <span className="startup-format-name">{t(`canvas_format.${id}`)}</span>
                  <span className="startup-format-hint">
                    {formatRatioLabel(id) ? `${formatRatioLabel(id)} · ` : ""}
                    {t(`canvas_format.${id}_hint`)}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="startup-recent" aria-labelledby="startup-recent-heading">
            <div className="startup-recent-header">
              <h2 id="startup-recent-heading" className="startup-section-title">
                {t("startup.recent_heading")}
              </h2>
              {canSearchRecents && (
                <label className="startup-recent-search">
                  <AppIcon icon={SearchIcon} size="body" aria-hidden />
                  <input
                    type="search"
                    value={recentQuery}
                    onChange={(e) => setRecentQuery(e.target.value)}
                    placeholder={t("startup.recent_search_placeholder")}
                    aria-label={t("startup.recent_search_placeholder")}
                    spellCheck={false}
                  />
                </label>
              )}
              {canSearchRecents && !recentQuery.trim() && (
                <button
                  type="button"
                  className="startup-recent-toggle"
                  onClick={toggleRecentsExpanded}
                  aria-expanded={recentsExpanded}
                >
                  {recentsExpanded
                    ? t("startup.recent_show_less")
                    : t("startup.recent_show_all", { count: recents!.length })}
                  <span className="startup-recent-toggle-chevron" aria-hidden="true">
                    {recentsExpanded ? (
                      <AppIcon icon={ChevronUpIcon} size="body" />
                    ) : (
                      <AppIcon icon={ChevronDownIcon} size="body" />
                    )}
                  </span>
                </button>
              )}
            </div>
            {recents === null ? (
              <p className="startup-recent-empty">{t("startup.recent_loading")}</p>
            ) : recents.length === 0 ? (
              <div className="startup-recent-empty">
                <AppIcon icon={ClapperboardIcon} size="display" strokeWidth={1.25} aria-hidden />
                <p>{t("startup.recent_empty")}</p>
              </div>
            ) : shownRecents.length === 0 ? (
              <p className="startup-recent-empty">{t("startup.recent_no_match")}</p>
            ) : (
              <ul className="startup-recent-list">
                {shownRecents.map((entry) => (
                  <li key={entry.path}>
                    <button
                      type="button"
                      className="startup-recent-item"
                      onClick={() => openRecent(entry)}
                      disabled={busy}
                      title={entry.path}
                    >
                      <span
                        className={`startup-recent-thumb tone-${toneOf(entry.name)}`}
                        aria-hidden="true"
                      >
                        {monogram(entry.name)}
                      </span>
                      <span className="startup-recent-text">
                        <span className="startup-recent-name">{entry.name}</span>
                        <span className="startup-recent-meta">
                          <span className="startup-recent-path">{parentLabel(entry.path)}</span>
                          <span aria-hidden="true"> · </span>
                          {formatLastOpened(entry.last_opened, t)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="startup-recent-remove"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await recentsRemove(entry.path).catch(() => {});
                        await refreshRecents();
                      }}
                      title={t("startup.recent_remove_hint")}
                      aria-label={t("startup.recent_remove_hint")}
                    >
                      <AppIcon icon={XIcon} size="body" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <footer className="startup-home-foot">
            <span>{t("startup.drop_hint")}</span>
            <span aria-hidden="true">·</span>
            <span>
              <kbd className="startup-kbd">{chord(",")}</kbd> {t("settings.heading")}
            </span>
          </footer>
        </div>
      </div>

      {dropActive && (
        <div className="startup-drop-overlay" aria-hidden="true">
          <AppIcon icon={FolderOpenIcon} size="display" strokeWidth={1.25} />
          <span>{t("startup.drop_overlay")}</span>
        </div>
      )}

      {newProjectOpen && (
        <NewProjectForm
          initialFormat={newProjectFormat}
          onCancel={() => setNewProjectOpen(false)}
          onCreated={() => {
            setNewProjectOpen(false);
            onWorkspaceReady();
          }}
        />
      )}
      {settingsOpen && (
        // No composition props: there is no open project here, so the
        // project-scoped "Project" category hides itself (see SettingsPanel).
        <SettingsPanel
          onClose={() => setSettingsOpen(false)}
          keybindings={keybindings}
          onKeybindingsChanged={setKeybindings}
        />
      )}
      {reportOpen && <DiagnosticReport onClose={() => setReportOpen(false)} />}
    </div>
  );
}

/// The chord a start-screen action answers to, as the platform writes it.
function chord(key: string): string {
  return isMac ? `⌘${key}` : `Ctrl+${key}`;
}

/// Up to two letters for a recent project's tile: the initials of its first two
/// words, else its first two characters.
export function monogram(name: string): string {
  const words = name.trim().split(/[\s_\-.]+/).filter(Boolean);
  const letters =
    words.length >= 2 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase() || "·";
}

/// A stable tone for a recent project's tile, from its name, so a project keeps
/// its colour from one launch to the next.
export function toneOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return h % RECENT_TONES;
}
const RECENT_TONES = 6;

/// The folder a project sits in, kept short: its last two segments.
export function parentLabel(path: string): string {
  const sep = path.includes("\\") ? "\\" : "/";
  const parts = path.split(/[\\/]+/).filter(Boolean);
  parts.pop();
  if (parts.length === 0) return path;
  const tail = parts.slice(-2).join(sep);
  return parts.length > 2 ? `…${sep}${tail}` : tail;
}

function formatRatioLabel(id: CanvasFormatId | "custom"): string | null {
  const f = CANVAS_FORMATS.find((x) => x.id === id);
  return f ? `${f.ratio[0]}:${f.ratio[1]}` : null;
}

/// An outline of a format's shape, drawn at its true proportions inside a
/// square box; Custom is a dashed frame.
export function FormatGlyph({ format }: { format: CanvasFormatId | "custom" }) {
  const f = CANVAS_FORMATS.find((x) => x.id === format);
  const [w, h] = f ? f.ratio : [4, 3];
  const scale = 1 / Math.max(w, h);
  return (
    <span
      className={f ? "format-glyph" : "format-glyph is-custom"}
      style={{ width: `${w * scale * 100}%`, height: `${h * scale * 100}%` }}
    />
  );
}

/// How many recents to show before the disclosure toggle appears. Main caps
/// the store at 10 (`main/recents.ts::MAX_RECENTS`), so the "expanded" view
/// reveals at most 6 additional entries.
const COLLAPSED_RECENT_COUNT = 4;

/// The recents disclosure is remembered for the window's session: it survives
/// the hop back from the editor and a renderer reload, and a new window or app
/// launch starts collapsed. Not an app setting.
const RECENTS_EXPANDED_KEY = "lmcut.startup.recentsExpanded";

function readRecentsExpanded(): boolean {
  return sessionStorage.getItem(RECENTS_EXPANDED_KEY) === "1";
}

function writeRecentsExpanded(expanded: boolean): void {
  sessionStorage.setItem(RECENTS_EXPANDED_KEY, expanded ? "1" : "0");
}

/// Join a parent folder + project name into a full path. Picks the
/// separator from whatever the parent uses (`\` if it contains one,
/// else `/`); defaults to `\` since the primary target is Windows.
function joinPath(parent: string, name: string): string {
  const sep = parent.includes("\\") ? "\\" : parent.includes("/") ? "/" : "\\";
  const trimmed = parent.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}

/// The integer rates offered as one click each; the NTSC rates sit behind More.
const QUICK_RATE_DENS = 1;

/// Exported for NewProjectForm.test.tsx (same arrangement as CanvasSection).
/// Arrow keys inside a radio group move to the next choice and pick it, as a
/// native radio group does. Disabled choices are skipped.
function radioArrows(e: ReactKeyboardEvent<HTMLElement>) {
  const step =
    e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
    : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1
    : 0;
  if (step === 0) return;
  const radios = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'),
  );
  if (radios.length === 0) return;
  const at = radios.indexOf(document.activeElement as HTMLButtonElement);
  const next = radios[(at + step + radios.length) % radios.length];
  if (!next) return;
  e.preventDefault();
  next.focus();
  next.click();
}

export function NewProjectForm({
  initialFormat = null,
  onCancel,
  onCreated,
}: {
  /// The format the start screen's format row picked, or null for the default.
  initialFormat?: CanvasFormatId | "custom" | null;
  onCancel: () => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [parentFolder, setParentFolder] = useState<string>("");
  /// Shape and size are two choices: the format (where the film is watched) and
  /// the resolution (its short side). Custom leaves the grid for typed sizes.
  /// The rate is a separate decision, as in Settings › Canvas: a 4K project is
  /// not automatically a 60 fps one.
  const defaults = matchCanvas(DEFAULT_CANVAS) ?? { format: "landscape" as const, side: 1080 as const };
  const [format, setFormat] = useState<CanvasFormatId | "custom">(
    initialFormat ?? defaults.format,
  );
  const [side, setSide] = useState<ShortSide>(defaults.side);
  const [customSize, setCustomSize] = useState<{ width: number; height: number }>(() =>
    canvasSize(
      initialFormat && initialFormat !== "custom" ? initialFormat : defaults.format,
      defaults.side,
    ),
  );
  const [fps, setFps] = useState<{ num: number; den: number }>({
    num: DEFAULT_CANVAS.fpsNum,
    den: DEFAULT_CANVAS.fpsDen,
  });
  const [moreRates, setMoreRates] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // First-launch: ask the backend for the last-used parent. If the
  // user never created a project before, fall back to the OS Documents
  // directory so they don't start at `C:\Users\<name>\`.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const last = await recentsLastNewProjectParent();
        if (cancelled) return;
        if (last) {
          setParentFolder(last);
          return;
        }
        const docs = await documentDir();
        if (cancelled) return;
        if (docs) setParentFolder(docs);
      } catch {
        // Leave parentFolder empty; the picker still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const pickParent = useCallback(async () => {
    const picked = await openDialog({
      title: t("new_project.pick_parent_title"),
      directory: true,
      multiple: false,
      ...(parentFolder ? { defaultPath: parentFolder } : {}),
    });
    if (typeof picked === "string") {
      setParentFolder(picked);
      setSubmitError(null);
    }
  }, [t, parentFolder]);

  const isCustom = format === "custom";
  const size = isCustom ? customSize : canvasSize(format, side);
  const chooseFormat = (next: CanvasFormatId | "custom") => {
    // Custom is a MODE, not a size: its fields start from whatever size was
    // last shown, so switching to it never jumps the preview.
    if (next === "custom") setCustomSize(size);
    setFormat(next);
  };

  const nameValidationKey = validateProjectName(name);
  /// Same rule as Settings › Canvas, from the same validator. There is no Apply
  /// button here to hold a bad size back — nothing exists until Create — so an
  /// invalid size gates Create instead.
  const sizeFault = isCustom ? canvasSizeError(size.width, size.height) : null;
  const sizeError =
    sizeFault === null ? null : t(sizeFault.key, sizeFault.params ?? {});
  const canCreate =
    !busy && !nameValidationKey && parentFolder.length > 0 && sizeError === null;
  const previewPath = name.trim() && parentFolder
    ? joinPath(parentFolder, name.trim())
    : null;

  const quickRates = FPS_OPTIONS.filter((f) => f.den === QUICK_RATE_DENS)
    .slice()
    .sort((a, b) => a.num - b.num);
  const ntscRates = FPS_OPTIONS.filter((f) => f.den !== QUICK_RATE_DENS);
  const showNtsc = moreRates || fps.den !== QUICK_RATE_DENS;

  const submit = useCallback(async () => {
    if (!canCreate) return;
    setBusy(true);
    setSubmitError(null);
    try {
      await projectNewWorkspace({
        parentFolder,
        name: name.trim(),
        canvas: {
          width: size.width,
          height: size.height,
          fpsNum: fps.num,
          fpsDen: fps.den,
        },
      });
      onCreated();
    } catch (e) {
      // The refusal carries no path — main composed the same target this dialog
      // is already previewing — so hand the copy map that, not a parsed-back one.
      setSubmitError(describeCreateError(e, previewPath ?? "", t));
      setBusy(false);
    }
  }, [canCreate, parentFolder, name, size.width, size.height, fps, previewPath, t, onCreated]);

  const orientation =
    size.width === size.height
      ? t("new_project.orientation_square")
      : size.width > size.height
        ? t("new_project.orientation_landscape")
        : t("new_project.orientation_vertical");

  return (
    <AppDialog
      title={t("new_project.title")}
      onClose={busy ? undefined : onCancel}
      showClose={false}
      panelClassName="project-create-panel"
    >
      <div
        className="project-create"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canCreate) {
            e.preventDefault();
            void submit();
          }
        }}
      >
        <div className="project-create-form">
          <label className="project-create-field">
            <span className="project-create-label">{t("new_project.name")}</span>
            <AppInput
              className="project-create-name"
              value={name}
              placeholder={t("new_project.name_placeholder")}
              ariaLabel={t("new_project.name")}
              onValueChange={setName}
              onKeyDown={(e) => {
                if (e.key === "Enter" && canCreate) {
                  e.preventDefault();
                  void submit();
                }
              }}
              spellCheck={false}
              disabled={busy}
              autoFocus
            />
            {nameValidationKey && name.length > 0 && (
              <span className="new-project-validation">
                {t(nameValidationKey)}
              </span>
            )}
          </label>

          <div className="project-create-field">
            <span className="project-create-label" id="project-create-format">
              {t("new_project.format")}
            </span>
            <div className="project-create-formats" role="radiogroup" aria-labelledby="project-create-format" onKeyDown={radioArrows}>
              {[...CANVAS_FORMATS.map((f) => f.id), "custom" as const].map((id) => {
                const f = CANVAS_FORMATS.find((x) => x.id === id);
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={format === id}
                    aria-label={
                      f ? `${f.ratio[0]}:${f.ratio[1]} ${t(`canvas_format.${id}`)}` : t(`canvas_format.${id}`)
                    }
                    title={t(`canvas_format.${id}_hint`)}
                    className={format === id ? "project-create-format is-on" : "project-create-format"}
                    onClick={() => chooseFormat(id)}
                    disabled={busy}
                  >
                    <span className="project-create-format-stage" aria-hidden="true">
                      <FormatGlyph format={id} />
                    </span>
                    <span className="project-create-format-name" aria-hidden="true">
                      {f ? `${f.ratio[0]}:${f.ratio[1]}` : t("canvas_format.custom")}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {isCustom ? (
            <div className="project-create-field">
              <span className="project-create-label">{t("new_project.custom_size")}</span>
              <div className="new-project-size-fields">
                {/* Deliberately NO min/max on the fields, for the reason Settings ›
                    Canvas gives: Base UI clamps the value it reports while leaving the
                    typed text alone, so a typed 9000 would read 9000 and create 7680.
                    One authority (the validator), one visible message. */}
                <AppNumberField
                  value={customSize.width}
                  disabled={busy}
                  step={2}
                  align="center"
                  ariaLabel={t("new_project.width")}
                  onValueChange={(v) => setCustomSize((s) => ({ ...s, width: v }))}
                />
                <span aria-hidden="true">×</span>
                <AppNumberField
                  value={customSize.height}
                  disabled={busy}
                  step={2}
                  align="center"
                  ariaLabel={t("new_project.height")}
                  onValueChange={(v) => setCustomSize((s) => ({ ...s, height: v }))}
                />
              </div>
              {sizeError !== null && (
                <span className="new-project-validation" role="alert">
                  {sizeError}
                </span>
              )}
            </div>
          ) : (
            <div className="project-create-field">
              <span className="project-create-label" id="project-create-resolution">
                {t("new_project.resolution")}
              </span>
              <div className="project-create-seg" role="radiogroup" aria-labelledby="project-create-resolution" onKeyDown={radioArrows}>
                {SHORT_SIDES.map((s) => {
                  const dims = canvasSize(format, s);
                  return (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={side === s}
                      aria-label={`${shortSideLabel(s)} (${resolutionLabel(dims)})`}
                      title={resolutionLabel(dims)}
                      className={side === s ? "is-on" : undefined}
                      onClick={() => setSide(s)}
                      disabled={busy}
                    >
                      {shortSideLabel(s)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="project-create-field">
            <span className="project-create-label" id="project-create-rate">
              {t("new_project.frame_rate")}
            </span>
            <div className="project-create-rates">
              <div className="project-create-seg" role="radiogroup" aria-labelledby="project-create-rate" onKeyDown={radioArrows}>
                {(showNtsc ? [...quickRates, ...ntscRates] : quickRates).map((f) => {
                  const on = fps.num === f.num && fps.den === f.den;
                  return (
                    <button
                      key={`${f.num}/${f.den}`}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      aria-label={fpsLabel(f, t)}
                      title={fpsLabel(f, t)}
                      className={on ? "is-on" : undefined}
                      onClick={() => setFps({ num: f.num, den: f.den })}
                      disabled={busy}
                    >
                      {formatFps(f.num, f.den)}
                    </button>
                  );
                })}
              </div>
              {fps.den === QUICK_RATE_DENS && (
                <button
                  type="button"
                  className="project-create-more"
                  aria-expanded={showNtsc}
                  onClick={() => setMoreRates((v) => !v)}
                  disabled={busy}
                >
                  {showNtsc ? t("new_project.fewer_rates") : t("new_project.more_rates")}
                </button>
              )}
            </div>
          </div>

          <div className="project-create-field">
            <span className="project-create-label">{t("new_project.parent_folder")}</span>
            <div className="project-create-location">
              <AppIcon icon={FolderIcon} size="title" strokeWidth={1.5} aria-hidden />
              <span className="new-project-folder-path" title={parentFolder}>
                {parentFolder || t("new_project.parent_folder_placeholder")}
              </span>
              <Button size="sm" onClick={pickParent} disabled={busy}>
                {t("new_project.choose_folder")}
              </Button>
            </div>
          </div>
        </div>

        <aside className="project-create-summary">
          <div className="project-create-stage" aria-hidden="true">
            <CanvasPreview width={size.width} height={size.height} />
          </div>
          <div className="project-create-dims" data-testid="new-project-summary">
            <strong>{resolutionLabel(size)}</strong>
            <span>
              {`${formatFps(fps.num, fps.den)} fps`} · {orientation}
            </span>
          </div>
          <p className="project-create-path" title={previewPath ?? undefined}>
            {previewPath
              ? t("new_project.saved_to", { path: previewPath })
              : t("new_project.name_needed")}
          </p>
          {submitError && <p className="new-project-error">{submitError}</p>}
          <footer className="project-create-actions">
            <Button size="lg" onClick={onCancel} disabled={busy}>
              {t("new_project.cancel")}
            </Button>
            <Button variant="default" size="lg" onClick={submit} disabled={!canCreate}>
              {busy ? t("new_project.creating") : t("new_project.create")}
            </Button>
          </footer>
        </aside>
      </div>
    </AppDialog>
  );
}

/// The canvas outline at its true proportions, fitted into the stage. Invalid
/// custom sizes (zero, negative) draw nothing rather than a broken box.
function CanvasPreview({ width, height }: { width: number; height: number }) {
  if (!(width > 0 && height > 0)) return null;
  const scale = 1 / Math.max(width, height);
  return (
    <span
      className="project-create-canvas"
      style={{ width: `${width * scale * 100}%`, height: `${height * scale * 100}%` }}
    >
      {aspectLabel(width, height)}
    </span>
  );
}

/// "16:9", "9:16", "1:1" for sizes that reduce to small terms, else the decimal ratio.
function aspectLabel(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(Math.round(width), Math.round(height)) || 1;
  const w = Math.round(width) / g;
  const h = Math.round(height) / g;
  return w <= 32 && h <= 32 ? `${w}:${h}` : `${(width / height).toFixed(2)}:1`;
}

function formatLastOpened(iso: string, t: TFunction): string {
  const opened = new Date(iso);
  if (isNaN(opened.getTime())) return iso;
  const now = new Date();
  const diffMs = now.getTime() - opened.getTime();
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diffMs < minute) return t("startup.time_just_now");
  if (diffMs < hour) {
    return t("startup.time_minutes_ago", {
      count: Math.floor(diffMs / minute),
    });
  }
  if (diffMs < day) {
    return t("startup.time_hours_ago", { count: Math.floor(diffMs / hour) });
  }
  if (diffMs < 7 * day) {
    return t("startup.time_days_ago", { count: Math.floor(diffMs / day) });
  }
  return opened.toLocaleDateString();
}
