// Editing's left drawer (ADR 0169): the rarer panels as tabs — open on Media
// at a first run with Transitions next, a tab switch, a command that shows a
// panel landing on its tab, the width from the splitter, and the tab, open
// state and width surviving a restart in shell.json.
import { expect, test, type Page } from '@playwright/test'

import { invokeCmd, launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const TABS = ['Media Pool', 'Transitions', 'Caption', 'Markers', 'Role Mixer', 'Shots', 'Playhead', 'History']

interface ShellDocument { drawer_tab: string | null; zones: Record<string, { size?: number; collapsed?: boolean }> }
const shell = (page: Page) => invokeCmd<ShellDocument>(page, 'shell_get', {})

const rail = (page: Page) => page.getByRole('tablist', { name: 'Panels' })
const drawerPanel = (page: Page) => page.getByTestId('editing-drawer-panel')


test('the drawer: first run on Media, tabs, routed panel requests, persisted state', async () => {
  const userDataDir = tmpDir('lmcut-editing-drawer-data-')
  let width: number
  const first = await launchApp({ userDataDir })
  try {
    const { page } = first
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-drawer-'), name: 'editing-drawer', canvas: CANVAS })
    await expect(page.locator('.editing-shell')).toBeVisible()

    // First run: open on Media, the plan's tab order with Transitions next.
    const tabs = rail(page).getByRole('tab')
    await expect(tabs).toHaveCount(TABS.length)
    expect(await tabs.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual(TABS)
    await expect(rail(page).getByRole('tab', { name: 'Media Pool' })).toHaveAttribute('aria-selected', 'true')
    await expect(drawerPanel(page)).toHaveAttribute('data-focus-region', 'media')
    await expect(drawerPanel(page).locator('.media-pool')).toBeVisible()
    // The drawer sits left of the preview, which keeps the rest of the row.
    const drawerBox = (await drawerPanel(page).boundingBox())!
    const previewBox = (await page.locator('.editing-preview').boundingBox())!
    expect(drawerBox.x + drawerBox.width).toBeLessThanOrEqual(previewBox.x)

    // A tab press shows that panel, under its own focus region.
    await rail(page).getByRole('tab', { name: 'History' }).click()
    await expect(drawerPanel(page)).toHaveAttribute('data-focus-region', 'history')
    await expect(drawerPanel(page).locator('.history-panel')).toBeVisible()
    await expect.poll(async () => (await shell(page)).drawer_tab).toBe('history')

    // A command that shows a panel opens a collapsed drawer on that tab:
    // Create Checkpoint shows the checkpoint list (History) with its prompt.
    await page.getByRole('button', { name: 'Collapse the panels' }).click()
    await expect(drawerPanel(page)).toHaveCount(0)
    await expect.poll(async () => (await shell(page)).zones['editing.drawer']?.collapsed).toBe(true)
    await page.keyboard.press(`${MOD}+K`)
    await page.locator('.search-palette-input input').fill('Create Checkpoint')
    await page.locator('.search-row', { hasText: 'Create Checkpoint' }).first().click()
    await expect(drawerPanel(page)).toHaveAttribute('data-focus-region', 'history')
    await expect(page.locator('.new-project-panel')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.new-project-panel')).toHaveCount(0)

    // The splitter right of the drawer widens it, toward the preview.
    const splitter = page.getByRole('separator', { name: 'Resize the panels' })
    const before = Number(await splitter.getAttribute('aria-valuenow'))
    await splitter.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(async () => Number(await splitter.getAttribute('aria-valuenow'))).toBeGreaterThan(before)
    width = Number(await splitter.getAttribute('aria-valuenow'))
    await expect.poll(async () => (await shell(page)).zones['editing.drawer']?.size).toBe(width)

    // Leave it on Transitions, collapsed.
    await rail(page).getByRole('tab', { name: 'Transitions' }).click()
    await expect(drawerPanel(page)).toHaveAttribute('data-focus-region', 'transitions')
    await rail(page).getByRole('tab', { name: 'Transitions' }).click()
    await expect(drawerPanel(page)).toHaveCount(0)
    await expect.poll(async () => {
      const doc = await shell(page)
      return [doc.drawer_tab, doc.zones['editing.drawer']?.collapsed]
    }).toEqual(['transitions', true])
  } finally {
    await first.app.close()
  }

  // A restart keeps the tab, the collapsed drawer and its width.
  const second = await launchApp({ userDataDir })
  try {
    const { page } = second
    await newProject(page, { parentFolder: tmpDir('lmcut-editing-drawer-b-'), name: 'editing-drawer-b', canvas: CANVAS })
    await expect(page.locator('.editing-shell')).toBeVisible()
    await expect(rail(page).getByRole('tab', { name: 'Transitions' })).toHaveAttribute('aria-selected', 'true')
    await expect(drawerPanel(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Expand the panels' }).click()
    await expect(drawerPanel(page)).toHaveAttribute('data-focus-region', 'transitions')
    await expect(page.getByRole('separator', { name: 'Resize the panels' })).toHaveAttribute('aria-valuenow', String(width))
  } finally {
    await second.app.close()
  }
})
