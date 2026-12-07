// The selection bar of Editing's fixed layout (ADR 0169): selecting a clip
// shows its actions, taken from the command registry, in the timeline zone's
// header strip. The property under test is where they stand: never over the
// ruler, a lane or a track row, so every lane stays pressable. Every action
// stays reachable, inline or in the "…" menu; the bar is one Tab away from
// the clip; and an action that empties the selection leaves the keyboard on
// the timeline zone, not on the page (ADR 0041).
import { expect, test, type Locator, type Page } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const RED = { r: 200, g: 40, b: 40, a: 255 }
/** The bar's actions in the registry's order, by their accessible names. */
const ACTIONS = ['Split', 'Ripple delete', 'Link', 'Group', 'Transition', 'Retime', 'New agent task']
/** Everything the timeline draws above and among the tracks. */
const LANES = [
  'timeline-ruler',
  'timeline-brief-lane',
  'timeline-marker-lane',
  'timeline-review-lane',
  'timeline-drop-strip',
  'timeline-track-viewport',
]

interface Root { tracks: Array<{ id: string; role?: string | null; layers: Array<{ id: string }> }> }
interface Box { x: number; y: number; width: number; height: number }

async function box(locator: Locator): Promise<Box> {
  const b = await locator.boundingBox()
  if (!b) throw new Error('no layout box')
  return b
}

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** The boxes of the lanes on screen in the timeline zone; at least the ruler,
 *  the drop strip and the tracks are always there. */
async function laneBoxes(page: Page): Promise<Array<{ id: string; box: Box }>> {
  const out: Array<{ id: string; box: Box }> = []
  for (const id of LANES) {
    const lane = page.locator(`.editing-timeline [data-testid="${id}"]`)
    if ((await lane.count()) === 0) continue
    const b = await lane.first().boundingBox()
    if (b && b.width > 0 && b.height > 0) out.push({ id, box: b })
  }
  expect(out.map((l) => l.id)).toEqual(expect.arrayContaining(['timeline-ruler', 'timeline-drop-strip', 'timeline-track-viewport']))
  return out
}

test('the selection bar stands in the header, over no lane; every action reachable; Split, a brief and Ripple delete from it', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-selection-bar-'), name: 'selection-bar', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const clipId = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await expect(page.locator('.editing-shell')).toBeVisible()
    const bar = page.getByRole('toolbar', { name: 'Selection actions' })
    await expect(bar).toHaveCount(0)

    const clip = page.locator(`.editing-timeline [data-layer-id="${clipId}"]`)
    await clip.click()
    await expect(bar).toBeVisible()

    // In the header strip, over no lane and no track row.
    const at = await box(bar)
    const header = await box(page.locator('.editing-timeline-header'))
    expect(at.y).toBeGreaterThanOrEqual(header.y)
    expect(at.y + at.height).toBeLessThanOrEqual(header.y + header.height)
    for (const lane of await laneBoxes(page)) {
      expect(overlaps(at, lane.box), `the bar overlaps ${lane.id}`).toBe(false)
    }
    expect(overlaps(at, await box(clip))).toBe(false)

    // Every action reachable: the inline buttons lead in the registry's
    // order, and the "…" menu holds exactly the rest.
    const inline = await bar.locator('button[data-command]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
    expect(inline).toEqual(ACTIONS.slice(0, inline.length))
    const more = bar.getByRole('button', { name: 'More selection actions' })
    if (inline.length < ACTIONS.length) {
      await more.click()
      await expect(page.getByRole('menuitem')).toHaveCount(ACTIONS.length - inline.length)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('menuitem')).toHaveCount(0)
    } else {
      await expect(more).toHaveCount(0)
    }
    // The tooltip is the command's own label and key; Link wants two clips,
    // greyed by the command's own gate.
    await expect(bar.getByRole('button', { name: 'Split', exact: true })).toHaveAttribute('title', /^Split at playhead \(.+\)$/)
    if (inline.includes('Link')) await expect(bar.getByRole('button', { name: 'Link', exact: true })).toBeDisabled()

    // Selecting does not move the tracks: the header strip was already there.
    const viewportBefore = await box(page.locator('.editing-timeline [data-testid="timeline-track-viewport"]'))
    await page.keyboard.press(`${MOD}+Shift+A`)
    await expect(bar).toHaveCount(0)
    expect((await box(page.locator('.editing-timeline [data-testid="timeline-track-viewport"]'))).y).toBe(viewportBefore.y)

    // One Tab from the clicked clip reaches the bar; Enter runs the focused
    // action. Split cuts the selected clip at the playhead.
    await clip.click()
    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Tab')
    await expect(bar.getByRole('button', { name: 'Split', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect
      .poll(async () => (await rootSummary<Root>(page)).tracks.find((t) => t.id === aRoll.id)!.layers.length)
      .toBe(2)

    // "New agent task" opens the new-brief popover on the selected clip.
    await clip.click()
    await expect(bar).toBeVisible()
    const brief = bar.getByRole('button', { name: 'New agent task' })
    if ((await brief.count()) > 0) await brief.click()
    else {
      await more.click()
      await page.getByRole('menuitem', { name: /New brief on the selected clip/ }).click()
    }
    const popover = page.getByTestId('brief-composer')
    await expect(popover).toBeVisible()
    await expect(popover.getByRole('radio', { name: /^Clip/ })).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)

    // Ripple delete from the bar empties the selection, and the bar with it;
    // the keyboard stays on the timeline zone.
    await clip.click()
    await page.keyboard.press('Tab')
    await page.keyboard.press('ArrowRight')
    const ripple = bar.getByRole('button', { name: 'Ripple delete', exact: true })
    await expect(ripple).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(bar).toHaveCount(0)
    await expect(page.locator('.editing-shell [data-focus-region="timeline"]')).toBeFocused()
  } finally {
    await app.close()
  }
})
