// The start screen's folder drop, backed by the preload's drop listener
// (window.api.media.onProjectFolderDropped). Absent outside Electron (jsdom),
// where it subscribes to nothing.

export function onProjectFolderDropped(cb: (path: string) => void): () => void {
  const media = (window as { api?: Window["api"] }).api?.media;
  return media?.onProjectFolderDropped?.(cb) ?? (() => {});
}
