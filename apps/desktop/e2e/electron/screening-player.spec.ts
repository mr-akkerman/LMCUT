// Screening's player (ADR 0169): a point brief on the frame on screen shows
// as a numbered pin that selects on press; an Alt click on the frame sets the
// pending point of a new brief, drawn hollow, and Esc clears it.
import { expect, test } from '@playwright/test'

import { invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

test('marks a point brief on the frame and sets a point anchor', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-'), name: 'screening-player', canvas: CANVAS })
    await invokeCmd(page, 'add_text_layer', { tStartUs: 0, durationUs: 2_000_000, content: 'Title' })
    const summary = await invokeCmd<{ root_id: string }>(page, 'project_summary')
    await invokeCmd(page, 'brief_create', {
      text: 'Move the title up',
      place: { kind: 'point', composition_id: summary.root_id, t_us: 0, x: 0.5, y: 0.5 },
    })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const pin = page.getByRole('button', { name: 'Brief 1: Move the title up' })
    await expect(pin).toBeVisible()
    await expect(pin).toHaveText('1')
    await pin.click()
    await expect(pin).toHaveAttribute('aria-pressed', 'true')

    // Inside the frame whatever the letterbox: near the canvas centre.
    const box = (await page.locator('.screening-player canvas').first().boundingBox())!
    await page.keyboard.down('Alt')
    await page.mouse.click(box.x + box.width / 2 - 40, box.y + box.height / 2 - 20)
    await page.keyboard.up('Alt')
    const hollow = page.getByRole('img', { name: 'Point for a new brief' })
    await expect(hollow).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(hollow).toHaveCount(0)
  } finally {
    await app.close()
  }
})
