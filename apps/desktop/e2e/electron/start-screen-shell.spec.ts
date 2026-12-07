// The start screen in the two-mode shell's look (ADR 0169, task 7.1): it opens
// under the same header band as the shell, with the brand in it, and keeps its
// own actions — create, open, and the recent projects — which still lead into
// the shell.
import { expect, test, type Page } from '@playwright/test'

import { launchApp, newProject, tmpDir } from './helpers/driver'

const CANVAS = { width: 640, height: 360, fpsNum: 30, fpsDen: 1 }

/// The band a header draws: its height and its bottom hairline.
function band(page: Page, selector: string) {
  return page.locator(selector).evaluate((el) => {
    const cs = getComputedStyle(el)
    return {
      height: el.getBoundingClientRect().height,
      borderBottom: `${cs.borderBottomWidth} ${cs.borderBottomStyle} ${cs.borderBottomColor}`,
    }
  })
}

test('the start screen shows the shell header and its project actions, and the recents open into the shell', async () => {
  const userDataDir = tmpDir('lmcut-start-shell-data-')

  const first = await launchApp({ userDataDir })
  let startBand: Awaited<ReturnType<typeof band>>
  try {
    const { page } = first
    await expect(page.locator('.splash-screen')).toHaveCount(0)
    const header = page.locator('.startup-titlebar')
    await expect(header).toBeVisible()
    // The shell header's brand, in the band, ahead of the screen's own heading.
    await expect(header.locator('.startup-titlebar-brand')).toContainText('LMCut')
    await expect(page.getByRole('heading', { level: 1, name: 'LMCut' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'New project' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Open project…' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: 'Recent' })).toBeVisible()
    await expect(page.getByText('No recent projects yet.')).toBeVisible()
    startBand = await band(page, '.startup-titlebar')

    await newProject(page, { parentFolder: tmpDir('lmcut-start-shell-'), name: 'Harbour cut', canvas: CANVAS })
    await expect(page.locator('.app-header')).toBeVisible()
    // Same band as the shell header: one height, one hairline.
    const shellBand = await band(page, '.app-header')
    expect(Math.abs(startBand.height - shellBand.height)).toBeLessThanOrEqual(1)
    expect(startBand.borderBottom).toBe(shellBand.borderBottom)
  } finally {
    await first.app.close()
  }

  const second = await launchApp({ userDataDir })
  try {
    const { page } = second
    await expect(page.locator('.splash-screen')).toHaveCount(0)
    const recent = page.locator('.startup-recent-item', { hasText: 'Harbour cut' })
    await expect(recent).toBeVisible()
    await recent.click()
    await expect(page.locator('.app-header .shell-project-name')).toHaveText('Harbour cut')
  } finally {
    await second.app.close()
  }
})
