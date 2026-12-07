// Screening's Versions tab (ADR 0169): the checkpoints newest first with who
// made each, an agent session's checkpoint included; Restore is unavailable
// while the session holds the history and says why; once it ends, Restore
// asks first, brings the checkpoint's state back, and Undo returns the state
// before the restore.
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
const BLUE = { r: 40, g: 40, b: 200, a: 255 }

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null; layers: Array<{ id: string }> }> }

const clipCount = async (page: Parameters<typeof rootSummary>[0]) =>
  (await rootSummary<Root>(page)).tracks.reduce((n, t) => n + t.layers.length, 0)

test('versions list checkpoints newest first, hold Restore under the agent lock, and restore undoably', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-versions-'), name: 'versions', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 1_000_000, color: RED })
    await invokeCmd(page, 'project_create_checkpoint', { label: 'One red clip' })
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 1_000_000, durationUs: 1_000_000, color: BLUE })
    expect(await clipCount(page)).toBe(2)

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await page.getByRole('tab', { name: 'Versions' }).click()
    const list = page.getByRole('list', { name: 'Checkpoints' })
    const row = (label: string) => list.getByRole('listitem').filter({ hasText: label })
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await expect(row('One red clip')).toContainText('Made by you')

    // An agent session checkpoints as it begins and takes the history lock.
    // Neither changes the project, so the tab hears of them from the agent
    // activity.
    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Versions test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    expect((await client.callTool({ name: 'begin_agent_session', arguments: { reason: 'Tighten the intro' } })).isError).not.toBe(true)
    await expect.poll(async () => (await invokeCmd<{ session: { reason: string } | null }>(page, 'agent_activity_snapshot', {})).session?.reason).toBe('Tighten the intro')
    // The session's checkpoint listed is the renderer having heard of it.
    await expect(list.getByRole('listitem')).toHaveCount(2)
    // The session leaves the user in Screening, on the same tab.
    await expect(page.locator('.screening-shell')).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Versions' })).toHaveAttribute('aria-selected', 'true')

    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(list.getByRole('listitem').first()).toContainText('Pre-agent: Tighten the intro')
    await expect(list.getByRole('listitem').first()).toContainText('Made by agent “Versions test agent”')
    await expect(page.getByText('Restore is unavailable while an agent session holds the history: Tighten the intro')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Restore “One red clip”' })).toBeDisabled()

    expect((await client.callTool({ name: 'end_agent_session', arguments: {} })).isError).not.toBe(true)
    const restore = page.getByRole('button', { name: 'Restore “One red clip”' })
    await expect(restore).toBeEnabled()

    // Restore asks first; Cancel keeps the project as it is.
    await restore.click()
    const dialog = page.getByRole('dialog', { name: 'Restore “One red clip”?' })
    await expect(dialog).toContainText('Undo brings back the project as it is now')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    expect(await clipCount(page)).toBe(2)

    await restore.click()
    await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Restored “One red clip”. Undo brings back the state before it.')).toBeVisible()
    await expect.poll(() => clipCount(page)).toBe(1)
    // The checkpoint stays.
    await expect(row('One red clip')).toHaveCount(1)

    await invokeCmd(page, 'project_undo', {})
    await expect.poll(() => clipCount(page)).toBe(2)
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
