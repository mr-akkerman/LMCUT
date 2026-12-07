// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import en from '../i18n/locales/en-US'
import ru from '../i18n/locales/ru-RU'
import type { Change, ChangeDetail } from '../../shared/review'
import { ROOT_ID, compositionFixture, summaryFixture } from '../testing/summaryFixture'
import type { TrackSummary } from '../ipc'
import { DETAIL_KEYS, FRAMED_KEYS, changeLine, changePlace, changeTitle, changeWordsContext, describeChange, framedWords, paramName, statesPlace, type ChangeFrame, type Translate } from './changeWords'

const S = 1_000_000
const track = (id: string, label: string | null): TrackSummary => ({ id, kind: 'Video', label, enabled: true, locked: false, muted: false, solo: false, role: null, transient: false, layers: [] })
const summary = summaryFixture({
  root: { tracks: [track('t1', null), track('t2', null)] },
  groups: [compositionFixture({ id: 'grp', label: 'Intro', tracks: [] })],
})
const change = (details: ChangeDetail[], patch: Partial<Change> = {}): Change => ({
  id: 'Layer:x', class: 'modified', details,
  composition_id: ROOT_ID, ranges: [], ...patch,
})

let tEn: Translate, tRu: Translate
beforeAll(() => {
  tEn = i18n.getFixedT('en-US') as unknown as Translate
  tRu = i18n.getFixedT('ru-RU') as unknown as Translate
})
const say = (t: Translate, details: ChangeDetail[], patch?: Partial<Change>) =>
  describeChange(change(details, patch), changeWordsContext(t, { summary, groupOrdinals: new Map([['grp', 1]]) }))

describe('describeChange', () => {
  it('names a global role and its gain in both locales without a timeline footprint', () => {
    const c = change([{ type: 'gain', from_db: 0, to_db: -24 }], { id: 'AudioRole:music', composition_id: null })
    const en = changeWordsContext(tEn, { summary }), ru = changeWordsContext(tRu, { summary })
    expect(changeTitle(c, en)).toBe('Music mix')
    expect(changeTitle(c, ru)).toBe('Микс «Музыка»')
    expect(describeChange(c, en)).toBe('Gain 0 → -24 dB')
    expect(describeChange(c, ru)).toBe('Усиление 0 → -24 дБ')
    expect(changePlace(c, en)).toBeNull()
  })
  it('does not hide a microsecond difference or drop a time value sign', () => {
    expect(say(tEn, [{ type: 'time', field: 'start', from_us: -1, to_us: 1 }])).toBe('Start -0.000001 → 0.000001 s')
  })
  it.each<[string, ChangeDetail[], Partial<Change>, string]>([
    ['removed length', [{ type: 'length', duration_us: 4 * S }], { class: 'removed' }, 'Deleted 4.0 s'],
    ['added length', [{ type: 'length', duration_us: 3 * S }], { class: 'added' }, '3.0 s long'],
    ['trim head', [{ type: 'trim', side: 'start', delta_us: -S }], {}, 'Cut 1.0 s from the start'],
    ['trim tail', [{ type: 'trim', side: 'end', delta_us: -S }], {}, 'Cut 1.0 s from the end'],
    ['extend head', [{ type: 'trim', side: 'start', delta_us: S }], {}, 'Extended start by 1.0 s'],
    ['extend tail', [{ type: 'trim', side: 'end', delta_us: S }], {}, 'Extended end by 1.0 s'],
    ['start', [{ type: 'time', field: 'start', from_us: 2 * S, to_us: S }], {}, 'Start 2.0 → 1.0 s'],
    ['end', [{ type: 'time', field: 'end', from_us: 3 * S, to_us: 4 * S }], {}, 'End 3.0 → 4.0 s'],
    ['source start', [{ type: 'time', field: 'source_start', from_us: 0, to_us: S }], {}, 'Source start 0.0 → 1.0 s'],
    ['source end', [{ type: 'time', field: 'source_end', from_us: S, to_us: 2 * S }], {}, 'Source end 1.0 → 2.0 s'],
    ['track', [{ type: 'track', from: 't1', to: 't2' }], {}, 'Moved from Track 1 to Track 2'],
    ['track from gone', [{ type: 'track', from: 'gone', to: 't2' }], {}, 'Moved to Track 2'],
    ['track both gone', [{ type: 'track', from: null, to: 'gone' }], {}, 'Moved to another track'],
    ['composition', [{ type: 'composition', from: ROOT_ID, to: 'grp' }], {}, 'Moved to “Intro”'],
    ['composition root', [{ type: 'composition', from: 'grp', to: ROOT_ID }], {}, 'Moved to “Main timeline”'],
    ['composition gone', [{ type: 'composition', from: ROOT_ID, to: 'gone' }], {}, 'Moved to another timeline'],
    ['speed', [{ type: 'speed', from: 1, to: 2 }], {}, 'Speed 100% → 200%'],
    ['speed not constant', [{ type: 'speed', from: 1, to: null }], {}, 'Speed changed'],
    ['params', [{ type: 'params', keys: ['opacity', 'x'] }], {}, 'Opacity, Position X'],
    ['keyframes', [{ type: 'keyframes', keys: ['opacity'] }], {}, 'Opacity keyframes'],
    ['units dropped', [{ type: 'params', keys: ['rotation_deg', 'gain_db'] }], {}, 'Rotation, Gain'],
    ['effect added', [{ type: 'effect', op: 'added', effect: 'blur' }], {}, 'Added effect “Blur”'],
    ['effect removed', [{ type: 'effect', op: 'removed', effect: 'blur' }], {}, 'Removed effect “Blur”'],
    ['effect unknown', [{ type: 'effect', op: 'changed', effect: 'nope' }], {}, 'Updated effect'],
    ['label', [{ type: 'label' }], {}, 'Renamed'],
    ['enabled', [{ type: 'enabled', value: false }], {}, 'Disabled'],
    ['locked', [{ type: 'locked', value: true }], {}, 'Locked'],
    ['unlocked', [{ type: 'locked', value: false }], {}, 'Unlocked'],
    ['aspect', [{ type: 'aspect', aspect: 'placement' }], {}, 'Placement'],
  ])('%s', (_name, details, patch, enText) => {
    expect(say(tEn, details, patch)).toBe(enText)
  })

  it('an edge measured as a trim is said by the trim alone; the other edge keeps its values', () => {
    const details: ChangeDetail[] = [
      { type: 'time', field: 'start', from_us: 4 * S, to_us: 2 * S },
      { type: 'time', field: 'end', from_us: 6 * S, to_us: 3_500_000 },
      { type: 'time', field: 'source_end', from_us: 6 * S, to_us: 5_500_000 },
      { type: 'trim', side: 'end', delta_us: -500_000 },
    ]
    expect(say(tEn, details)).toBe('Start 4.0 → 2.0 s · Cut 0.5 s from the end')
    expect(statesPlace(change(details))).toBe(false)
    expect(statesPlace(change(details.slice(0, 2)))).toBe(true)
    // A point has no end: its start is its whole place.
    const start = details.slice(0, 1)
    expect(statesPlace(change(start, { ranges: [{ composition_id: 'root', track_id: null, t_start_us: 2 * S, t_end_us: 2 * S }] }))).toBe(true)
    expect(statesPlace(change(start, { ranges: [{ composition_id: 'root', track_id: null, t_start_us: 2 * S, t_end_us: 3 * S }] }))).toBe(false)
  })

  it('names the audio catalog’s effects too', () => {
    expect(say(tEn, [{ type: 'effect', op: 'added', effect: 'audio.denoise' }])).toMatch(/^Added effect “.+”$/)
  })

  it('lists three param names, then counts the rest', () => {
    const keys = ['opacity', 'x', 'scale_x', 'scale_y', 'rotation_deg']
    expect(say(tEn, [{ type: 'params', keys }])).toBe('Opacity, Position X, Scale X and 2 more')
    expect(say(tEn, [{ type: 'keyframes', keys }])).toBe('Opacity, Position X, Scale X and 2 more keyframes')
  })

  it('never shows a raw param key: an unknown one only counts, and alone falls back to the aspect', () => {
    expect(say(tRu, [{ type: 'params', keys: ['opacity', 'mystery'] }])).toBe('Непрозрачность и ещё 1')
    expect(say(tRu, [{ type: 'params', keys: ['mystery'] }])).toBe('Свойства')
    expect(say(tRu, [{ type: 'keyframes', keys: ['mystery'] }])).toBe('Ключевые кадры')
    expect(paramName('mystery', tRu)).toBeNull()
  })

  it('an added change without a length says nothing', () => {
    expect(say(tEn, [], { class: 'added' })).toBe('')
  })
})

describe('a change pointed at', () => {
  const words = (t: Translate, frame: ChangeFrame = 'review') => changeWordsContext(t, { summary, groupOrdinals: new Map([['grp', 1]]) }, frame)
  const trim: ChangeDetail[] = [{ type: 'trim', side: 'start', delta_us: -S }]

  it('reads the same line on a clip, a cut mark and a band: its class, then what it did', () => {
    expect(changeLine(change(trim), words(tEn))).toBe('Modified: Cut 1.0 s from the start')
    expect(changeLine(change([], { class: 'added' }), words(tEn))).toBe('Added')
  })

  it('is titled as the app names it, a removed one by its baseline name, else by its kind', () => {
    expect(changeTitle(change([], { id: 'Composition:grp' }), words(tEn))).toBe('Intro')
    expect(changeTitle(change([], { id: 'Track:t2' }), words(tEn))).toBe('Track “Track 2”')
    expect(changeTitle(change([], { id: 'Layer:gone', class: 'removed', before_name: 'Interview' }), words(tEn))).toBe('Interview')
    expect(changeTitle(change([], { id: 'Marker:nope' }), words(tEn))).toBe('Marker')
  })

  it('places itself now, or a removed one where it was in its frame, with the timecode beside', () => {
    const now = change(trim, { ranges: [{ composition_id: ROOT_ID, track_id: 't1', t_start_us: 2.5 * S, t_end_us: 4 * S }] })
    expect(changePlace(now, words(tEn))).toEqual({ text: 'Now 2.5 – 4.0 s', timecode: '00:00:02:15 – 00:00:04:00' })
    const gone = change([], { class: 'removed', before_ranges: [{ composition_id: ROOT_ID, track_id: 't1', t_start_us: S, t_end_us: S }] })
    expect(changePlace(gone, words(tEn))?.text).toBe('Baseline position 1.0 s')
    expect(changePlace(gone, words(tEn, 'activity'))?.text).toBe('Position before this call 1.0 s')
    // Its facts already say its whole place, or it has none on a timeline that exists.
    expect(changePlace(change([{ type: 'time', field: 'start', from_us: 0, to_us: S }],
      { ranges: [{ composition_id: ROOT_ID, track_id: null, t_start_us: S, t_end_us: S }] }), words(tEn))).toBeNull()
    expect(changePlace(change([], { ranges: [{ composition_id: 'gone', track_id: null, t_start_us: 0, t_end_us: S }] }), words(tEn))).toBeNull()
  })

  it('says every "before" in its frame', () => {
    expect(framedWords(words(tEn), 'group_badge', { count: 2 })).toBe('Contains 2 unreviewed change(s)')
    expect(framedWords(words(tEn, 'activity'), 'group_badge', { count: 2 })).toBe('Contains 2 change(s)')
    expect(framedWords(words(tRu, 'activity'), 'before_label')).toBe('Положение до этого вызова')
  })
})

describe('change wording locale coverage', () => {
  const at = (loc: unknown, dotted: string): unknown => dotted.split('.').reduce<any>((acc, k) => acc?.[k], loc)
  const extra = ['changes.from_session', 'changes.clip_title', 'changes.track_title', 'changes.position_span', 'changes.position_point',
    ...FRAMED_KEYS.flatMap(k => [`changes.${k}`, `changes.${k}_activity`])]
  it.each([['en-US', en], ['ru-RU', ru]] as const)('every fact type and every framed word has its words in %s', (_name, loc) => {
    const keys = [...Object.values(DETAIL_KEYS).flat(), ...extra]
    expect(keys.filter(k => { const v = at(loc, k); return typeof v !== 'string' || v.trim() === '' })).toEqual([])
  })
})
