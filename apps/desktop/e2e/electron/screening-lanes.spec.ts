// Screening's lane strip (ADR 0169): the root's briefs as labelled marks that
// select on press, the main track's clips in the Edit row, a drag on the rows
// selecting a range and a click dropping it, and a press on the ruler seeking.
import { expect, test } from '@playwright/test'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }

test('shows briefs and clips on the lanes, selects a range and seeks', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-lanes-'), name: 'screening-lanes', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 2_000_000, durationUs: 2_000_000, color: RED })
    await invokeCmd(page, 'brief_create', { text: 'Tighten this cut', place: { kind: 'frame', composition_id: root.root_id, t_us: 1_000_000 } })
    await invokeCmd(page, 'brief_create', {
      text: 'Trim the pause',
      place: { kind: 'range', composition_id: root.root_id, t_us: 2_000_000, end_t_us: 3_000_000 },
    })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const briefsRow = lanes.getByRole('group', { name: 'Briefs' })
    const mark = briefsRow.getByRole('button', { name: /^Brief 1 at .*: Tighten this cut$/ })
    const span = briefsRow.getByRole('button', { name: /^Brief 2, .*: Trim the pause$/ })
    await expect(mark).toBeVisible()
    await expect(span).toBeVisible()
    await mark.click()
    await expect(mark).toHaveAttribute('aria-pressed', 'true')
    await expect(span).toHaveAttribute('aria-pressed', 'false')

    const editRow = lanes.getByRole('group', { name: 'Film' })
    await expect(editRow.getByRole('img')).toHaveCount(2)

    // A drag across the Edit row selects a range; a click there drops it.
    const row = (await editRow.boundingBox())!
    const y = row.y + row.height / 2
    await page.mouse.move(row.x + row.width * 0.2, y)
    await page.mouse.down()
    await page.mouse.move(row.x + row.width * 0.6, y, { steps: 5 })
    await page.mouse.up()
    const range = lanes.getByRole('img', { name: /^Selected range / })
    await expect(range).toBeVisible()
    await page.mouse.click(row.x + row.width * 0.8, y)
    await expect(range).toHaveCount(0)

    // A press on the ruler seeks: later on the strip is later in the film.
    const playhead = lanes.getByTestId('screening-playhead')
    const ruler = (await lanes.locator('.screening-ruler').boundingBox())!
    const pressRuler = async (fraction: number): Promise<number> => {
      const before = await playhead.getAttribute('data-t-us')
      await page.mouse.click(ruler.x + ruler.width * fraction, ruler.y + ruler.height / 2)
      await expect(playhead).not.toHaveAttribute('data-t-us', before ?? '')
      return Number(await playhead.getAttribute('data-t-us'))
    }
    const late = await pressRuler(0.75)
    const early = await pressRuler(0.25)
    expect(early).toBeLessThan(late)
  } finally {
    await app.close()
  }
})
