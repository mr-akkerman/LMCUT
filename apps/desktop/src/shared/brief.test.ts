import { describe, expect, it } from 'vitest'
import { BRIEF_STATUSES, briefStatusAllowed, type BriefStatus, type BriefWriter } from './brief'

// ADR 0165 § Who writes what, written out so a wrong rule in the code cannot
// also be the expectation.
const ALLOWED: Record<BriefWriter, string[]> = {
  user: [
    'open->open', 'taken->open', 'done->open', 'closed->open',
    'open->closed', 'taken->closed', 'done->closed', 'closed->closed',
  ],
  agent: [
    'open->open', 'open->taken', 'open->done',
    'taken->taken', 'taken->done',
    'done->done', 'done->taken',
  ],
}

const pairs = BRIEF_STATUSES.flatMap(from => BRIEF_STATUSES.map(to => [from, to] as [BriefStatus, BriefStatus]))

describe('brief status transitions', () => {
  for (const writer of ['user', 'agent'] as const) {
    it(`allows the ${writer} exactly the moves in the ADR table`, () => {
      const allowed = pairs.filter(([from, to]) => briefStatusAllowed(writer, from, to)).map(([from, to]) => `${from}->${to}`)
      expect(allowed.sort()).toEqual([...ALLOWED[writer]].sort())
    })
  }
})
