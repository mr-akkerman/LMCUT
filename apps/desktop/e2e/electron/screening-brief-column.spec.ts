// Screening's Briefs tab (ADR 0165, ADR 0169): a card per brief with its
// status; a card press selects the brief on the lane strip and seeks to it, a
// lane mark press selects its card; the user edits, closes, reopens and,
// after a confirmation, deletes a brief from its card. An agent question shows
// as its own card and is answered there with a brief at its place.
import { expect, test } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const RED = { r: 200, g: 40, b: 40, a: 255 }
/** On the 30 fps grid: frame 12. */
const SECOND_AT = 400_000

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }

test('brief cards select with the lane strip, and the user edits, closes and deletes from them', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-brief-column-'), name: 'brief-column', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })
    await invokeCmd(page, 'brief_create', { text: 'Tighten this cut', place: { kind: 'frame', composition_id: root.root_id, t_us: 1_000_000 } })
    await invokeCmd(page, 'brief_create', { text: 'Warm the colour', place: { kind: 'frame', composition_id: root.root_id, t_us: SECOND_AT } })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await page.getByRole('tab', { name: 'Briefs' }).click()
    const list = page.getByRole('list', { name: 'Briefs and agent questions' })
    await expect(list.getByRole('listitem')).toHaveCount(2)
    const headName = (n: number) => new RegExp(`^Brief ${n}, `)
    const head = (n: number) => list.getByRole('button', { name: headName(n) })
    // `has` is resolved inside each item, so it names the head from the page.
    const card = (n: number) => list.getByRole('listitem').filter({ has: page.getByRole('button', { name: headName(n) }) })
    await expect(card(1)).toContainText('Waiting for agent')
    await expect(card(1)).toContainText('Tighten this cut')

    // A card press selects the brief on the lane strip and seeks to it.
    const briefsRow = page.getByRole('region', { name: 'Lanes' }).getByRole('group', { name: 'Briefs' })
    await head(2).click()
    await expect(head(2)).toHaveAttribute('aria-pressed', 'true')
    await expect(briefsRow.getByRole('button', { name: /^Brief 2 at / })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('screening-playhead')).toHaveAttribute('data-t-us', String(SECOND_AT))

    // A lane mark press selects its card.
    await briefsRow.getByRole('button', { name: /^Brief 1 at / }).click()
    await expect(head(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(head(2)).toHaveAttribute('aria-pressed', 'false')

    // Edit: the new text reaches the lane mark.
    await card(1).getByRole('button', { name: 'Edit', exact: true }).click()
    const text = card(1).getByRole('textbox', { name: 'Brief text' })
    await expect(text).toBeFocused()
    await text.fill('Tighten this cut more')
    await card(1).getByRole('button', { name: 'Save' }).click()
    await expect(briefsRow.getByRole('button', { name: /^Brief 1 at .*: Tighten this cut more$/ })).toBeVisible()

    // Close, then reopen.
    await card(1).getByRole('button', { name: 'Close' }).click()
    await expect(card(1)).toContainText('Closed')
    await card(1).getByRole('button', { name: 'Reopen' }).click()
    await expect(card(1)).toContainText('Waiting for agent')
    await expect(card(1).getByRole('button', { name: 'Reopen' })).toHaveCount(0)

    // Delete asks first; Cancel keeps the brief.
    await card(2).getByRole('button', { name: 'Delete' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete brief 2?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await card(2).getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('dialog', { name: 'Delete brief 2?' }).getByRole('button', { name: 'Delete brief' }).click()
    await expect(list.getByRole('listitem')).toHaveCount(1)
    await expect(briefsRow.getByRole('button', { name: /^Brief 2 at / })).toHaveCount(0)

    const briefs = await invokeCmd<Array<{ text: string; status: string }>>(page, 'briefs_list')
    expect(briefs.map((b) => [b.text, b.status])).toEqual([['Tighten this cut more', 'open']])
  } finally {
    await app.close()
  }
})

test('an agent question is its own card and is answered there with a brief at its place', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launchApp()
  let client: Client | null = null
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-brief-question-'), name: 'brief-question', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    await invokeCmd(page, 'add_color_layer', { trackId: aRoll.id, tStartUs: 0, durationUs: 2_000_000, color: RED })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await page.getByRole('tab', { name: 'Briefs' }).click()
    await expect(page.getByText('No briefs yet')).toBeVisible()

    const info = await page.evaluate(() => (window as any).api.mcp.getInfo()) as { url: string; bearer_token: string }
    client = new Client({ name: 'Question test agent', version: '1.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(info.url), { requestInit: { headers: { Authorization: `Bearer ${info.bearer_token}` } } }))
    const created = await client.callTool({ name: 'create_tacks', arguments: { tacks: [{ label: 'Keep the breath?', body: 'The pause runs long.', kind: 'question', t_us: 0, t_end_us: 1_000_000 }] } })
    expect(created.isError).not.toBe(true)

    const question = page.getByTestId('question-card')
    await expect(question).toContainText('Agent question')
    await expect(question).toContainText('Keep the breath?')
    await question.getByRole('button', { name: 'Answer' }).click()
    await question.getByRole('textbox', { name: 'Your answer' }).fill('Keep it, trim the end')
    await question.getByRole('button', { name: 'Send answer' }).click()

    // The answer is a brief at the question's place, selected, and listed
    // under the question, which stays open for the agent.
    await expect(question.getByRole('button', { name: 'Brief 1' })).toBeVisible()
    const answerHead = page.getByRole('list', { name: 'Briefs and agent questions' }).getByRole('button', { name: /^Brief 1, / })
    await expect(answerHead).toHaveAttribute('aria-pressed', 'true')
    const briefs = await invokeCmd<Array<{ text: string; reply_to: string | null; place: { kind: string; t_us: number; end_t_us?: number } }>>(page, 'briefs_list')
    expect(briefs).toHaveLength(1)
    expect(briefs[0]!.text).toBe('Keep it, trim the end')
    expect(briefs[0]!.reply_to).not.toBeNull()
    expect([briefs[0]!.place.kind, briefs[0]!.place.t_us, briefs[0]!.place.end_t_us]).toEqual(['range', 0, 1_000_000])
  } finally {
    await client?.close().catch(() => {})
    await app.close()
  }
})
