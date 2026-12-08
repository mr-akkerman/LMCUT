import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canSelfUpdateMac, createUpdates } from './updates.js'

function setup(lifecycle?: Parameters<typeof createUpdates>[1]) {
  const engine = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(), downloadUpdate: vi.fn(), autoDownload: true, autoInstallOnAppQuit: false, disableWebInstaller: false,
    allowPrerelease: true, allowDowngrade: true, logger: null, quitAndInstall: vi.fn(),
  })
  const updates = createUpdates(engine as unknown as NonNullable<Parameters<typeof createUpdates>[0]>, lifecycle)
  return { engine, updates }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('application updates', () => {
  it('reads the preference at exit, including changes made after download', () => {
    let enabled = false
    const { engine, updates } = setup({ installOnQuit: () => enabled, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.emit('update-downloaded', { version: '0.2.0' })
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    enabled = true
    updates.installOnQuit(1)
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    updates.installOnQuit(0)
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, false)
  })

  it('saves before quitting, then installs and reopens once without changing the disabled preference', async () => {
    let saved!: () => void
    const lifecycle = { installOnQuit: vi.fn(() => false),
      prepareRestart: vi.fn(() => new Promise<void>(resolve => { saved = resolve })), quit: vi.fn() }
    const { engine, updates } = setup(lifecycle)
    engine.emit('update-downloaded', { version: '0.2.0' })
    const first = updates.restart()
    expect(updates.restart()).toBe(first)
    expect(updates.status().phase).toBe('restarting')
    expect(lifecycle.prepareRestart).toHaveBeenCalledWith('0.2.0')
    expect(lifecycle.quit).not.toHaveBeenCalled()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    saved()
    expect(await first).toBe('restarting')
    expect(lifecycle.quit).toHaveBeenCalledOnce()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    updates.installOnQuit(0)
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
    expect(lifecycle.installOnQuit()).toBe(false)
  })

  it('keeps the application open and allows retry when restart preparation fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const lifecycle = { installOnQuit: () => false,
      prepareRestart: vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce(undefined), quit: vi.fn() }
    const { engine, updates } = setup(lifecycle)
    expect(await updates.restart()).toBe('not-ready')
    engine.emit('update-downloaded', { version: '0.2.0' })
    expect(await updates.restart()).toBe('save-failed')
    expect(updates.status()).toEqual({ phase: 'ready', version: '0.2.0' })
    expect(lifecycle.quit).not.toHaveBeenCalled()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(await updates.restart()).toBe('restarting')
    expect(lifecycle.quit).toHaveBeenCalledOnce()
  })
  it('never checks in unsupported or development builds', async () => {
    const updates = createUpdates(null)
    updates.start()
    await updates.check()
    expect(updates.status()).toEqual({ phase: 'disabled' })
    updates.stop()
  })

  it('coalesces checks through download and keeps a ready update until normal exit', async () => {
    const { engine, updates } = setup()
    let finish!: (files: string[]) => void
    const downloadPromise = new Promise<string[]>(resolve => { finish = resolve })
    engine.checkForUpdates.mockImplementation(async () => {
      engine.emit('update-available', { version: '0.1.2' })
      return { cancellationToken: undefined }
    })
    engine.downloadUpdate.mockReturnValue(downloadPromise)
    const first = updates.check()
    expect(updates.check()).toBe(first)
    await Promise.resolve()
    engine.emit('download-progress', { percent: 42.3 })
    expect(updates.status()).toEqual({ phase: 'downloading', version: '0.1.2', percent: 42 })
    engine.emit('update-downloaded', { version: '0.1.2' })
    finish(['installer.exe'])
    await first
    await updates.check()
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(updates.status()).toEqual({ phase: 'ready', version: '0.1.2' })
    expect(engine.autoInstallOnAppQuit).toBe(false) // our final quit hook owns installation
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).toHaveBeenCalledWith(true, false)
    expect(engine.disableWebInstaller).toBe(true)
    expect(engine.allowPrerelease).toBe(false)
    expect(engine.allowDowngrade).toBe(false)
    expect(engine.autoDownload).toBe(false)
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
  })

  it('observes download rejection and allows retry after a network failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { engine, updates } = setup()
    engine.checkForUpdates.mockImplementationOnce(async () => {
      engine.emit('update-available', { version: '0.2.0' })
      return {}
    })
    engine.downloadUpdate.mockRejectedValueOnce(new Error('offline'))
    await updates.check()
    expect(updates.status().phase).toBe('error')
    engine.checkForUpdates.mockImplementationOnce(async () => {
      engine.emit('update-not-available')
      return null
    })
    await updates.check()
    expect(updates.status().phase).toBe('current')
  })

  it('checks on startup and from Help without downloading when automatic updates are off', async () => {
    vi.useFakeTimers()
    const { engine, updates } = setup({ installOnQuit: () => false, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.checkForUpdates.mockImplementation(async () => {
      engine.emit('update-available', { version: '0.2.0' })
      return {}
    })
    updates.start()
    await vi.advanceTimersByTimeAsync(5_000)
    await updates.check()
    expect(updates.status()).toEqual({ phase: 'available', version: '0.2.0' })
    expect(engine.downloadUpdate).not.toHaveBeenCalled()
    expect(await updates.restart()).toBe('not-ready')
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    updates.stop()
  })

  it('downloads once on explicit request, then saves, quits and installs despite opt-out', async () => {
    const lifecycle = { installOnQuit: () => false, prepareRestart: vi.fn(), quit: vi.fn() }
    const { engine, updates } = setup(lifecycle)
    engine.emit('update-available', { version: '0.2.0' })
    let finish!: () => void
    engine.downloadUpdate.mockImplementation(() => new Promise<string[]>(resolve => {
      finish = () => { engine.emit('update-downloaded', { version: '0.2.0' }); resolve(['installer']) }
    }))
    const first = updates.download()
    const second = updates.download()
    await updates.check()
    expect(engine.checkForUpdates).not.toHaveBeenCalled()
    expect(lifecycle.prepareRestart).not.toHaveBeenCalled()
    finish()
    expect(await first).toBe('ready')
    expect(await second).toBe('ready')
    expect(await updates.restart()).toBe('restarting')
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
    expect(lifecycle.prepareRestart).toHaveBeenCalledWith('0.2.0')
    expect(lifecycle.quit).toHaveBeenCalledOnce()
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).toHaveBeenCalledWith(true, true)
  })

  it('retains the available version for manual retry after download failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const lifecycle = { installOnQuit: () => false, prepareRestart: vi.fn(), quit: vi.fn() }
    const { engine, updates } = setup(lifecycle)
    engine.emit('update-available', { version: '0.2.0' })
    engine.downloadUpdate.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async () => {
      engine.emit('update-downloaded', { version: '0.2.0' })
      return ['installer']
    })
    expect(await updates.download()).toBe('download-failed')
    expect(updates.status()).toEqual({ phase: 'error', version: '0.2.0' })
    expect(lifecycle.quit).not.toHaveBeenCalled()
    expect(await updates.download()).toBe('ready')
  })

  it('starts downloading a known update when the automatic preference is enabled', async () => {
    let enabled = false
    const { engine, updates } = setup({ installOnQuit: () => enabled, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.emit('update-available', { version: '0.2.0' })
    engine.downloadUpdate.mockImplementation(async () => {
      engine.emit('update-downloaded', { version: '0.2.0' })
      return ['installer']
    })
    updates.preferenceChanged()
    expect(engine.downloadUpdate).not.toHaveBeenCalled()
    enabled = true
    updates.preferenceChanged()
    await Promise.resolve()
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
    expect(updates.status().phase).toBe('ready')
  })

  it('cancels a background download when opted out and allows a manual retry', async () => {
    let enabled = true
    const { engine, updates } = setup({ installOnQuit: () => enabled, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.checkForUpdates.mockImplementation(async () => {
      engine.emit('update-available', { version: '0.2.0' })
      return {}
    })
    engine.downloadUpdate.mockImplementationOnce(token => new Promise((_resolve, reject) => {
      token.once('cancel', () => reject(new Error('cancelled')))
    })).mockImplementationOnce(async () => {
      engine.emit('update-downloaded', { version: '0.2.0' })
      return ['installer']
    })
    const check = updates.check()
    await Promise.resolve()
    const token = engine.downloadUpdate.mock.calls[0][0]
    enabled = false
    updates.preferenceChanged()
    await check
    expect(token.cancelled).toBe(true)
    expect(updates.status()).toEqual({ phase: 'available', version: '0.2.0' })
    expect(await updates.download()).toBe('ready')
    expect(engine.downloadUpdate.mock.calls[1][0].cancelled).toBe(false)
    expect(engine.downloadUpdate.mock.calls[1][0]).not.toBe(token)
  })

  it('rechecks the preference after the metadata request completes', async () => {
    let enabled = true
    const { engine, updates } = setup({ installOnQuit: () => enabled, prepareRestart: vi.fn(), quit: vi.fn() })
    let finish!: () => void
    engine.checkForUpdates.mockImplementation(() => new Promise(resolve => {
      finish = () => { engine.emit('update-available', { version: '0.2.0' }); resolve({}) }
    }))
    const check = updates.check()
    enabled = false
    updates.preferenceChanged()
    finish()
    await check
    expect(engine.downloadUpdate).not.toHaveBeenCalled()
    expect(updates.status().phase).toBe('available')
  })

  it('does not cancel an explicitly requested download when the preference changes', async () => {
    let enabled = true
    const { engine, updates } = setup({ installOnQuit: () => enabled, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.emit('update-available', { version: '0.2.0' })
    let finish!: () => void
    engine.downloadUpdate.mockImplementation(() => new Promise<string[]>(resolve => {
      finish = () => { engine.emit('update-downloaded', { version: '0.2.0' }); resolve(['installer']) }
    }))
    const request = updates.download()
    enabled = false
    updates.preferenceChanged()
    expect(engine.downloadUpdate.mock.calls[0][0].cancelled).toBe(false)
    finish()
    expect(await request).toBe('ready')
  })

  it('offers a skipped version without downloading or installing it unattended', async () => {
    let skipped: string | undefined = '0.2.0'
    const { engine, updates } = setup({ installOnQuit: () => true, skippedVersion: () => skipped, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.checkForUpdates.mockImplementation(async () => {
      engine.emit('update-available', { version: '0.2.0' })
      return {}
    })
    await updates.check()
    expect(updates.status()).toEqual({ phase: 'available', version: '0.2.0' })
    expect(engine.downloadUpdate).not.toHaveBeenCalled()
    // Un-skipping hands the version back to the automatic preference.
    engine.downloadUpdate.mockImplementation(async () => {
      engine.emit('update-downloaded', { version: '0.2.0' })
      return ['installer']
    })
    skipped = undefined
    updates.preferenceChanged()
    await vi.waitFor(() => expect(updates.status().phase).toBe('ready'))
    expect(engine.downloadUpdate).toHaveBeenCalledOnce()
  })

  it('stops a background download and the exit install when its version is skipped', async () => {
    let skipped: string | undefined
    const { engine, updates } = setup({ installOnQuit: () => true, skippedVersion: () => skipped, prepareRestart: vi.fn(), quit: vi.fn() })
    engine.checkForUpdates.mockImplementation(async () => {
      engine.emit('update-available', { version: '0.2.0' })
      return {}
    })
    engine.downloadUpdate.mockImplementation(token => new Promise((_resolve, reject) => {
      token.once('cancel', () => reject(new Error('cancelled')))
    }))
    const check = updates.check()
    await Promise.resolve()
    const token = engine.downloadUpdate.mock.calls[0][0]
    skipped = '0.2.0'
    updates.preferenceChanged()
    await check
    expect(token.cancelled).toBe(true)
    expect(engine.downloadUpdate).toHaveBeenCalledOnce() // a cancelled skip is not restarted
    expect(updates.status()).toEqual({ phase: 'available', version: '0.2.0' })

    engine.emit('update-downloaded', { version: '0.2.0' })
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    // A newer release is not covered by the skip.
    engine.emit('update-downloaded', { version: '0.3.0' })
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, false)
  })

  it('delays the startup check and stops recurring checks at shutdown', async () => {
    vi.useFakeTimers()
    const { engine, updates } = setup()
    engine.checkForUpdates.mockResolvedValue(null)
    updates.start()
    updates.start()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(engine.checkForUpdates).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
    updates.stop()
    await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000)
    expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
  })
})

describe('macOS updates through Squirrel', () => {
  function mac(enabled: () => boolean, stageInstall = vi.fn(async () => {})) {
    const lifecycle = { installOnQuit: enabled, prepareRestart: vi.fn(async () => {}), quit: vi.fn(), stageInstall }
    const { engine, updates } = setup(lifecycle)
    engine.emit('update-available', { version: '0.2.0' })
    engine.downloadUpdate.mockImplementation(async () => {
      engine.emit('update-downloaded', { version: '0.2.0' })
      return ['update.zip']
    })
    return { engine, updates, lifecycle }
  }

  it('stages an unattended update right after download and leaves the exit install to Squirrel', async () => {
    const { engine, updates, lifecycle } = mac(() => true)
    expect(await updates.download()).toBe('ready')
    expect(lifecycle.stageInstall).toHaveBeenCalledOnce()
    updates.installOnQuit(0)
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(lifecycle.quit).not.toHaveBeenCalled()
  })

  it('does not stage when the user has not chosen to install, since a staged update cannot be withdrawn', async () => {
    let enabled = false
    const { updates, lifecycle } = mac(() => enabled)
    expect(await updates.download()).toBe('ready')
    expect(lifecycle.stageInstall).not.toHaveBeenCalled()
    enabled = true
    updates.preferenceChanged()
    expect(lifecycle.stageInstall).toHaveBeenCalledOnce()
  })

  it('stages before saving on restart, then lets Squirrel quit and relaunch', async () => {
    const order: string[] = []
    const stageInstall = vi.fn(async () => { order.push('stage') })
    const { engine, updates, lifecycle } = mac(() => false, stageInstall)
    lifecycle.prepareRestart.mockImplementation(async () => { order.push('save') })
    engine.quitAndInstall.mockImplementation(() => { order.push('install') })
    expect(await updates.download()).toBe('ready')
    expect(await updates.restart()).toBe('restarting')
    expect(order).toEqual(['stage', 'save', 'install'])
    expect(engine.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
    expect(lifecycle.quit).not.toHaveBeenCalled()
  })

  it('stages a version once, sharing the background staging with a restart', async () => {
    let staged!: () => void
    const stageInstall = vi.fn(() => new Promise<void>(resolve => { staged = resolve }))
    const { updates } = mac(() => true, stageInstall)
    expect(await updates.download()).toBe('ready')
    const restart = updates.restart()
    staged()
    expect(await restart).toBe('restarting')
    expect(stageInstall).toHaveBeenCalledOnce()
  })

  it('keeps the editor untouched when Squirrel refuses the update, and stages afresh on retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stageInstall = vi.fn().mockRejectedValueOnce(new Error('code signature mismatch')).mockResolvedValueOnce(undefined)
    const { engine, updates, lifecycle } = mac(() => false, stageInstall)
    expect(await updates.download()).toBe('ready')
    expect(await updates.restart()).toBe('install-failed')
    expect(lifecycle.prepareRestart).not.toHaveBeenCalled()
    expect(engine.quitAndInstall).not.toHaveBeenCalled()
    expect(updates.status()).toEqual({ phase: 'ready', version: '0.2.0' })
    expect(await updates.restart()).toBe('restarting')
    expect(stageInstall).toHaveBeenCalledTimes(2)
  })
})

describe('which macOS builds can update themselves', () => {
  const developerId = [
    'Executable=/Applications/LMCut.app/Contents/MacOS/LMCut',
    'Authority=Developer ID Application: Example Ltd (AAAAAAAAAA)',
    'Authority=Developer ID Certification Authority',
    'Authority=Apple Root CA',
    'TeamIdentifier=AAAAAAAAAA',
  ].join('\n')
  const adHoc = ['Executable=/Applications/LMCut.app/Contents/MacOS/LMCut', 'Signature=adhoc', 'TeamIdentifier=not set'].join('\n')

  it('updates a Developer ID build Squirrel can replace', () => {
    expect(canSelfUpdateMac(developerId, true)).toBe(true)
  })

  it('leaves out ad-hoc builds, unsigned output and copies the user cannot write', () => {
    expect(canSelfUpdateMac(adHoc, true)).toBe(false)
    expect(canSelfUpdateMac('', true)).toBe(false)
    expect(canSelfUpdateMac(developerId, false)).toBe(false)
  })
})

describe('a staged macOS update', () => {
  it('reports itself staged so the dialog stops offering to skip it', async () => {
    const lifecycle = { installOnQuit: () => true, prepareRestart: vi.fn(), quit: vi.fn(), stageInstall: vi.fn(async () => {}) }
    const { engine, updates } = setup(lifecycle)
    engine.emit('update-available', { version: '0.2.0' })
    engine.downloadUpdate.mockImplementation(async () => {
      engine.emit('update-downloaded', { version: '0.2.0' })
      return ['update.zip']
    })
    expect(await updates.download()).toBe('ready')
    await vi.waitFor(() => expect(updates.status()).toEqual({ phase: 'ready', version: '0.2.0', staged: true }))
  })
})
