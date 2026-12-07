// Takes macOS's `open-url` for `lmcut://` links from the first moment of the
// process. Imported for its side effect, first in `entry.ts`: a link that
// launched the app arrives once AppKit finishes launching, and a listener
// added later (after an awaited import) can miss it. The router buffers the
// latest link until `index.ts` connects it and the renderer listens
// (`pointerLinks.ts`). A process that then loses the single-instance lock
// quits with the buffer unread; macOS hands links to the running app instead.
import { app } from 'electron'
import { pointerLinks } from './pointerLinks'

app.on('open-url', (event, url) => {
  event.preventDefault()
  pointerLinks.receive(url)
})
