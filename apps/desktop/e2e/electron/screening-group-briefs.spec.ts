// A brief inside a Group on Screening's lane strip (ADR 0165 § Places, ADR
// 0169): the Group is placed twice in the film, so the brief has a mark at
// each instance; a press on the second selects the brief and seeks the
// player to that instance's time. The Group and its second instance come
// over MCP, the brief through the user's IPC.
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
/** On the 30 fps grid: the brief 1 s into the Group, the second instance at 4 s. */
const BRIEF_AT = 1_000_000
const SECOND_AT = 4_000_000

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }

test('a brief inside a Group is marked at each instance, and a press seeks to that one', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-group-briefs-'), name: 'group-briefs', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const clip = await invokeCmd<string>(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Group briefs test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      const r = await client!.callTool({ name, arguments: args })
      expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).not.toBe(true)
      return JSON.parse((r.content as Array<{ text: string }>)[0]!.text) as T
    }
    const group = await call<{ composition_id: string; layer_id: string }>('create_group', { layer_ids: [clip] })
    const second = (await call<{ layers: Array<{ layer_id: string }> }>('add_layers', {
      layers: [{ t_start_us: SECOND_AT, content: { kind: 'group', composition_id: group.composition_id } }],
    })).layers[0]!.layer_id
    await invokeCmd(page, 'brief_create', { text: 'Warm this shot', place: { kind: 'frame', composition_id: group.composition_id, t_us: BRIEF_AT } })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    const lanes = page.getByRole('region', { name: 'Lanes' })
    const marks = lanes.getByRole('group', { name: 'Briefs' }).getByRole('button', { name: /^Brief 1 at .*: Warm this shot$/ })
    await expect(marks).toHaveCount(2)
    await expect(marks.nth(0)).toHaveAttribute('data-instance', group.layer_id)
    await expect(marks.nth(1)).toHaveAttribute('data-instance', second)

    await marks.nth(1).click()
    await expect(marks.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(lanes.getByTestId('screening-playhead')).toHaveAttribute('data-t-us', String(SECOND_AT + BRIEF_AT))
  } finally {
    await client?.close()
    await app.close()
  }
})
