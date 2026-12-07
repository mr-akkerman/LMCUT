// Select the isolated benchmark before loading editor state, jobs or single-instance logic.
// First: `open-url` must be heard before anything else loads (pointerLinkInbox.ts).
import './pointerLinkInbox'
import { app, protocol } from 'electron'
import { MOTIF_SCHEME_ENTRY } from './motif/protocol'
import { startDiagnostics } from './diagnostics'
import { pointerLinks, pointerLinksInArgv } from './pointerLinks'

protocol.registerSchemesAsPrivileged([
  { scheme: 'lmcut-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
  MOTIF_SCHEME_ENTRY,
])

if (process.argv.includes('--lmcut-calibration')) await import('./calibration-host')
// One LMCut per profile (ADR 0163). Electron keys the lock on the userData
// directory, so runs with their own --user-data-dir (e2e, calibration, bench)
// stay independent. A second launch quits before it opens diagnostics, the
// backend or the MCP host; the first instance raises its window on
// 'second-instance' (index.ts).
else if (!app.requestSingleInstanceLock()) app.quit()
else {
  // `lmcut://` links (pointerLinks.ts): Windows and Linux put a link that
  // launched the app in this process's argv; the router holds it until the
  // editor is up. macOS's `open-url` is taken by pointerLinkInbox.ts; a link
  // to the running app comes as `second-instance` argv (index.ts).
  for (const url of pointerLinksInArgv(process.argv)) pointerLinks.receive(url)
  startDiagnostics()
  await import('./index')
}
