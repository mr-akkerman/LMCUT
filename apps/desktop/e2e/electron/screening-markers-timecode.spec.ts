// Screening's lane strip draws the root's markers, read-only, and the player
// carries the film's timecode (ADR 0169): markers an agent adds over MCP land
// on the Markers row, a double-click on one seeks the player there, and the
// timecode under the player reads the seeked frame and the film's length.
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const FILM_US = 4_000_000
/** On the 30 fps grid. */
const CUT_AT = 1_000_000
const VO_AT = 2_000_000
const VO_END = 3_000_000

interface Root { tracks: Array<{ id: string; role?: string | null }> }

test('markers added over MCP are on the lane; a double-click seeks and the timecode follows', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-screening-markers-'), name: 'screening-markers', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: FILM_US, color: { r: 200, g: 40, b: 40, a: 255 } })

    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Markers test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    for (const args of [
      { t_us: CUT_AT, label: 'cut here', color: { r: 255, g: 136, b: 0, a: 255 } },
      { t_us: VO_AT, t_end_us: VO_END, label: 'needs VO', color: { r: 34, g: 204, b: 85, a: 255 } },
    ]) {
      const r = await client.callTool({ name: 'add_marker', arguments: args })
      expect(r.isError, JSON.stringify(r.content)).not.toBe(true)
    }

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const markersRow = lanes.getByRole('group', { name: 'Markers' })
    const cut = markersRow.getByRole('button', { name: 'Marker at 00:00:01:00: cut here' })
    const vo = markersRow.getByRole('button', { name: 'Marker, 00:00:02:00–00:00:03:00: needs VO' })
    await expect(cut).toBeVisible()
    await expect(vo).toBeVisible()

    const playhead = lanes.getByTestId('screening-playhead')
    const timecode = page.getByRole('timer', { name: 'Film timecode' })
    await expect(timecode).toHaveText('00:00:00:00 / 00:00:04:00')

    await vo.dblclick()
    await expect(playhead).toHaveAttribute('data-t-us', String(VO_AT))
    await expect(timecode).toHaveText('00:00:02:00 / 00:00:04:00')

    await cut.click()
    await expect(playhead).toHaveAttribute('data-t-us', String(CUT_AT))
    await expect(timecode).toHaveText('00:00:01:00 / 00:00:04:00')

    // Read-only: a drag that starts on a marker neither selects a range on the
    // lane nor seeks to where it was let go; the playhead stays on the marker.
    const from = (await cut.boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 + 120, from.y + from.height / 2, { steps: 5 })
    await page.mouse.up()
    await expect(playhead).toHaveAttribute('data-t-us', String(CUT_AT))
    await expect(timecode).toHaveText('00:00:01:00 / 00:00:04:00')
    // A press after the drag is the witness that the drag was handled; a
    // press on a marker keeps a range, so one the drag made would show now.
    await vo.click()
    await expect(playhead).toHaveAttribute('data-t-us', String(VO_AT))
    await expect(lanes.getByTestId('screening-range')).toHaveCount(0)
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
