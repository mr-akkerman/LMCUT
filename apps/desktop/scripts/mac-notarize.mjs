/// Apple notarization for the Developer ID build (`package:mac:notarized`).
///
/// The default export is electron-builder's `afterSign` hook: it notarizes and
/// staples the signed app before electron-builder packs it, so the update zip
/// carries the stapled app. A ticket stapled after packing would be missing
/// from the zip, and repacking would change the hashes latest-mac.yml records.
/// electron-builder's own notarize step stays off: it submits and waits in one
/// call, so a dropped connection during the wait fails the whole build.
///
/// LMCUT_NOTARY_PROFILE names a keychain profile made once with
/// `xcrun notarytool store-credentials <name>`.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function run(command, args) {
  console.log(`\n> ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status ?? result.signal}`)
}

function profile() {
  const name = process.env.LMCUT_NOTARY_PROFILE
  if (!name) throw new Error('set LMCUT_NOTARY_PROFILE to a notarytool keychain profile')
  return name
}

/// Submit, wait for the verdict, and print Apple's log when it is not Accepted:
/// the log names the offending file, which the one-word status does not.
export function notarize(file) {
  console.log(`\n> xcrun notarytool submit ${path.basename(file)}`)
  const result = spawnSync(
    'xcrun',
    ['notarytool', 'submit', file, '--keychain-profile', profile(), '--wait', '--timeout', '30m', '--output-format', 'json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  let verdict
  try { verdict = JSON.parse(result.stdout) } catch { throw new Error(`notarytool gave no verdict:\n${result.stdout}`) }
  console.log(`  ${verdict.id}: ${verdict.status}`)
  if (verdict.status !== 'Accepted') {
    spawnSync('xcrun', ['notarytool', 'log', verdict.id, '--keychain-profile', profile()], { stdio: 'inherit' })
    throw new Error(`Apple did not accept ${path.basename(file)} (${verdict.status})`)
  }
}

/// Notarize a bundle and staple its ticket. notarytool takes an archive, not a
/// bundle; ditto keeps the bundle's symlinks and extended attributes, which
/// zip does not.
export function notarizeApp(app) {
  run('codesign', ['--verify', '--deep', '--strict', app])
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcut-notarize-'))
  try {
    const zip = path.join(work, `${path.basename(app, '.app')}.zip`)
    run('ditto', ['-c', '-k', '--keepParent', app, zip])
    notarize(zip)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
  run('xcrun', ['stapler', 'staple', app])
}

export default async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  notarizeApp(path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`))
}
