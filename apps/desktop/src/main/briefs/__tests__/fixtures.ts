// Test fixtures: well-formed briefs with invented ids.
import type { Brief } from '../../../shared/brief'

const COMPOSITION = '00000000-0000-4000-8000-0000000000c1'
const LAYER = '00000000-0000-4000-8000-0000000000a1'
const MEDIA = '00000000-0000-4000-8000-0000000000f1'
const TRACK = '00000000-0000-4000-8000-0000000000b1'

export function briefId(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
}

export function rangeBrief(n = 1, over: Partial<Brief> = {}): Brief {
  return {
    id: briefId(n),
    text: 'Shorten this stretch',
    place: {
      kind: 'range', composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 3_000_000,
      follow: { layer: LAYER, track: TRACK, source: { kind: 'video', id: MEDIA }, src_us: 500_000, src_fraction: { num: 1, den: 3 } },
    },
    status: 'open',
    revision: 0,
    reply: null,
    reply_to: null,
    reverts: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...over,
  }
}

export function clipBrief(n = 2): Brief {
  return { ...rangeBrief(n), text: 'Fix this clip', place: { kind: 'clip', composition_id: COMPOSITION, layer_id: LAYER } }
}

export function repliedBrief(n = 3): Brief {
  return {
    ...rangeBrief(n),
    status: 'done',
    reply: { text: 'Trimmed two seconds', by: { session_id: 's-1', connection_id: 'c-1', client: 'Agent' }, at: '2026-01-01T00:01:00.000Z', stale: false },
  }
}
