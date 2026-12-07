// @vitest-environment jsdom
// The user's answer to an agent question: a brief at the tack's place whose
// reply_to names the tack (ADR 0165 § Links between entities).
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@/bridge/ipc', () => ({ invoke: mocks.invoke }))
vi.mock('@/bridge/events', () => ({ listen: vi.fn(async () => () => {}) }))
import { answerTack, resetBriefsForTests, tackBriefPlace } from './briefsStore'

const TACK = '00000000-0000-4000-8000-0000000000e1'
const COMPOSITION = '00000000-0000-4000-8000-0000000000c1'

beforeEach(() => { resetBriefsForTests(); mocks.invoke.mockReset(); mocks.invoke.mockResolvedValue({ id: 'b' }) })

describe('answering a tack', () => {
  it('takes the place of a range tack as a range and of a point tack as its frame', () => {
    expect(tackBriefPlace({ composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000 }))
      .toEqual({ kind: 'range', composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000 })
    expect(tackBriefPlace({ composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: null }))
      .toEqual({ kind: 'frame', composition_id: COMPOSITION, t_us: 1_000_000 })
    expect(tackBriefPlace({ composition_id: null, t_us: null, end_t_us: null })).toBeNull()
  })

  it('creates a brief at the tack with reply_to naming it', async () => {
    await answerTack(TACK, 'Keep the pause', { composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000 })
    expect(mocks.invoke).toHaveBeenCalledWith('brief_create', {
      text: 'Keep the pause', reply_to: TACK,
      place: { kind: 'range', composition_id: COMPOSITION, t_us: 1_000_000, end_t_us: 2_000_000 },
    })
  })

  it('refuses a tack with no place, writing nothing', async () => {
    await expect(answerTack(TACK, 'Keep it', { composition_id: null, t_us: null, end_t_us: null })).rejects.toThrow(/no place/)
    expect(mocks.invoke.mock.calls.filter(([c]) => c === 'brief_create')).toEqual([])
  })
})
