// Editing's inspector (ADR 0169): sections Frame, Time and Effects. Effects
// holds the clip's fades and its effect chain together, an effect added there
// lands on the clip, and its cards reorder by pointer as one undo step.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test, type Page } from '@playwright/test'

import { importAndPlaceMedia, invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const IMAGE = path.join(
  process.env.LMCUT_TEST_MEDIA || path.resolve(__dirname, '../fixtures/media'),
  'test_chart_320x240.png',
)
const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

interface Root { tracks: Array<{ id: string; role?: string | null; layers: Array<{ id: string; effects?: Array<{ id: string; kind: string }> }> }> }

const effectKindsOf = async (page: Page, layerId: string) =>
  (await rootSummary<Root>(page)).tracks.flatMap((t) => t.layers).find((l) => l.id === layerId)?.effects?.map((e) => e.kind) ?? []

const effectIdsOf = async (page: Page, layerId: string) =>
  (await rootSummary<Root>(page)).tracks.flatMap((t) => t.layers).find((l) => l.id === layerId)?.effects?.map((e) => e.id) ?? []

test('the inspector: Frame, Time and Effects, the chain beside the fades', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-inspector-'), name: 'editing-inspector', canvas: CANVAS })
    // The hook places on a fresh track the default A/B Roll view hides, so the
    // clip to select goes on the A-roll.
    const { mediaId } = await importAndPlaceMedia(page, { mediaAbsPath: IMAGE })
    const aRoll = (await rootSummary<Root>(page)).tracks.find((t) => t.role === 'a-roll')!
    const layerId = await invokeCmd<string>(page, 'add_media_layer', { trackId: aRoll.id, mediaId, tStartUs: 0 })

    await expect(page.locator('.editing-shell')).toBeVisible()

    await page.locator(`.editing-timeline [data-layer-id="${layerId}"]`).click()
    const inspector = page.getByTestId('editing-inspector')
    await expect(inspector).toBeVisible()

    // The three sections lead, in order, under their inspector names.
    const sections = inspector.locator('.attribute-panel > .prop-section')
    await expect(sections.nth(0)).toHaveAttribute('aria-label', 'Frame')
    await expect(sections.nth(1)).toHaveAttribute('aria-label', 'Time')
    await expect(sections.nth(2)).toHaveAttribute('aria-label', 'Effects')
    await expect(inspector.getByRole('region', { name: 'Transform' })).toHaveCount(0)

    // Effects carries the fades and the chain together, once.
    const effects = inspector.getByRole('region', { name: 'Effects' })
    await expect(effects).toHaveCount(1)
    await expect(effects.getByText('Fade-in duration')).toBeVisible()
    await expect(effects.getByText('Fade-out duration')).toBeVisible()
    await expect(effects.getByText('No effects on this clip yet.')).toBeVisible()

    // Adding an effect from the section puts it on the clip and shows its card.
    await effects.getByTestId('effect-add').click()
    await page.getByTestId('effect-pick-blur').click()
    await expect.poll(() => effectKindsOf(page, layerId)).toEqual(['blur'])
    await expect(effects.getByRole('button', { name: 'Collapse Blur' })).toBeVisible()
  } finally {
    await app.close()
  }
})

test('effect cards reorder by pointer, as one undo step', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-fx-order-'), name: 'editing-fx-order', canvas: CANVAS })
    const layerId = await invokeCmd<string>(page, 'add_color_layer', { tStartUs: 0, durationUs: 3_000_000 })
    const effectIds: string[] = []
    for (const kind of ['blur', 'chromakey', 'blur']) {
      effectIds.push(await invokeCmd<string>(page, 'add_effect', { layerId, kind }))
    }
    await page.evaluate((id) => (window as any).__lmcutTest.revealLayer({ layerId: id }), layerId)
    await page.getByTestId('effect-drag-0').waitFor({ state: 'visible' })
    expect(await effectIdsOf(page, layerId)).toEqual(effectIds)
    // The inspector maximised, so the three cards are on screen together.
    await page.getByTestId('editing-inspector').hover()
    await page.keyboard.press('Backquote')
    await expect(page.locator('.editing-shell')).toHaveAttribute('data-maximized', 'attribute')
    await page.getByTestId('effect-row-2').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('effect-drag-0')).toBeInViewport()

    // Card 0 below card 2: the gesture shows its target and commits nothing
    // until the pointer is released.
    const grip = await page.getByTestId('effect-drag-0').boundingBox()
    const lastRow = await page.getByTestId('effect-row-2').boundingBox()
    if (!grip || !lastRow) throw new Error('effect cards not laid out')
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
    await page.mouse.down()
    await page.mouse.move(lastRow.x + 30, lastRow.y + lastRow.height - 2, { steps: 8 })
    await expect(page.getByTestId('effect-row-2')).toHaveClass(/prop-effect-row--drop-after/)
    expect(await effectIdsOf(page, layerId)).toEqual(effectIds)
    await page.mouse.up()

    const reordered = [effectIds[1]!, effectIds[2]!, effectIds[0]!]
    await expect.poll(() => effectIdsOf(page, layerId)).toEqual(reordered)
    await invokeCmd(page, 'project_undo', {})
    await expect.poll(() => effectIdsOf(page, layerId)).toEqual(effectIds)
    await invokeCmd(page, 'project_redo', {})
    await expect.poll(() => effectIdsOf(page, layerId)).toEqual(reordered)
  } finally {
    await app.close()
  }
})
