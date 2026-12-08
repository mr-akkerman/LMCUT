import { test, expect } from '@playwright/test'
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import { launchApp, newProject, driveExport, tmpDir } from './helpers/driver'

// A phone stores a portrait clip as landscape pixels plus a display matrix that
// tells players to turn it. The export must show the clip the way ffmpeg's own
// decode (which applies the matrix) shows it: same upright size, same pixels.
// A sideways or mirrored render is a different picture and fails both checks.

function size(file: string): { width: number; height: number } {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'json', file], { encoding: 'utf8' })
  const s = (JSON.parse(out) as { streams: Array<{ width: number; height: number }> }).streams[0]
  return { width: s.width, height: s.height }
}

/// Mean SSIM of `output` against `source` as ffmpeg shows it (matrix applied).
function ssim(output: string, source: string): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', output, '-i', source,
    '-lavfi', '[0:v][1:v]ssim', '-f', 'null', '-'], { encoding: 'utf8' })
  const m = r.stderr.match(/All:([0-9.]+)/)
  if (!m) throw new Error(`no SSIM in ffmpeg output:\n${r.stderr}`)
  return Number(m[1])
}

for (const turn of [90, -90, 180]) {
  test(`a clip with a ${turn}° display matrix exports upright`, async () => {
    test.setTimeout(240_000)
    const dir = tmpDir('lmcut-e2e-rot-')
    const coded = path.join(dir, 'coded.mp4')
    const source = path.join(dir, `rot${turn}.mp4`)
    // testsrc2 is asymmetric, so a turned or mirrored picture scores low.
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '30', coded])
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-display_rotation', String(turn), '-i', coded, '-c', 'copy', source])
    const upright = turn === 180 ? { width: 320, height: 180 } : { width: 180, height: 320 }

    const { app, page } = await launchApp()
    try {
      await newProject(page, { parentFolder: tmpDir('lmcut-e2e-rot-proj-'), name: `rot${turn}`,
        canvas: { width: 1920, height: 1080, fpsNum: 30, fpsDen: 1 } })
      const output = path.join(dir, 'out.mp4')
      const r = await driveExport(page, { mediaAbsPath: source, outputAbsPath: output })
      if (!r.done.ok) throw new Error('export failed: ' + r.done.error)
      // The first clip gives the canvas its upright frame.
      expect(size(output)).toEqual(upright)
      expect(ssim(output, source)).toBeGreaterThan(0.9)
    } finally {
      await app.close()
    }
  })
}
