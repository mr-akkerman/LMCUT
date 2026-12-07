// A press on a splitter of Editing's fixed layout releases the field being
// edited, as a press anywhere outside a field does (ADR 0041).
import { expect, test } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }

interface Root { tracks: Array<{ id: string; role?: string | null }> }

test('a splitter press releases the inspector field being edited', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-splitter-'), name: 'editing-splitter', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const clipId = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await page.locator(`.editing-timeline [data-layer-id="${clipId}"]`).click()
    const field = page.getByTestId('editing-inspector').locator('input').first()

    for (const name of ['Resize the timeline', 'Resize the inspector']) {
      await field.click()
      await expect(field).toBeFocused()
      const splitter = page.getByRole('separator', { name })
      const b = (await splitter.boundingBox())!
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.down()
      await page.mouse.up()
      await expect(field).not.toBeFocused()
    }
  } finally {
    await app.close()
  }
})
