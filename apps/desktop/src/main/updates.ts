import type { AppUpdater } from 'electron-updater'
import { CancellationToken } from 'builder-util-runtime'
import type { UpdateDownloadResult, UpdateRestartResult, UpdateStatus } from '../shared/updates.js'

// No Electron runtime import: exercise the update lifecycle without launching
// the editor. The actual provider comes from the packaged app-update.yml.
type Updater = Pick<AppUpdater,
  'on' | 'checkForUpdates' | 'downloadUpdate' | 'autoDownload' | 'autoInstallOnAppQuit' | 'disableWebInstaller' |
  'allowPrerelease' | 'allowDowngrade' | 'logger' | 'quitAndInstall'>

/// The platforms whose packaged builds update themselves. Releases carry only
/// the notarized macOS build (docs/releases.md); Windows and Linux join once
/// releases carry their installers, since until then every check would fail.
export const SELF_UPDATE_PLATFORMS: ReadonlySet<NodeJS.Platform> = new Set(['darwin'])

/// Squirrel.Mac installs an update only if its signature satisfies the running
/// app's designated requirement. An ad-hoc build's requirement is its own code
/// hash, which no later build matches, so only a Developer ID build can update.
/// Squirrel also replaces the bundle in place, so a copy the user cannot write
/// (the mounted DMG, a translocated copy, an admin-owned install) is left out
/// rather than downloading an update it can never apply. `signature` is
/// `codesign -dv --verbose=2` output for the bundle; `writable` says whether the
/// bundle and the folder holding it can be written.
export function canSelfUpdateMac(signature: string, writable: boolean): boolean {
  return writable && /^Authority=Developer ID Application: /m.test(signature) && !/^TeamIdentifier=not set$/m.test(signature)
}

export function createUpdates(updater: Updater | null, lifecycle?: {
  installOnQuit: () => boolean
  skippedVersion?: () => string | undefined
  prepareRestart: (version: string) => Promise<void>
  quit: () => void
  /// macOS only: hands the downloaded update to Squirrel.Mac, which verifies
  /// and unpacks it and then replaces the app when it exits. Resolves once the
  /// update is staged. Present means the platform installs through Squirrel.
  stageInstall?: () => Promise<void>
}) {
  let status: UpdateStatus = { phase: updater ? 'idle' : 'disabled' }
  let pending: Promise<void> | null = null
  let startup: ReturnType<typeof setTimeout> | undefined
  let interval: ReturnType<typeof setInterval> | undefined
  let restartPending: Promise<UpdateRestartResult> | null = null
  let downloadPending: Promise<boolean> | null = null
  let cancellationToken: CancellationToken | undefined
  let automaticDownload = false
  let installing = false
  let staged: { version: string, promise: Promise<boolean> } | undefined
  const automatic = () => lifecycle?.installOnQuit() !== false
  // A skipped release is still offered to a manual check; only the unattended
  // download and install-on-exit step aside for it.
  const unattended = (version: string | undefined) =>
    automatic() && (!version || lifecycle?.skippedVersion?.() !== version)

  // Squirrel.Mac cannot be asked at exit: the process ends before it has
  // verified and unpacked a bundle of this size. So the update is staged ahead,
  // right after the download when it is to install unattended, or when the user
  // chooses to restart.
  //
  // LANDMINE: Squirrel.Mac has no way to withdraw a staged update, so one staged
  // while unattended installs at the next exit even if the user then turns the
  // preference off or skips that version. Staging is therefore only started
  // when the user's choice at that moment is to install.
  function stage(version: string): Promise<boolean> {
    const stageInstall = lifecycle?.stageInstall
    if (!stageInstall) return Promise.resolve(true)
    if (staged?.version === version) return staged.promise
    const promise = stageInstall().then(() => {
      if (status.phase === 'ready' && status.version === version) status = { ...status, staged: true }
      return true
    }, (error: unknown) => {
      console.warn('[updates] staging failed', error)
      if (staged?.promise === promise) staged = undefined
      return false
    })
    staged = { version, promise }
    return promise
  }

  if (updater) {
    updater.logger = console
    // Checking only reads release metadata. We own the download decision so
    // opting out cannot write an installer to disk, even during a check.
    updater.autoDownload = false
    // Our quit-event hook owns installation, after normal shutdown has flushed.
    // The library's hook cannot express the per-exit restart intent and is only
    // registered at download time, so toggling its flag later is unreliable.
    updater.autoInstallOnAppQuit = false
    // Releases ship the full NSIS installer, never electron-builder's web
    // installer stub; saying so keeps electron-updater from warning about it and
    // from changing behaviour when its default flips.
    updater.disableWebInstaller = true
    updater.allowPrerelease = false
    updater.allowDowngrade = false
    updater.on('checking-for-update', () => { status = { phase: 'checking' } })
    updater.on('update-not-available', () => { status = { phase: 'current' } })
    updater.on('update-available', (info) => {
      status = { phase: 'available', version: info.version }
    })
    updater.on('download-progress', (progress) => {
      status = { ...status, phase: 'downloading', percent: Math.round(progress.percent) }
    })
    updater.on('update-downloaded', (info) => {
      status = { phase: 'ready', version: info.version }
    })
    updater.on('update-cancelled', (info) => {
      status = { phase: 'available', version: info.version }
    })
    updater.on('error', (error) => {
      console.warn('[updates]', error)
      status = { phase: 'error', version: status.version }
    })
  }

  function download(auto = false): Promise<boolean> {
    if (downloadPending) return downloadPending
    if (!updater || !status.version || !['available', 'error'].includes(status.phase)) return Promise.resolve(false)
    const version = status.version
    const token = new CancellationToken()
    cancellationToken = token
    automaticDownload = auto
    status = { phase: 'downloading', version, percent: 0 }
    downloadPending = (async () => {
      try {
        await updater.downloadUpdate(token)
        if (status.phase !== 'ready') return false
        if (unattended(version)) void stage(version)
        return true
      } catch (error) {
        if (token.cancelled) status = { phase: 'available', version }
        else {
          console.warn('[updates]', error)
          status = { phase: 'error', version }
        }
        return false
      }
    })().finally(() => {
      downloadPending = null
      automaticDownload = false
      // A cancelled token cannot be reused for a manual retry.
      cancellationToken = undefined
      if (token.cancelled && unattended(version)) void download(true)
    })
    return downloadPending
  }

  function check(): Promise<void> {
    if (!updater || ['downloading', 'ready', 'restarting'].includes(status.phase)) return pending ?? Promise.resolve()
    if (pending) return pending
    status = { phase: 'checking' }
    pending = (async () => {
      try {
        await updater.checkForUpdates()
        if (status.phase === 'available' && unattended(status.version)) await download(true)
      } catch (error) {
        console.warn('[updates]', error)
        status = { phase: 'error' }
      }
    })().finally(() => { pending = null })
    return pending
  }

  return {
    status: (): UpdateStatus => ({ ...status }),
    check,
    preferenceChanged() {
      if (!unattended(status.version) && automaticDownload) cancellationToken?.cancel()
      else if (unattended(status.version) && status.phase === 'available') void download(true)
      else if (unattended(status.version) && status.phase === 'ready' && status.version) void stage(status.version)
    },
    async download(): Promise<UpdateDownloadResult> {
      if (!updater || !status.version || !['available', 'error', 'downloading', 'ready'].includes(status.phase)) {
        return 'not-ready'
      }
      automaticDownload = false
      return status.phase === 'ready' || await download() ? 'ready' : 'download-failed'
    },
    restart(): Promise<UpdateRestartResult> {
      if (restartPending) return restartPending
      if (!updater || !lifecycle || status.phase !== 'ready' || !status.version) return Promise.resolve('not-ready')
      const ready = status
      status = { ...ready, phase: 'restarting' }
      restartPending = (async (): Promise<UpdateRestartResult> => {
        try {
          // Staging comes before saving: a refused update must leave the editor
          // exactly as it was, not shut down and waiting for a quit.
          if (lifecycle.stageInstall && !await stage(ready.version!)) {
            status = ready
            return 'install-failed'
          }
          await lifecycle.prepareRestart(ready.version!)
          // Squirrel relaunches the app itself once the staged update is in.
          if (lifecycle.stageInstall) updater.quitAndInstall(true, true)
          else lifecycle.quit()
          return 'restarting'
        } catch (error) {
          console.warn('[updates] restart preparation failed', error)
          status = ready
          return 'save-failed'
        } finally {
          restartPending = null
        }
      })()
      return restartPending
    },
    /** Only call from Electron's final quit event, never from a UI button. */
    installOnQuit(exitCode: number) {
      // Squirrel.Mac applies a staged update at exit by itself, and restart()
      // has already handed over the relaunch.
      if (!updater || installing || exitCode !== 0 || lifecycle?.stageInstall) return
      const restart = status.phase === 'restarting'
      if (!restart && (status.phase !== 'ready' || !unattended(status.version))) return
      installing = true
      updater.quitAndInstall(true, restart)
    },
    start() {
      if (!updater || startup || interval) return
      startup = setTimeout(() => { void check() }, 5_000)
      interval = setInterval(() => { void check() }, 6 * 60 * 60 * 1000)
      startup.unref()
      interval.unref()
    },
    stop() {
      clearTimeout(startup)
      clearInterval(interval)
      startup = undefined
      interval = undefined
    },
  }
}
