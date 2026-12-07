import { describe, expect, it } from 'vitest'
import { parsePointer, writePointer } from './pointer'

const P = '0190a4c2-7b3d-7e11-8f00-0000000000a1'
const C = '0190a4c2-7b3d-7e11-8f00-0000000000c1'
const L = '0190a4c2-7b3d-7e11-8f00-0000000000d1'
const G = '0190a4c2-7b3d-7e11-8f00-0000000000e1'

const VALID = [
  `lmcut://${P}/frame/${C}/1000`,
  `lmcut://${P}/frame/${C}/0@${G}`,
  `lmcut://${P}/point/${C}/41708/0.5000,1.0000@${G}`,
  `lmcut://${P}/range/${C}/108000000-122000000`,
  `lmcut://${P}/clip/${L}`,
]

describe('pointer canonical spelling', () => {
  // ADR 0168: no lenient reading. Whatever the parser accepts must be the
  // writer's own spelling of the result, or two strings name one place.
  it('accepts only strings the writer would write, under single-character edits', () => {
    const alphabet = 'lmcut:/@,.-+0123456789abcdefABCDEF \t\n\u0000% ０٠'
    let seed = 11
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % n
    }
    for (const base of VALID) {
      for (let n = 0; n < 3000; n++) {
        const at = next(base.length + 1)
        const ch = alphabet[next(alphabet.length)]!
        const edit = next(3)
        const s = edit === 0
          ? base.slice(0, at) + ch + base.slice(at)
          : edit === 1
            ? base.slice(0, at) + base.slice(at + 1)
            : base.slice(0, at) + ch + base.slice(at + 1)
        const back = parsePointer(s)
        if (back.ok) expect(writePointer(back.pointer), JSON.stringify(s)).toBe(s)
      }
    }
  })

  it('refuses look-alike digits, a NUL and a line break inside a valid pointer', () => {
    const base = `lmcut://${P}/frame/${C}/1000`
    for (const s of [
      base.replace('1000', '１000'),
      base.replace('1000', '١000'),
      `${base}\u0000`,
      `${base}\n`,
      `${base}\r\n`,
      base.replace('/frame/', '/frаme/'),
      base.replace(`/${C}/`, `/${C.replace('a', 'а')}/`),
      base.replace('/frame/', '%2Fframe%2F'),
    ]) {
      expect(parsePointer(s).ok, JSON.stringify(s)).toBe(false)
    }
  })
})
