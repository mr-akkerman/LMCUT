// Keyboard over Editing's zones (ADR 0169 § Keyboard focus): the focus-cycle
// keys walk the zones both ways, Backquote fills Editing with the zone under
// the pointer and toggles back, and the preview's playback resources survive
// both being maximised and being hidden behind a maximised timeline.
import { expect, test, type Page } from '@playwright/test'

import { panelBody, invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

interface PreviewProbe {
  generation: number
  positionUs: number
  playing: boolean
  visible: boolean
  ownerCompositeCount: number
  presentedCompositeCount: number
}

const readProbe = (page: Page): Promise<PreviewProbe | null> =>
  page.evaluate(
    () =>
      (window as { __lmcutTest?: { previewResourceProbe?: () => PreviewProbe | null } })
        .__lmcutTest?.previewResourceProbe?.() ?? null,
  )

/** The zone holding the keyboard, by its focus region. */
const focusedZone = (page: Page): Promise<string | null> =>
  page.evaluate(
    () => document.activeElement?.closest('.editing-shell [data-focus-region]')?.getAttribute('data-focus-region') ?? null,
  )

const maximized = (page: Page): Promise<string | null> =>
  page.locator('.editing-shell').evaluate(el => el.getAttribute('data-maximized'))

async function setupEditor(page: Page, name: string): Promise<void> {
  await newProject(page, { parentFolder: tmpDir(`lmcut-${name}-proj-`), name, canvas: CANVAS })
  await expect(page.locator('.splash-screen')).toHaveCount(0, { timeout: 15_000 })
  await expect(panelBody(page, 'preview')).toBeVisible()
  await expect(panelBody(page, 'timeline')).toBeVisible()
}

test('focus cycles the zones both ways, and Backquote maximises the zone under the pointer', async () => {
  const { app, page } = await launchApp()
  try {
    await setupEditor(page, 'zones-focus')

    // A click on a non-editable surface hands the window the keyboard (the
    // cycle keys stay quiet inside text fields).
    await panelBody(page, 'preview').click()
    const before = await focusedZone(page)
    expect(before).toBe('preview')

    await page.keyboard.press('Control+Shift+Period')
    await expect.poll(() => focusedZone(page)).not.toBe(before)
    await page.keyboard.press('Control+Shift+Comma')
    await expect.poll(() => focusedZone(page)).toBe(before)

    const shellWidth = (await page.locator('.editing-shell').boundingBox())!.width
    await panelBody(page, 'preview').hover()
    await page.keyboard.press('Backquote')
    await expect.poll(() => maximized(page)).toBe('preview')
    await expect(panelBody(page, 'timeline')).toBeHidden()
    await expect
      .poll(async () => (await panelBody(page, 'preview').boundingBox())!.width / shellWidth)
      .toBeGreaterThan(0.9)

    await page.keyboard.press('Backquote')
    await expect.poll(() => maximized(page)).toBeNull()
    await expect(panelBody(page, 'timeline')).toBeVisible()
    await expect
      .poll(async () => (await panelBody(page, 'preview').boundingBox())!.width / shellWidth)
      .toBeLessThan(0.9)

    // The pointer decides, not the keyboard: the preview still holds focus.
    await panelBody(page, 'timeline').hover()
    await page.keyboard.press('Backquote')
    await expect.poll(() => maximized(page)).toBe('timeline')
    await expect(panelBody(page, 'preview')).toBeHidden()
    await page.keyboard.press('Escape')
    await expect.poll(() => maximized(page)).toBeNull()
  } finally {
    await app.close()
  }
})

test('the preview keeps its playback resources through a maximise and while hidden', async () => {
  const { app, page } = await launchApp()
  try {
    await setupEditor(page, 'zones-preview')
    await invokeCmd(page, 'add_color_layer', { tStartUs: 0, durationUs: 3_000_000 })
    await expect.poll(() => readProbe(page)).not.toBeNull()

    // Playing, so a re-created resource would show as a new generation and a
    // stalled clock.
    await page.locator('.transport-buttons button').nth(1).click()
    await expect.poll(async () => (await readProbe(page))?.playing ?? false).toBe(true)
    const start = (await readProbe(page))!

    await panelBody(page, 'preview').hover()
    await page.keyboard.press('Backquote')
    await expect.poll(() => maximized(page)).toBe('preview')
    await page.keyboard.press('Backquote')
    await expect.poll(() => maximized(page)).toBeNull()
    expect((await readProbe(page))!.generation).toBe(start.generation)

    // The timeline fills Editing: the preview is hidden, keeps its engine and
    // clock, and composes without presenting.
    await panelBody(page, 'timeline').hover()
    await page.keyboard.press('Backquote')
    await expect.poll(async () => (await readProbe(page))?.visible ?? true).toBe(false)
    const hidden = (await readProbe(page))!
    expect(hidden.generation).toBe(start.generation)
    await expect.poll(async () => (await readProbe(page))!.ownerCompositeCount).toBeGreaterThan(hidden.ownerCompositeCount)
    expect((await readProbe(page))!.presentedCompositeCount).toBe(hidden.presentedCompositeCount)
    await expect.poll(async () => (await readProbe(page))!.positionUs).toBeGreaterThan(hidden.positionUs)

    await page.keyboard.press('Backquote')
    await expect.poll(async () => (await readProbe(page))?.visible ?? false).toBe(true)
    await expect
      .poll(async () => (await readProbe(page))!.presentedCompositeCount)
      .toBeGreaterThan(hidden.presentedCompositeCount)
    expect((await readProbe(page))!.generation).toBe(start.generation)
  } finally {
    await app.close()
  }
})
