// How main shows and focuses its windows. A local E2E build runs in the
// background by default: every launch would otherwise bring the app to the
// front and take the keyboard and the screen from the person at the machine,
// once per spec. Playwright drives the page through the DevTools protocol, so
// input, the page's own focus and page screenshots work without the OS focus
// or a visible window. CI has no one at the machine and keeps the foreground,
// so specs that assert the OS focus (the Windows eyedropper's hand-back) still
// hold there. `LMCUT_E2E_FOREGROUND=1` brings the windows back, for watching
// a run.
import { app, type BrowserWindow } from 'electron'

/** Whether this run keeps its windows out of the user's way. */
export function runsInBackground(
  e2eBuild = process.env.LMCUT_E2E_BUILD === '1',
  foreground = process.env.LMCUT_E2E_FOREGROUND === '1',
  ci = !!process.env.CI,
): boolean {
  return e2eBuild && !foreground && !ci
}

const background = runsInBackground()

/**
 * Chromium switches for a background run. Call before `app.whenReady`.
 * Chromium slows the timers and frames of a window it judges not visible;
 * a background window is transparent, and a spec would then wait on a
 * throttled page.
 */
export function prepareBackgroundRun(): void {
  if (!background) return
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}

/**
 * Takes the app out of the Dock and the app switcher on macOS, so showing a
 * window does not make it the active app. Call once `app` is ready.
 */
export function enterBackgroundRun(): void {
  if (!background || process.platform !== 'darwin') return
  app.setActivationPolicy('accessory')
}

/** `show` for the window's constructor: a background run shows it later, inactive. */
export function showOnCreate(): boolean {
  return !background
}

/**
 * Shows the window. A background run shows it without activating the app,
 * fully transparent and passing the mouse through: showing an inactive window
 * still orders it over the user's, so it is made invisible to the user rather
 * than kept behind.
 */
export function showWindow(win: BrowserWindow): void {
  if (!background) {
    win.show()
    return
  }
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  win.showInactive()
}

/**
 * Focuses the window. A background run only shows it: `focus()` would make
 * the app active, and the page's own focus does not need the OS focus.
 */
export function focusWindow(win: BrowserWindow): void {
  if (background) showWindow(win)
  else win.focus()
}
