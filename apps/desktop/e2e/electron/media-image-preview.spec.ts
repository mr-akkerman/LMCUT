import { test, expect } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchApp, newProject, importAndPlaceMedia, invokeCmd, tmpDir, rootSummary } from './helpers/driver'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE = path.resolve(__dirname, '../fixtures/media/test_chart_320x240.png')
const MANIFEST = path.resolve(__dirname, '../fixtures/media/test_chart_320x240_manifest.json')

type Static = { mode: 'Static'; value: number }
type Transform = {
  position: { mode: 'XY'; x: Static; y: Static }
  scale_x: Static; scale_y: Static; rotation_deg: Static; anchor_x: Static; anchor_y: Static
}

test.describe('still image media preview', () => {
  test.skip(!existsSync(FIXTURE) || !existsSync(MANIFEST), `image fixture or its manifest not found at ${FIXTURE} / ${MANIFEST} (run: cd apps/desktop/e2e && npm run fixtures)`)

  test('shows an imported image thumbnail and composites it in the live preview', async () => {
    const { app, page } = await launchApp()
    try {
      const PROJECT_PARENT = tmpDir('lmcut-e2e-image-preview-')
      const PROJECT_NAME = 'e2e-image-preview-' + Date.now()
      await newProject(page, {
        parentFolder: PROJECT_PARENT,
        name: PROJECT_NAME,
        canvas: { width: 640, height: 480, fpsNum: 30, fpsDen: 1 },
      })

      const placed = await importAndPlaceMedia(page, { mediaAbsPath: FIXTURE, tStartUs: 0 })
      expect(placed.kind).toBe('Image')

      const summary = await rootSummary<{
        tracks: Array<{ layers: Array<{ id: string; params: { kind: string } }> }>
      }>(page)
      const layer = summary.tracks.flatMap((t) => t.layers).find((l) => l.id === placed.layerId)
      expect(layer?.params.kind).toBe('ImageOverlay')

      // Sample the red patch where the layer's own transform puts it, so the
      // check follows the placement rule (docs/data-model.md#transform) and
      // proves only that the preview composites the still there.
      const chart = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
        width: number; height: number; patches: Array<{ id: string; x: number; y: number; w: number; h: number; rgb: number[] }>
      }
      const red = chart.patches.find((p) => p.id === 'red')!
      await invokeCmd(page, 'project_save')
      const saved = JSON.parse(readFileSync(path.join(PROJECT_PARENT, PROJECT_NAME, 'project.json'), 'utf8')) as {
        root_id: string
        compositions: Record<string, { tracks: Array<{ layers: Array<{ id: string; params: { transform: Transform } }> }> }>
      }
      const t = saved.compositions[saved.root_id]!.tracks.flatMap((tr) => tr.layers)
        .find((l) => l.id === placed.layerId)!.params.transform
      expect(t.position.mode).toBe('XY')
      // The point below reads each channel's static value; a keyframed channel
      // has none, and sampling an undefined point would only time out.
      const channels = { x: t.position.x, y: t.position.y, scale_x: t.scale_x, scale_y: t.scale_y,
        rotation_deg: t.rotation_deg, anchor_x: t.anchor_x, anchor_y: t.anchor_y }
      for (const [name, channel] of Object.entries(channels)) {
        expect(channel.mode, `transform.${name} of a freshly placed image is static`).toBe('Static')
      }
      expect(t.rotation_deg.value).toBe(0)
      const toComposite = (x: number, y: number) => ({
        x: t.position.x.value + (x - chart.width * t.anchor_x.value) * t.scale_x.value,
        y: t.position.y.value + (y - chart.height * t.anchor_y.value) * t.scale_y.value,
      })
      const at = toComposite(red.x + red.w / 2, red.y + red.h / 2)
      expect(Number.isFinite(at.x) && Number.isFinite(at.y), `red patch maps to ${JSON.stringify(at)}`).toBe(true)

      const thumb = page.locator('.media-item-thumb .media-thumbnail img')
      await expect(thumb).toBeVisible()
      await expect(thumb).toHaveAttribute('src', /^lmcut-media:\/\//)
      await expect.poll(() => thumb.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

      let sample: { r: number; g: number; b: number; a: number; nonTransparent: number; maxA: number } | null = null
      const deadline = Date.now() + 30000
      while (Date.now() < deadline) {
        const maybeSample = await page.evaluate(async ({ x, y }) => {
          try {
            const hook = (window as any).__lmcutTest
            hook.lmcutSeekUs(0)
            const sample = await hook.lmcutSampleComposite(x, y)
            if (sample.nonTransparent <= 0 || sample.maxA !== 255) return null
            return sample
          } catch {
            return null
          }
        }, at) as typeof sample
        if (maybeSample) {
          sample = maybeSample
          break
        }
        await page.waitForTimeout(250)
      }
      const [r, g, b] = red.rgb
      expect(sample).toMatchObject({ r, g, b, a: 255 })
    } finally {
      await app.close()
    }
  })
})
