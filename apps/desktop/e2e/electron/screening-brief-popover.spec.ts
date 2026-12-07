// The new-brief popover (ADR 0165, ADR 0169): N opens it on the frame under
// the playhead, Place writes the brief there — it shows on the lane strip and
// on the player, selected — and Esc closes the popover without placing.
// Choosing Point with none set arms the player: a click on the frame sets it
// while the popover stays open.
import { expect, test } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }

test('N places a frame brief that shows on the lanes and the player', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-brief-popover-'), name: 'brief-popover', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    await expect(lanes.getByRole('button', { name: 'New brief' })).toBeVisible()

    // Esc closes the popover and places nothing.
    await page.keyboard.press('n')
    const popover = page.getByTestId('brief-composer')
    await expect(popover).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)

    await page.keyboard.press('n')
    await expect(popover).toBeVisible()
    await expect(popover.getByRole('radio', { name: /^Frame/ })).toHaveAttribute('aria-checked', 'true')
    const text = popover.getByRole('textbox', { name: 'Brief text' })
    await expect(text).toBeFocused()
    await text.fill('Warm up the colour here')
    await popover.getByRole('button', { name: 'Place' }).click()
    await expect(popover).toHaveCount(0)

    const mark = lanes.getByRole('group', { name: 'Briefs' }).getByRole('button', { name: /^Brief 1 at .*: Warm up the colour here$/ })
    await expect(mark).toBeVisible()
    await expect(mark).toHaveAttribute('aria-pressed', 'true')
    // The player's corner lists the frame brief on the frame on screen.
    const here = page.getByRole('group', { name: 'Briefs at this moment' })
    await expect(here.getByRole('button', { name: 'Brief 1: Warm up the colour here' })).toBeVisible()

    const briefs = await invokeCmd<Array<{ text: string; place: { kind: string; composition_id: string } }>>(page, 'briefs_list')
    expect(briefs.map((b) => [b.text, b.place.kind, b.place.composition_id])).toEqual([
      ['Warm up the colour here', 'frame', root.root_id],
    ])
  } finally {
    await app.close()
  }
})

test('Point arms the player, and the click on the frame places a point brief', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-brief-point-'), name: 'brief-point', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await page.getByRole('region', { name: 'Lanes' }).getByRole('button', { name: 'New brief' }).click()
    const popover = page.getByTestId('brief-composer')
    await expect(popover).toBeVisible()
    const point = popover.getByRole('radio', { name: /^Point/ })
    await point.click()
    await expect(point).toContainText('Click the frame on the player to set the point.')
    await expect(popover.getByRole('button', { name: 'Place' })).toBeDisabled()

    // Inside the frame whatever the letterbox: near the canvas centre.
    const box = (await page.locator('.screening-player canvas').first().boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(popover).toBeVisible()
    // By test id: the open popover hides the page around it from the
    // accessibility tree.
    await expect(page.getByTestId('brief-pin-pending')).toBeVisible()
    await expect(point).not.toContainText('Click the frame')

    await popover.getByRole('textbox', { name: 'Brief text' }).fill('Blur this logo')
    await popover.getByRole('button', { name: 'Place' }).click()
    await expect(popover).toHaveCount(0)
    const pin = page.getByRole('button', { name: 'Brief 1: Blur this logo' })
    await expect(pin).toBeVisible()
    await expect(pin).toHaveAttribute('aria-pressed', 'true')
    // The point was used: no hollow pin waits for another brief.
    await expect(page.getByRole('img', { name: 'Point for a new brief' })).toHaveCount(0)
  } finally {
    await app.close()
  }
})
