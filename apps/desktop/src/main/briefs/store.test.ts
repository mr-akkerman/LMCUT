import { describe, expect, it, vi } from 'vitest'
import { BriefError, BriefStore } from './store'
import { briefId, clipBrief, rangeBrief } from './__tests__/fixtures'

function store(capacity?: number) {
  const changed = vi.fn()
  const reset = vi.fn()
  const dropped = vi.fn()
  return { changed, reset, dropped, store: new BriefStore({ changed, reset, dropped, capacity }) }
}

describe('BriefStore', () => {
  it('replaces every brief on load, reports the left-out ones, and does not count it as a change', () => {
    const s = store()
    s.store.put(clipBrief(9))
    s.changed.mockClear()
    s.store.load([rangeBrief(1), { id: 'junk' }])
    expect(s.store.list().map(b => b.id)).toEqual([briefId(1)])
    expect(s.dropped).toHaveBeenCalledWith([expect.stringMatching(/^briefs\[1\]/)])
    expect(s.reset).toHaveBeenCalledTimes(1)
    expect(s.changed).not.toHaveBeenCalled()
  })

  it('writes and deletes briefs as changes', () => {
    const s = store()
    s.store.put(rangeBrief(1))
    s.store.put(rangeBrief(1, { text: 'Rewritten' }))
    s.store.remove(briefId(1))
    expect(s.changed.mock.calls).toEqual([[[briefId(1)], []], [[briefId(1)], []], [[], [briefId(1)]]])
    expect(s.store.list()).toEqual([])
  })

  it('refuses a malformed brief and leaves the store as it was', () => {
    const s = store()
    s.store.put(rangeBrief(1))
    expect(() => s.store.put(rangeBrief(1, { text: '' }))).toThrow(BriefError)
    expect(s.store.get(briefId(1))!.text).toBe(rangeBrief(1).text)
    expect(s.changed).toHaveBeenCalledTimes(1)
  })

  it('refuses a new brief past the capacity, but still replaces an existing one', () => {
    const s = store(1)
    s.store.put(rangeBrief(1))
    expect(() => s.store.put(rangeBrief(2))).toThrow(expect.objectContaining({ error: 'BriefLimit' }))
    expect(() => s.store.put(rangeBrief(1, { text: 'Rewritten' }))).not.toThrow()
  })

  it('refuses every write while the project is being replaced', () => {
    let writable = true
    const changed = vi.fn()
    const s = new BriefStore({ changed, writable: () => writable })
    s.put(rangeBrief(1))
    writable = false
    expect(() => s.put(rangeBrief(2))).toThrow(expect.objectContaining({ error: 'ProjectSwitching' }))
    expect(() => s.remove(briefId(1))).toThrow(expect.objectContaining({ error: 'ProjectSwitching' }))
    expect(s.list().map(b => b.id)).toEqual([briefId(1)])
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('refuses to delete a brief it does not hold', () => {
    expect(() => store().store.remove(briefId(1))).toThrow(expect.objectContaining({ error: 'BriefNotFound' }))
  })

  it('hands out records no caller can change', () => {
    const s = store()
    const brief = rangeBrief(1)
    s.store.put(brief)
    brief.text = 'changed after put'
    const held = s.store.get(briefId(1))!
    expect(held.text).toBe(rangeBrief(1).text)
    expect(() => { (held as { text: string }).text = 'x' }).toThrow()
    expect(() => { (held.place as { t_us: number }).t_us = 0 }).toThrow()
  })
})
