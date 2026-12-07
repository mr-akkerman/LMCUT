// "Ask the agent to revert" on a brief card (ADR 0166 § Three ways, path 3): a
// brief out of the agent's hands offers it; the request is a new brief at the
// same place, sharing its follow anchor, whose `reverts` names the source,
// sent with the default text or the user's rewrite, and selected. The two
// cards link to each other.
import { expect, test } from '@playwright/test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { invokeCmd, launchApp, newProject, rootSummary, tmpDir } from './helpers/driver'

/** A video clip under the brief gives its place a follow anchor to share. */
const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/media/test_1080p_30fps.mp4')
const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
/** On the 30 fps grid: frame 12. */
const AT = 400_000

interface Root { root_id: string; tracks: Array<{ id: string; role?: string | null }> }
interface Listed { id: string; text: string; status: string; reverts: string | null; place: { kind: string; composition_id: string; t_us?: number; follow?: { layer: string } | null } }

test('a closed brief asks the agent to revert it with a linked brief at the same place', async () => {
  expect(existsSync(FIXTURE), `video fixture missing at ${FIXTURE} (run: cd apps/desktop/e2e && npm run fixtures)`).toBe(true)
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-ask-revert-'), name: 'ask-revert', canvas: CANVAS })
    const root = await rootSummary<Root>(page)
    const aRoll = root.tracks.find((t) => t.role === 'a-roll')!
    const mediaId = await invokeCmd<string>(page, 'import_media', { path: FIXTURE })
    const clip = await invokeCmd<string>(page, 'add_media_layer', { trackId: aRoll.id, mediaId, tStartUs: 0 })
    await invokeCmd(page, 'brief_create', { text: 'Warm the colour', place: { kind: 'frame', composition_id: root.root_id, t_us: AT } })

    await page.getByRole('button', { name: 'Directing', exact: true }).click()
    await page.getByRole('tab', { name: 'Briefs' }).click()
    const list = page.getByRole('list', { name: 'Briefs and agent questions' })
    const headName = (n: number) => new RegExp(`^Brief ${n}, `)
    const head = (n: number) => list.getByRole('button', { name: headName(n) })
    const card = (n: number) => list.getByRole('listitem').filter({ has: page.getByRole('button', { name: headName(n) }) })
    const ask = card(1).getByRole('button', { name: 'Ask the agent to revert' })

    // Waiting for the agent: nothing to put back yet.
    await expect(card(1)).toContainText('Waiting for agent')
    await expect(ask).toHaveCount(0)
    await card(1).getByRole('button', { name: 'Close' }).click()
    await expect(card(1)).toContainText('Closed')

    // Esc leaves the editor and writes nothing.
    await ask.click()
    const text = card(1).getByRole('textbox', { name: 'What to ask the agent' })
    await expect(text).toBeFocused()
    await expect(text).toHaveValue('Put it back as it was here.')
    await text.press('Escape')
    await expect(text).toHaveCount(0)
    await expect(list.getByRole('listitem')).toHaveCount(1)

    // The default text goes as it is.
    await ask.click()
    await card(1).getByRole('button', { name: 'Send to agent' }).click()
    await expect(list.getByRole('listitem')).toHaveCount(2)
    await expect(head(2)).toHaveAttribute('aria-pressed', 'true')
    await expect(card(2)).toContainText('Waiting for agent')
    await expect(card(2)).toContainText('Put it back as it was here.')
    await expect(card(1).getByRole('textbox', { name: 'What to ask the agent' })).toHaveCount(0)

    const briefs = await invokeCmd<Listed[]>(page, 'briefs_list')
    expect(briefs).toHaveLength(2)
    const [source, request] = briefs as [Listed, Listed]
    expect(request.reverts).toBe(source.id)
    expect(request.text).toBe('Put it back as it was here.')
    expect([request.place.kind, request.place.composition_id, request.place.t_us]).toEqual(['frame', root.root_id, AT])
    // The request takes the source's follow anchor: the clip under it.
    expect(source.place.follow).toEqual(expect.objectContaining({ layer: clip }))
    expect(request.place.follow).toEqual(source.place.follow)

    // Each card links to the other.
    await card(2).getByRole('button', { name: 'Brief 1', exact: true }).click()
    await expect(head(1)).toHaveAttribute('aria-pressed', 'true')
    await card(1).getByRole('button', { name: 'Brief 2', exact: true }).click()
    await expect(head(2)).toHaveAttribute('aria-pressed', 'true')

    // A rewrite goes in the user's words, sent with Mod+Enter.
    await ask.click()
    await card(1).getByRole('textbox', { name: 'What to ask the agent' }).fill('Bring back the cooler grade')
    await card(1).getByRole('textbox', { name: 'What to ask the agent' }).press('ControlOrMeta+Enter')
    await expect(list.getByRole('listitem')).toHaveCount(3)
    await expect(head(3)).toHaveAttribute('aria-pressed', 'true')
    await expect(card(1).getByRole('button', { name: 'Brief 3', exact: true })).toBeVisible()
    const after = await invokeCmd<Listed[]>(page, 'briefs_list')
    expect(after.map((b) => [b.text, b.reverts])).toEqual([
      ['Warm the colour', null],
      ['Put it back as it was here.', source.id],
      ['Bring back the cooler grade', source.id],
    ])
  } finally {
    await app.close()
  }
})
