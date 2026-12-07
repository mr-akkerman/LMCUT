import { describe, expect, it } from 'vitest'
import {
  POINTER_KINDS,
  POINTER_MAX_LENGTH,
  parsePointer,
  pointerFraction,
  writePointer,
  type Pointer,
  type PointerRefusal,
} from './pointer'

const P = '0190a4c2-7b3d-7e11-8f00-0000000000a1'
const C = '0190a4c2-7b3d-7e11-8f00-0000000000c1'
const L = '0190a4c2-7b3d-7e11-8f00-0000000000d1'
const G = '0190a4c2-7b3d-7e11-8f00-0000000000e1'
const B = '0190a4c2-7b3d-7e11-8f00-0000000000f1'
const MAX = Number.MAX_SAFE_INTEGER

const SAMPLES: Pointer[] = [
  { project_id: P, kind: 'frame', composition_id: C, t_us: 0, placement: null },
  { project_id: P, kind: 'frame', composition_id: C, t_us: MAX, placement: G },
  { project_id: P, kind: 'point', composition_id: C, t_us: 41_708, x: 0, y: 1, placement: null },
  { project_id: P, kind: 'point', composition_id: C, t_us: MAX, x: 0.5, y: 0.0001, placement: G },
  { project_id: P, kind: 'point', composition_id: C, t_us: 1, x: 0.9999, y: 1, placement: null },
  { project_id: P, kind: 'range', composition_id: C, t_us: 0, end_t_us: 1, placement: null },
  { project_id: P, kind: 'range', composition_id: C, t_us: 108_000_000, end_t_us: 122_000_000, placement: G },
  { project_id: P, kind: 'range', composition_id: C, t_us: MAX - 1, end_t_us: MAX, placement: G },
  { project_id: P, kind: 'clip', layer_id: L },
  { project_id: P, kind: 'brief', brief_id: B },
]

describe('pointer round trip', () => {
  it('covers every kind the ADR defines', () => {
    expect(new Set(SAMPLES.map(s => s.kind))).toEqual(new Set(POINTER_KINDS))
  })

  for (const sample of SAMPLES) {
    it(`reads back what it writes: ${sample.kind} ${JSON.stringify(sample)}`, () => {
      const text = writePointer(sample)
      expect(text.length).toBeLessThanOrEqual(POINTER_MAX_LENGTH)
      expect(parsePointer(text)).toEqual({ ok: true, pointer: sample })
      // The written form is the one canonical spelling.
      const back = parsePointer(text)
      expect(back.ok && writePointer(back.pointer)).toBe(text)
    })
  }

  it('spells each kind as the ADR form', () => {
    expect(writePointer(SAMPLES[0]!)).toBe(`lmcut://${P}/frame/${C}/0`)
    expect(writePointer(SAMPLES[3]!)).toBe(`lmcut://${P}/point/${C}/${MAX}/0.5000,0.0001@${G}`)
    expect(writePointer(SAMPLES[6]!)).toBe(`lmcut://${P}/range/${C}/108000000-122000000@${G}`)
    expect(writePointer(SAMPLES[8]!)).toBe(`lmcut://${P}/clip/${L}`)
    expect(writePointer(SAMPLES[9]!)).toBe(`lmcut://${P}/brief/${B}`)
  })

  it('round-trips every fraction on the four-digit grid', () => {
    for (let i = 0; i <= 10_000; i++) {
      const x = i / 10_000
      const sample: Pointer = { project_id: P, kind: 'point', composition_id: C, t_us: 0, x, y: (10_000 - i) / 10_000, placement: null }
      const back = parsePointer(writePointer(sample))
      if (!back.ok || back.pointer.kind !== 'point' || back.pointer.x !== x || back.pointer.y !== sample.y) {
        throw new Error(`fraction ${i}/10000 did not round-trip`)
      }
    }
  })

  it('pointerFraction puts screen fractions on the grid the writer accepts', () => {
    for (const v of [-0.3, 0, 0.12345, 0.99996, 1, 7, Number.NaN]) {
      const q = pointerFraction(v)
      expect(q).toBeGreaterThanOrEqual(0)
      expect(q).toBeLessThanOrEqual(1)
      expect(() => writePointer({ project_id: P, kind: 'point', composition_id: C, t_us: 0, x: q, y: q, placement: null })).not.toThrow()
    }
  })
})

describe('pointer refusals', () => {
  const frame = `lmcut://${P}/frame/${C}/1000`
  const cases: Array<[string, unknown, PointerRefusal]> = [
    ['a non-string', 42, 'not_string'],
    ['null', null, 'not_string'],
    ['an object', { pointer: frame }, 'not_string'],
    ['overlong input', `${frame}${'0'.repeat(POINTER_MAX_LENGTH)}`, 'too_long'],
    ['the empty string', '', 'scheme'],
    ['another scheme', `https://${P}/frame/${C}/1000`, 'scheme'],
    ['an uppercase scheme', `LMCUT://${P}/frame/${C}/1000`, 'scheme'],
    ['leading whitespace', ` ${frame}`, 'scheme'],
    ['a description line around it', `Frame 00:01 · ${frame}`, 'scheme'],
    ['trailing whitespace', `${frame} `, 'time'],
    ['a trailing slash', `${frame}/`, 'shape'],
    ['an extra segment', `${frame}/1000`, 'shape'],
    ['a query string', `${frame}?t=1`, 'time'],
    ['a fragment', `${frame}#x`, 'time'],
    ['a missing kind', `lmcut://${P}`, 'shape'],
    ['an unknown kind', `lmcut://${P}/marker/${C}/1000`, 'kind'],
    ['an uppercase kind', `lmcut://${P}/Frame/${C}/1000`, 'kind'],
    ['an uppercase project id', `lmcut://${P.toUpperCase()}/frame/${C}/1000`, 'id'],
    ['an unhyphenated id', `lmcut://${P.replace(/-/g, '')}/frame/${C}/1000`, 'id'],
    ['a braced id', `lmcut://{${P}}/frame/${C}/1000`, 'id'],
    ['a project name for the id', `lmcut://my-film/frame/${C}/1000`, 'id'],
    ['a non-uuid composition', `lmcut://${P}/frame/main/1000`, 'id'],
    ['a non-uuid clip', `lmcut://${P}/clip/intro-shot`, 'id'],
    ['a non-uuid brief', `lmcut://${P}/brief/42`, 'id'],
    ['a clip with an extra segment', `lmcut://${P}/clip/${L}/0`, 'shape'],
    ['a clip with a placement', `lmcut://${P}/clip/${L}@${G}`, 'id'],
    ['a brief with a placement', `lmcut://${P}/brief/${B}@${G}`, 'id'],
    ['a frame without a time', `lmcut://${P}/frame/${C}`, 'shape'],
    ['a leading zero', `lmcut://${P}/frame/${C}/01000`, 'time'],
    ['a negative time', `lmcut://${P}/frame/${C}/-1`, 'time'],
    ['a plus sign', `lmcut://${P}/frame/${C}/+1`, 'time'],
    ['a decimal time', `lmcut://${P}/frame/${C}/1.5`, 'time'],
    ['an exponent', `lmcut://${P}/frame/${C}/1e6`, 'time'],
    ['a timecode', `lmcut://${P}/frame/${C}/01:48`, 'time'],
    ['a time past the safe integer range', `lmcut://${P}/frame/${C}/${MAX + 1}`, 'time'],
    ['a seventeen-digit time', `lmcut://${P}/frame/${C}/10000000000000000`, 'time'],
    ['an empty range', `lmcut://${P}/range/${C}/1000-1000`, 'order'],
    ['a reversed range', `lmcut://${P}/range/${C}/2000-1000`, 'order'],
    ['a range with one end', `lmcut://${P}/range/${C}/1000`, 'shape'],
    ['a range with three ends', `lmcut://${P}/range/${C}/1-2-3`, 'shape'],
    ['a range with an empty end', `lmcut://${P}/range/${C}/1000-`, 'time'],
    ['a point without coordinates', `lmcut://${P}/point/${C}/1000`, 'shape'],
    ['a point with one coordinate', `lmcut://${P}/point/${C}/1000/0.5000`, 'shape'],
    ['a point with three coordinates', `lmcut://${P}/point/${C}/1000/0.5000,0.5000,0.5000`, 'shape'],
    ['three fraction digits', `lmcut://${P}/point/${C}/1000/0.500,0.5000`, 'fraction'],
    ['five fraction digits', `lmcut://${P}/point/${C}/1000/0.50000,0.5000`, 'fraction'],
    ['a fraction above one', `lmcut://${P}/point/${C}/1000/1.0001,0.5000`, 'fraction'],
    ['a negative fraction', `lmcut://${P}/point/${C}/1000/-0.5000,0.5000`, 'fraction'],
    ['a bare-point fraction', `lmcut://${P}/point/${C}/1000/.5000,0.5000`, 'fraction'],
    ['a space after the comma', `lmcut://${P}/point/${C}/1000/0.5000, 0.5000`, 'fraction'],
    ['a placement on the time segment of a point', `lmcut://${P}/point/${C}/1000@${G}/0.5000,0.5000`, 'time'],
    ['an empty placement', `${frame}@`, 'id'],
    ['two placements', `${frame}@${G}@${G}`, 'id'],
    ['a non-uuid placement', `${frame}@intro`, 'id'],
  ]

  for (const [name, input, reason] of cases) {
    it(`refuses ${name} (${reason})`, () => {
      expect(parsePointer(input)).toEqual({ ok: false, reason })
    })
  }

  it('never throws on arbitrary input', () => {
    const inputs: unknown[] = [undefined, 0, true, Symbol('x'), [], () => 1, 'lmcut://', 'lmcut:///', 'lmcut://////', '\u0000', 'lmcut://\uFFFF']
    let seed = 7
    const alphabet = 'lmcut:/@,.-0123456789abcdef \\%'
    for (let n = 0; n < 2000; n++) {
      let s = 'lmcut://'
      const len = n % 120
      for (let i = 0; i < len; i++) {
        seed = (seed * 1103515245 + 12345) % 2147483648
        s += alphabet[seed % alphabet.length]
      }
      inputs.push(s)
    }
    for (const input of inputs) expect(() => parsePointer(input)).not.toThrow()
  })
})

describe('what a pointer cannot carry', () => {
  const pathLike = [
    '/home/u/films/cut.mp4',
    'C:\\Users\\u\\films\\cut.mp4',
    '../../project.json',
    '%2Fhome%2Fu',
    'file:///home/u/cut.mp4',
    'Intro shot',
    'Привет',
    '~/films',
  ]

  for (const text of pathLike) {
    it(`refuses ${JSON.stringify(text)} in every id and time slot`, () => {
      const enc = encodeURIComponent(text)
      for (const value of [text, enc]) {
        const variants = [
          `lmcut://${value}/frame/${C}/0`,
          `lmcut://${P}/frame/${value}/0`,
          `lmcut://${P}/frame/${C}/${value}`,
          `lmcut://${P}/frame/${C}/0@${value}`,
          `lmcut://${P}/point/${C}/0/${value}`,
          `lmcut://${P}/range/${C}/0-${value}`,
          `lmcut://${P}/clip/${value}`,
          `lmcut://${P}/brief/${value}`,
        ]
        for (const v of variants) expect(parsePointer(v).ok, v).toBe(false)
      }
    })
  }

  it('accepts only ASCII from the fixed alphabet of ids, digits and separators', () => {
    for (const sample of SAMPLES) expect(writePointer(sample)).toMatch(/^lmcut:\/\/[0-9a-f\-/a-z@.,]+$/)
  })

  it('writes no field the type does not name', () => {
    const smuggled = { project_id: P, kind: 'clip', layer_id: L, label: 'Intro shot', path: '/home/u/cut.mp4' } as Pointer
    expect(writePointer(smuggled)).toBe(`lmcut://${P}/clip/${L}`)
  })

  it('the writer refuses values the format cannot hold', () => {
    const bad: Pointer[] = [
      { project_id: '/home/u/films', kind: 'clip', layer_id: L },
      { project_id: P, kind: 'clip', layer_id: 'Intro shot' },
      { project_id: P.toUpperCase(), kind: 'brief', brief_id: B },
      { project_id: P, kind: 'frame', composition_id: C, t_us: -1, placement: null },
      { project_id: P, kind: 'frame', composition_id: C, t_us: 1.5, placement: null },
      { project_id: P, kind: 'frame', composition_id: C, t_us: MAX + 1, placement: null },
      { project_id: P, kind: 'frame', composition_id: C, t_us: 0, placement: 'intro' },
      { project_id: P, kind: 'range', composition_id: C, t_us: 5, end_t_us: 5, placement: null },
      { project_id: P, kind: 'point', composition_id: C, t_us: 0, x: 0.12345, y: 0, placement: null },
      { project_id: P, kind: 'point', composition_id: C, t_us: 0, x: 1.5, y: 0, placement: null },
      { project_id: P, kind: 'point', composition_id: C, t_us: 0, x: Number.NaN, y: 0, placement: null },
      { project_id: P, kind: 'marker', composition_id: C } as unknown as Pointer,
    ]
    for (const p of bad) expect(() => writePointer(p), JSON.stringify(p)).toThrow(RangeError)
  })
})
