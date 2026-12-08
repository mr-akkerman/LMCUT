/// `npm run package:mac:notarized`: the macOS release build, Developer ID
/// signed, notarized and stapled, for a machine that holds the certificate. The
/// default `package` stays ad-hoc signed (electron-builder.yml §mac), which is
/// all CI can produce.
///
/// Two values come from the environment, so no identity is written in the repo:
///   LMCUT_MAC_IDENTITY    the certificate's full name as `security find-identity
///                         -v -p codesigning` prints it ("Developer ID Application: …")
///   LMCUT_NOTARY_PROFILE  a keychain profile made once with
///                         `xcrun notarytool store-credentials <name>`
/// Arguments after the script name go to electron-builder unchanged, e.g. a
/// `-c.publish.host=…` that points a test build at a local update feed
/// (docs/releases.md § Manual release check).
///
/// It writes to release/: the DMG people download, plus the update zip, its
/// blockmap and latest-mac.yml, which installed copies update from. The app is
/// notarized and stapled inside electron-builder's run (mac-notarize.mjs, the
/// afterSign hook), before the zip is packed. The DMG is built around the
/// stapled app afterwards, by hdiutil rather than electron-builder: packing
/// through electron-builder would sign the app again, and a new signature is a
/// new code hash the stapled ticket no longer covers. The DMG then gets its own
/// signature and ticket, so both the image and the app copied out of it pass
/// Gatekeeper offline.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { notarize } from './mac-notarize.mjs'

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url))) // apps/desktop
const PRODUCT = 'LMCut'
const RELEASE = path.join(ROOT, 'release')
const APP = path.join(RELEASE, 'mac-arm64', `${PRODUCT}.app`)
const DMG = path.join(RELEASE, `${PRODUCT}-mac-arm64.dmg`)
const ZIP = path.join(RELEASE, `${PRODUCT}-mac-arm64.zip`)
const MANIFEST = path.join(RELEASE, 'latest-mac.yml')
const PREFIX = 'Developer ID Application: '

function fail(message) {
  console.error(`package:mac:notarized: ${message}`)
  process.exit(1)
}

function run(command, args, options = {}) {
  console.log(`\n> ${command} ${args.join(' ')}`)
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options })
  if (result.status !== 0) fail(`${command} exited with ${result.status ?? result.signal}`)
}

if (process.platform !== 'darwin') fail('this build can only be made on macOS')
const identity = process.env.LMCUT_MAC_IDENTITY
if (!identity?.startsWith(PREFIX)) fail(`set LMCUT_MAC_IDENTITY to a "${PREFIX}…" certificate name`)
if (!process.env.LMCUT_NOTARY_PROFILE) fail('set LMCUT_NOTARY_PROFILE to a notarytool keychain profile')

// 1. The signed, stapled app and its update zip. electron-builder takes the
//    certificate name without its type prefix. A stale output must not pass for
//    this run's, so everything this build writes is cleared first.
fs.rmSync(path.join(RELEASE, 'mac-arm64'), { recursive: true, force: true })
for (const file of [DMG, ZIP, `${ZIP}.blockmap`, MANIFEST]) fs.rmSync(file, { force: true })
run('npx', [
  'electron-builder', '--mac', 'zip', '--publish', 'never',
  `-c.mac.identity=${identity.slice(PREFIX.length)}`, '-c.mac.notarize=false',
  '-c.afterSign=./scripts/mac-notarize.mjs', ...process.argv.slice(2),
])
for (const file of [APP, ZIP, `${ZIP}.blockmap`, MANIFEST, path.join(APP, 'Contents/Resources/app-update.yml')]) {
  if (!fs.existsSync(file)) fail(`electron-builder did not write ${path.relative(ROOT, file)}`)
}

// 2. The zip as Squirrel.Mac will unpack it: its app must still carry a valid
//    signature (a packer that flattened the framework symlinks breaks it) and
//    the stapled ticket.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcut-update-zip-'))
try {
  run('ditto', ['-x', '-k', ZIP, work])
  const unpacked = path.join(work, `${PRODUCT}.app`)
  run('codesign', ['--verify', '--deep', '--strict', unpacked])
  run('xcrun', ['stapler', 'validate', unpacked])
  const manifest = parse(fs.readFileSync(MANIFEST, 'utf8'))
  if (manifest?.path !== path.basename(ZIP)) fail(`latest-mac.yml points at ${manifest?.path}, not ${path.basename(ZIP)}`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}

// 3. The image: the app beside an Applications link, as a user expects.
const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcut-dmg-'))
try {
  run('ditto', [APP, path.join(stageDir, `${PRODUCT}.app`)])
  fs.symlinkSync('/Applications', path.join(stageDir, 'Applications'))
  run('hdiutil', ['create', '-volname', PRODUCT, '-srcfolder', stageDir, '-fs', 'APFS', '-format', 'UDZO', '-ov', DMG])
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true })
}
run('codesign', ['--force', '--timestamp', '--sign', identity, DMG])
try { notarize(DMG) } catch (error) { fail(error.message) }
run('xcrun', ['stapler', 'staple', DMG])

// 4. What a downloading user's Mac will decide.
run('spctl', ['--assess', '--type', 'execute', '--verbose=2', APP])
run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', DMG])
console.log(`\npackage:mac:notarized: ${path.relative(ROOT, RELEASE)}/ holds the signed, notarized and stapled DMG, update zip and latest-mac.yml`)
