import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { validateVersion, planRelease, setVersion, readVersion, validateAssets, releaseNotes, validateMacAssets, macReleaseNotes, MAC_RELEASE, checkUpdateFeed } from './release.mjs'

test('only increasing stable versions become releases; unpublished versions retry', () => {
  for (const bad of ['0.1.001', 'v0.1.1', '0.1.1-beta.1', '0.1.1+001', '1.2', null]) {
    assert.throws(() => validateVersion(bad))
  }
  assert.equal(planRelease('0.0.0', []), false)
  assert.equal(planRelease('0.1.1', []), true)
  assert.equal(planRelease('0.1.1', [{ tagName: 'v0.1.1', isDraft: true }]), true)
  assert.equal(planRelease('0.1.1', [{ tagName: 'v0.1.1', isDraft: false }]), false)
  assert.equal(planRelease('0.1.10', [{ tagName: 'v0.1.9', isDraft: false }]), true)
  assert.throws(() => planRelease('0.1.1', [{ tagName: 'v0.1.2', isDraft: false }]))
})

test('version command keeps both packages and all lockfile version entries in sync', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lmcut-version-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  await fs.mkdir(path.join(root, 'apps/desktop'), { recursive: true })
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '0.0.0' }))
  await fs.writeFile(path.join(root, 'apps/desktop/package.json'), JSON.stringify({ version: '0.0.0' }))
  await fs.writeFile(path.join(root, 'package-lock.json'), JSON.stringify({ version: '0.0.0', packages: {
    '': { version: '0.0.0' }, 'apps/desktop': { version: '0.0.0' },
  } }))
  await setVersion('0.1.1', root)
  assert.equal(await readVersion(root), '0.1.1')
  await assert.rejects(setVersion('0.1.1', root))
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '0.1.2' }))
  await assert.rejects(readVersion(root), /versions differ/)
})

async function assets(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lmcut-release-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const data = Buffer.from('installer fixture')
  const sha512 = createHash('sha512').update(data).digest('base64')
  // Per-target os/arch names, as electron-builder writes them (release.mjs INSTALLERS).
  const files = [['win', 'x64', 'exe'], ['linux', 'x86_64', 'AppImage'], ['linux', 'amd64', 'deb'], ['mac', 'arm64', 'dmg']].map(([os, arch, ext]) => ({ url: `LMCut-${os}-${arch}.${ext}`, size: data.length, sha512 }))
  for (const file of files) await fs.writeFile(path.join(dir, file.url), data)
  await fs.writeFile(path.join(dir, 'LMCut-win-x64.exe.blockmap'), 'blockmap fixture')
  await fs.writeFile(path.join(dir, 'LMCut-mac-arm64.dmg.blockmap'), 'blockmap fixture')
  for (const [name, subset] of [['latest.yml', files.slice(0, 1)], ['latest-linux.yml', files.slice(1, 3)], ['latest-mac.yml', files.slice(3)]]) {
    await fs.writeFile(path.join(dir, name), JSON.stringify({ version: '0.1.1', files: subset }))
  }
  return dir
}

test('release validation accepts complete Windows/Linux/macOS output', async t => {
  assert.equal((await validateAssets(await assets(t), '0.1.1')).length, 9)
})
test('release validation refuses missing Linux output', async t => {
  const dir = await assets(t)
  await fs.unlink(path.join(dir, 'latest-linux.yml'))
  await assert.rejects(validateAssets(dir, '0.1.1'), /Missing release asset/)
})
test('release validation refuses missing macOS output', async t => {
  // The DMG and its manifest are each required on their own: a leg that packaged
  // but never uploaded, and a manifest that lists a DMG that is not there, both
  // stop the release before a draft exists.
  const withoutDmg = await assets(t)
  await fs.unlink(path.join(withoutDmg, 'LMCut-mac-arm64.dmg'))
  await assert.rejects(validateAssets(withoutDmg, '0.1.1'), /Missing release asset: LMCut-mac-arm64.dmg/)
  const withoutManifest = await assets(t)
  await fs.unlink(path.join(withoutManifest, 'latest-mac.yml'))
  await assert.rejects(validateAssets(withoutManifest, '0.1.1'), /Missing release asset: latest-mac.yml/)
})
test('release notes name every installer the validator requires', () => {
  const notes = releaseNotes()
  // Version-less on purpose: releases/latest/download/<asset> must stay a stable
  // link (electron-builder.yml artifactName), so a version creeping back in here
  // is a regression, not a naming preference.
  for (const file of ['LMCut-win-x64.exe', 'LMCut-linux-x86_64.AppImage', 'LMCut-linux-amd64.deb', 'LMCut-mac-arm64.dmg']) {
    assert.ok(notes.includes(file), `notes omit ${file}`)
  }
  assert.doesNotMatch(notes, /LMCut-\d+\.\d+\.\d+/)
  // The Gatekeeper escape hatch is the one line a blocked macOS user needs verbatim.
  assert.ok(notes.includes('xattr -dr com.apple.quarantine /Applications/LMCut.app'))
})
test('release validation refuses corrupt installer bytes', async t => {
  const dir = await assets(t)
  await fs.writeFile(path.join(dir, 'LMCut-win-x64.exe'), 'corrupted fixture')
  await assert.rejects(validateAssets(dir, '0.1.1'), /Checksum mismatch/)
})
test('release validation refuses stale manifests and unexpected assets', async t => {
  const dir = await assets(t)
  await fs.writeFile(path.join(dir, 'latest.yml'), JSON.stringify({ version: '0.1.0', files: [] }))
  await assert.rejects(validateAssets(dir, '0.1.1'), /Invalid version/)
  // An Intel DMG has no leg that builds it; one appearing means a stray file.
  await fs.writeFile(path.join(dir, 'LMCut-mac-x64.dmg'), '')
  await assert.rejects(validateAssets(dir, '0.1.1'), /Unexpected release asset/)
})

async function macAssets(t, manifest = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lmcut-mac-release-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const zip = Buffer.from('update zip fixture')
  await fs.writeFile(path.join(dir, 'LMCut-mac-arm64.zip'), zip)
  await fs.writeFile(path.join(dir, 'LMCut-mac-arm64.zip.blockmap'), 'blockmap fixture')
  await fs.writeFile(path.join(dir, 'LMCut-mac-arm64.dmg'), 'dmg fixture')
  // electron-builder's own leftovers sit beside the release files.
  await fs.writeFile(path.join(dir, 'builder-debug.yml'), 'debug')
  const file = { url: 'LMCut-mac-arm64.zip', size: zip.length, sha512: createHash('sha512').update(zip).digest('base64') }
  await fs.writeFile(path.join(dir, 'latest-mac.yml'), JSON.stringify({
    version: '0.1.1', files: [file], path: file.url, sha512: file.sha512, ...manifest,
  }))
  return dir
}

test('macOS release validation returns exactly the four files installed copies and new users need', async t => {
  const names = (await validateMacAssets(await macAssets(t), '0.1.1')).map(file => path.basename(file)).sort()
  assert.deepEqual(names, Object.values(MAC_RELEASE).sort())
})

test('macOS release validation refuses a release installed copies could not update from', async t => {
  const missingZip = await macAssets(t)
  await fs.rm(path.join(missingZip, 'LMCut-mac-arm64.zip'))
  await assert.rejects(validateMacAssets(missingZip, '0.1.1'), /Missing release asset: LMCut-mac-arm64.zip/)
  await assert.rejects(validateMacAssets(await macAssets(t), '0.1.2'), /Invalid version/)
  await assert.rejects(validateMacAssets(await macAssets(t, { path: 'LMCut-mac-arm64.dmg' }), '0.1.1'), /must point at LMCut-mac-arm64.zip/)
  const corrupt = await macAssets(t)
  await fs.writeFile(path.join(corrupt, 'LMCut-mac-arm64.zip'), 'other bytes, same length!')
  await assert.rejects(validateMacAssets(corrupt, '0.1.1'), /mismatch/)
})

test('macOS release notes name the installer and say the app updates itself', () => {
  const notes = macReleaseNotes()
  assert.match(notes, /LMCut-mac-arm64\.dmg/)
  assert.match(notes, /notarized/)
  assert.match(notes, /Update and restart/)
})

test('a macOS release refuses an app that would check any feed but the published one', () => {
  const publish = { provider: 'github', owner: 'example', repo: 'app' }
  const built = { provider: 'github', owner: 'example', repo: 'app', updaterCacheDirName: 'app-updater' }
  assert.doesNotThrow(() => checkUpdateFeed(built, publish))
  assert.throws(() => checkUpdateFeed({ ...built, host: '127.0.0.1:8765', protocol: 'http' }, publish), /127\.0\.0\.1/)
  assert.throws(() => checkUpdateFeed({ ...built, repo: 'old' }, publish), /example\/old/)
  assert.throws(() => checkUpdateFeed(null, publish))
})
