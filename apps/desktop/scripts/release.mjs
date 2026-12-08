import fs from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import os from 'node:os'
import { createHash } from 'node:crypto'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
/// Whether CI's release job publishes an unreleased version (see `plan`).
export const CI_PUBLISHES = false
const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export function validateVersion(version) {
  if (typeof version !== 'string' || !STABLE.test(version)) {
    throw new Error(`Expected a stable SemVer without leading zeroes, got ${version}`)
  }
  return version
}
export function compareVersions(a, b) {
  const left = validateVersion(a).split('.').map(BigInt)
  const right = validateVersion(b).split('.').map(BigInt)
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1
  }
  return 0
}
export function planRelease(version, releases) {
  validateVersion(version)
  const published = releases.filter(r => !r.isDraft && STABLE.test(r.tagName?.slice(1)) && r.tagName.startsWith('v'))
  if (published.some(r => compareVersions(version, r.tagName.slice(1)) < 0)) {
    throw new Error('Release version must not go backwards')
  }
  return version !== '0.0.0' && !published.some(r => r.tagName === `v${version}`)
}

async function readPackages(root) {
  return Promise.all(['package.json', 'apps/desktop/package.json', 'package-lock.json']
    .map(async file => [file, JSON.parse(await fs.readFile(path.join(root, file), 'utf8'))]))
}
export async function readVersion(root = ROOT) {
  const [[, top], [, desktop], [, lock]] = await readPackages(root)
  const version = validateVersion(desktop.version)
  if ([top.version, lock.version, lock.packages[''].version, lock.packages['apps/desktop'].version]
    .some(v => v !== version)) throw new Error('Package and lockfile versions differ; run npm run version:release -- <version>')
  return version
}
export async function setVersion(version, root = ROOT) {
  validateVersion(version)
  const entries = await readPackages(root)
  if (compareVersions(version, entries[1][1].version) <= 0) throw new Error('New version must increase')
  for (const [file, data] of entries) {
    data.version = version
    if (file === 'package-lock.json') {
      data.packages[''].version = version
      data.packages['apps/desktop'].version = version
    }
    await fs.writeFile(path.join(root, file), `${JSON.stringify(data, null, 2)}\n`)
  }
}

// One update manifest per OS, and the installers it must reference: the
// version-less names electron-builder.yml's artifactName produces (the why lives
// there). electron-builder expands `${arch}` per target: `x64` on Windows and
// `arm64` on macOS (the Apple Silicon runner's host arch; there is no Intel
// build), but the Linux targets keep their packaging conventions — `x86_64` for
// AppImage and `amd64` for deb — even though both build with arch=x64.
const INSTALLERS = {
  'latest.yml': ['LMCut-win-x64.exe'],
  'latest-linux.yml': ['LMCut-linux-x86_64.AppImage', 'LMCut-linux-amd64.deb'],
  'latest-mac.yml': ['LMCut-mac-arm64.dmg'],
}

// Refuse a partial or stale release BEFORE creating/uploading a draft. Stream
// hashes: an installer can approach 1 GB and must not be buffered into memory.
export async function validateAssets(directory, version) {
  validateVersion(version)
  // The NSIS blockmap drives differential Windows updates, so it is required.
  // The AppImage has no sidecar blockmap to require: electron-builder appends
  // its blockmap to the artifact itself, followed by a 4-byte big-endian length
  // that latest-linux.yml reports as blockMapSize — that embedded map is what
  // electron-updater ranges over for differential Linux updates, and the
  // AppImage's own sha512/size check below covers it. Only the DMG gets a
  // blockmap file nothing consumes: this ad-hoc macOS build does not
  // self-update, only the notarized one publish-mac releases does.
  const required = [
    ...Object.values(INSTALLERS).flat(), 'LMCut-win-x64.exe.blockmap', ...Object.keys(INSTALLERS),
  ]
  const names = await fs.readdir(directory)
  for (const file of required) {
    if (!names.includes(file) || !(await fs.stat(path.join(directory, file))).isFile()) {
      throw new Error(`Missing release asset: ${file}`)
    }
  }
  const allowed = new Set([...required, 'LMCut-mac-arm64.dmg.blockmap'])
  for (const name of names) {
    if (!allowed.has(name)) throw new Error(`Unexpected release asset: ${name}`)
  }
  for (const [manifest, expected] of Object.entries(INSTALLERS)) {
    await validateManifest(directory, manifest, version, expected)
  }
  return names.map(name => path.join(directory, name))
}

/// The update manifest must name this version and exactly `expected`, each
/// with the size and sha512 of the file beside it.
async function validateManifest(directory, manifest, version, expected) {
  const { parse } = await import('yaml')
  const info = parse(await fs.readFile(path.join(directory, manifest), 'utf8'))
  if (info?.version !== version || !Array.isArray(info.files) || !info.files.length) {
    throw new Error(`Invalid version/files in ${manifest}`)
  }
  const referenced = new Set()
  for (const file of info.files) {
    const name = decodeURIComponent(file.url)
    if (!expected.includes(name)) throw new Error(`Unexpected file in ${manifest}: ${name}`)
    referenced.add(name)
    const absolute = path.join(directory, name)
    const stat = await fs.stat(absolute)
    if (file.size !== stat.size) throw new Error(`Size mismatch: ${name}`)
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(absolute)) hash.update(chunk)
    if (hash.digest('base64') !== file.sha512) throw new Error(`Checksum mismatch: ${name}`)
  }
  if (expected.some(name => !referenced.has(name))) throw new Error(`Incomplete ${manifest}`)
  return info
}

// The macOS release, published from the machine that holds the Developer ID
// (package:mac:notarized writes these). Installed copies update from the zip,
// which latest-mac.yml must name; the DMG is the download page's installer.
export const MAC_RELEASE = {
  installer: 'LMCut-mac-arm64.dmg',
  update: 'LMCut-mac-arm64.zip',
  blockmap: 'LMCut-mac-arm64.zip.blockmap',
  manifest: 'latest-mac.yml',
}

/// Refuses a partial or stale macOS release before anything is uploaded, and
/// returns the files to upload. Other files in the directory (electron-builder
/// leaves its unpacked app and debug log there) are not part of the release.
export async function validateMacAssets(directory, version) {
  validateVersion(version)
  const files = Object.values(MAC_RELEASE).map(name => path.join(directory, name))
  for (const file of files) {
    const stat = await fs.stat(file).catch(() => null)
    if (!stat?.isFile()) throw new Error(`Missing release asset: ${path.basename(file)}`)
  }
  const info = await validateManifest(directory, MAC_RELEASE.manifest, version, [MAC_RELEASE.update])
  if (info.path !== MAC_RELEASE.update) throw new Error(`${MAC_RELEASE.manifest} must point at ${MAC_RELEASE.update}`)
  return files
}

/// The feed an installed copy of this build will check. A build made for the
/// local update test (docs/releases.md § Manual release check) points at
/// another host, and every copy that installed it would never update again.
export function checkUpdateFeed(config, publish) {
  const expected = `github ${publish.owner}/${publish.repo} on github.com over https`
  const actual = `${config?.provider} ${config?.owner}/${config?.repo} on ${config?.host ?? 'github.com'} over ${config?.protocol ?? 'https'}`
  if (actual !== expected) throw new Error(`The update zip's app checks ${actual}, not ${expected}; rebuild it with package:mac:notarized`)
}

/// What the files' names and hashes cannot show: that the zip's app is this
/// version, Developer ID signed (Squirrel.Mac refuses anything else on the
/// installed copies), stapled, and checks the real feed; and that the DMG is
/// stapled too.
async function verifyMacBuild(directory, version, publish) {
  const run = (command, args) => {
    const result = spawnSync(command, args, { encoding: 'utf8' })
    if (result.status !== 0) throw new Error(`${command} ${args[0]} failed:\n${result.stderr || result.stdout}`)
    return result
  }
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'lmcut-publish-mac-'))
  try {
    run('ditto', ['-x', '-k', path.join(directory, MAC_RELEASE.update), work])
    const app = path.join(work, 'LMCut.app')
    const built = run('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(app, 'Contents/Info.plist')]).stdout.trim()
    if (built !== version) throw new Error(`The update zip holds LMCut ${built}, not ${version}`)
    // codesign prints the signature details on stderr.
    if (!/^Authority=Developer ID Application: /m.test(run('codesign', ['-dv', '--verbose=2', app]).stderr)) {
      throw new Error('The update zip holds an app without a Developer ID signature')
    }
    run('codesign', ['--verify', '--deep', '--strict', app])
    run('xcrun', ['stapler', 'validate', app])
    run('xcrun', ['stapler', 'validate', path.join(directory, MAC_RELEASE.installer)])
    const { parse } = await import('yaml')
    checkUpdateFeed(parse(await fs.readFile(path.join(app, 'Contents/Resources/app-update.yml'), 'utf8')), publish)
  } finally {
    await fs.rm(work, { recursive: true, force: true })
  }
}

export function macReleaseNotes() {
  return [
    '## Install',
    '',
    `**macOS (Apple Silicon, macOS 13 or newer)** — open \`${MAC_RELEASE.installer}\` and drag LMCut into Applications. ` +
      'The app is signed with a Developer ID and notarized by Apple, so it opens like any other app.',
    '',
    'LMCut keeps itself current: it checks for new versions, downloads them in the background and installs them ' +
      'when you quit (turn that off in **Settings → General**), or right away with **Update and restart**.',
    '',
  ].join('\n')
}

// Prepended to every release's generated changelog (gh puts --notes ahead of
// the notes it generates). The releases page is the only download page, and the
// macOS steps are not guessable: the build is ad-hoc signed, not notarized, so
// Gatekeeper blocks the first launch (electron-builder.yml §mac has the why).
export function releaseNotes() {
  const { 'latest.yml': [exe], 'latest-linux.yml': [appImage, deb], 'latest-mac.yml': [dmg] } = INSTALLERS
  const code = text => '`' + text + '`'
  return [
    '## Install',
    '',
    `- **Windows** — run ${code(exe)}. The app keeps itself current: new versions download in the background and install when you quit.`,
    `- **Linux** — ${code(appImage)} (mark it executable first) or ${code(deb)}. Self-updates like Windows.`,
    `- **macOS (Apple Silicon, macOS 13 or newer)** — open ${code(dmg)} and drag LMCut into Applications. ` +
      'This build is ad-hoc signed and not notarized, so macOS blocks the first launch: ' +
      'open the app once, click **Done**, then go to **System Settings → Privacy & Security** and click **Open Anyway**. ' +
      'If macOS calls the app *damaged* instead, clear the download quarantine in Terminal and open it again:',
    '',
    '  ```sh',
    '  xattr -dr com.apple.quarantine /Applications/LMCut.app',
    '  ```',
    '',
    '  This macOS build does not update itself; watch this page for new versions.',
    '',
  ].join('\n')
}

function gh(args, repo = process.env.GITHUB_REPOSITORY) {
  return execFileSync('gh', [...args, '--repo', repo], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}
function listReleases(repo) {
  return JSON.parse(gh(['release', 'list', '--limit', '1000', '--json', 'tagName,isDraft'], repo))
}

/// `npm run release:mac`: publishes release/ from package:mac:notarized as
/// v<version> at the checked-out commit, which must already be on GitHub. The
/// release goes public, and becomes what installed copies update to, only once
/// every file is uploaded. The repository is the one installed copies check:
/// electron-builder.yml's publish target.
async function publishMac(directory, version) {
  const files = await validateMacAssets(directory, version)
  const { parse } = await import('yaml')
  const { publish } = parse(await fs.readFile(path.join(ROOT, 'apps/desktop/electron-builder.yml'), 'utf8'))
  await verifyMacBuild(directory, version, publish)
  const repo = `${publish.owner}/${publish.repo}`
  const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
  // The tag names the commit the build came from, so the build must not hold
  // uncommitted changes, and GitHub must already have the commit.
  if (git(['status', '--porcelain'])) throw new Error('The working tree has uncommitted changes; commit them and rebuild')
  const sha = git(['rev-parse', 'HEAD'])
  try {
    execFileSync('gh', ['api', `repos/${repo}/commits/${sha}`, '--silent'], { stdio: 'ignore' })
  } catch {
    throw new Error(`Commit ${sha} is not on ${repo}; push it first`)
  }
  const releases = listReleases(repo)
  if (!planRelease(version, releases)) return console.log(`${version} already published; leaving it untouched`)
  const tag = `v${version}`
  if (releases.some(r => r.tagName === tag)) {
    const draft = JSON.parse(gh(['release', 'view', tag, '--json', 'targetCommitish'], repo))
    if (draft.targetCommitish !== sha) throw new Error('Existing draft belongs to another commit; remove the draft before retrying')
  } else {
    // gh would reuse a leftover tag wherever it points, ignoring --target.
    const remote = execFileSync('git', ['ls-remote', '--tags', `https://github.com/${repo}.git`, `refs/tags/${tag}`], { encoding: 'utf8' }).trim()
    if (remote) throw new Error(`Tag ${tag} already exists without a matching draft`)
    gh(['release', 'create', tag, '--target', sha, '--draft', '--title', `LMCut ${version}`,
      '--generate-notes', '--notes', macReleaseNotes()], repo)
  }
  gh(['release', 'upload', tag, ...files, '--clobber'], repo)
  gh(['release', 'edit', tag, '--draft=false', '--latest'], repo)
  console.log(`Published ${tag} to ${repo}`)
}

async function main() {
  const [command, arg] = process.argv.slice(2)
  if (command === 'version') return setVersion(arg)
  const version = await readVersion()
  if (command === 'validate') return console.log(`Release version: ${version}`)
  if (command === 'publish-mac') return publishMac(path.resolve(arg), version)
  if (!process.env.GITHUB_REPOSITORY) throw new Error('GITHUB_REPOSITORY is required')
  if (command === 'plan') {
    const unreleased = planRelease(version, listReleases())
    // Releases carry the notarized macOS build, which publish-mac uploads before
    // the version reaches main. CI's macOS build is ad-hoc signed and has no
    // update zip: a release CI made would be Latest yet offer installed Macs an
    // update they can never apply. So CI publishes nothing until releases carry
    // the Windows and Linux installers as well; the publish path below is kept
    // for them.
    const publish = unreleased && CI_PUBLISHES
    await fs.appendFile(process.env.GITHUB_OUTPUT, `version=${version}\npublish=${publish}\n`)
    if (unreleased && !publish) {
      console.log(`::warning::${version} is not released. Publish the notarized macOS release with npm run release:mac (docs/releases.md § Publishing a macOS release).`)
    } else console.log(`${version}: ${publish ? 'publish after all CI gates pass' : 'already released'}`)
    return
  }
  if (command !== 'publish') throw new Error(`Unknown release command: ${command}`)
  if (!/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '')) throw new Error('GITHUB_SHA is required')
  const files = await validateAssets(path.resolve(arg), version)
  const releases = listReleases()
  if (!planRelease(version, releases)) return console.log(`${version} already published; leaving it untouched`)
  const tag = `v${version}`
  if (releases.some(r => r.tagName === tag)) {
    const draft = JSON.parse(gh(['release', 'view', tag, '--json', 'targetCommitish']))
    if (draft.targetCommitish !== process.env.GITHUB_SHA) throw new Error('Existing draft belongs to another commit; remove the draft before retrying')
  } else {
    // A pre-existing tag could point at a different commit. Refuse it; this
    // pipeline owns its version tags, created with the draft at this exact SHA.
    const remote = execFileSync('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { encoding: 'utf8' }).trim()
    if (remote) throw new Error(`Tag ${tag} already exists without a matching draft`)
    gh(['release', 'create', tag, '--target', process.env.GITHUB_SHA, '--draft', '--title', `LMCut ${version}`,
      '--generate-notes', '--notes', releaseNotes()])
  }
  gh(['release', 'upload', tag, ...files, '--clobber'])
  // The update provider sees the release only once every OS is complete.
  gh(['release', 'edit', tag, '--draft=false', '--latest'])
  console.log(`Published ${tag}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
