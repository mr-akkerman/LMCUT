// The menu bar's composition (ADR 0169, `docs/ui-structure.md` §9): File,
// Edit, View, Insert, Help, each action in one of them. The modal tools left
// Edit (the transport carries Selection, Blade and Text; View carries Hand),
// and Edit carries the range and marker rows.
import { expect, test, type Page } from '@playwright/test'

import { launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

const topMenu = (page: Page, name: string) =>
  page.locator('.app-header').getByRole('menuitem', { name, exact: true })
const row = (page: Page, name: string) =>
  page.getByRole('menu').getByRole('menuitem', { name, exact: true })

async function openMenu(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await topMenu(page, name).click()
  await expect(page.getByRole('menu')).toBeVisible()
}

async function closeMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

test('the menu bar is File, Edit, View, Insert, Help, with each action in one menu', async () => {
  const { app, page } = await launchApp()
  try {
    await newProject(page, { parentFolder: tmpDir('lmcut-menu-bar-'), name: 'menu-bar', canvas: CANVAS })

    // The bar itself: the five menus in order, read as text rather than as
    // rendered (the bar draws its titles in capitals). A development build
    // appends Dev.
    const titles = (await page.locator('.app-header .menu-bar .menu-trigger-label').allTextContents())
      .filter((title) => title !== 'Dev')
    expect(titles).toEqual(['File', 'Edit', 'View', 'Insert', 'Help'])

    // Edit: the timeline edits, the range and the marker; no modal tool.
    await openMenu(page, 'Edit')
    for (const name of [
      'Split at playhead',
      'Link / Unlink selected clips',
      'Mark in point',
      'Mark out point',
      'Clear in/out points',
      'Add marker at playhead',
    ]) {
      await expect(row(page, name), name).toHaveCount(1)
    }
    for (const name of ['Selection tool', 'Blade tool', 'Text tool', 'Hand tool']) {
      await expect(row(page, name), name).toHaveCount(0)
    }
    await closeMenu(page)

    // View: the Hand tool's one menu home.
    await openMenu(page, 'View')
    await expect(row(page, 'Hand tool')).toHaveCount(1)
    await closeMenu(page)

    // Insert keeps the new-layer rows; File keeps the file operations.
    await openMenu(page, 'Insert')
    await expect(row(page, 'Motifs…')).toHaveCount(1)
    await expect(row(page, 'Mark in point')).toHaveCount(0)
    await closeMenu(page)

    // An Edit row runs the same command as its key: a marker lands at the
    // playhead.
    const marks = page.locator('[data-testid="timeline-marker"]')
    const before = await marks.count()
    await openMenu(page, 'Edit')
    await row(page, 'Add marker at playhead').click()
    await expect(marks).toHaveCount(before + 1)
  } finally {
    await app.close()
  }
})
