import { describe, expect, it } from 'vitest';
import { DEFAULTS, effective, maxFor, NOTE_MIN, parseSaved, withWidth } from './columns';

describe('iPad column widths', () => {
  it('uses the old widths without a saved choice', () => {
    expect(effective({}, 'landscape', 1194)).toEqual(DEFAULTS.landscape);
    expect(effective({}, 'portrait', 834)).toEqual(DEFAULTS.portrait);
  });

  it('keeps landscape and portrait apart', () => {
    const s = withWidth({}, 'landscape', 'list', 400);
    expect(effective(s, 'landscape', 1194).list).toBe(400);
    expect(effective(s, 'portrait', 834).list).toBe(DEFAULTS.portrait.list);
  });

  it('always leaves the note its minimum, on every width', () => {
    const wide = { landscape: { side: 999, list: 999 }, portrait: { list: 999 } };
    for (let v = 1100; v <= 1400; v += 1) {
      const w = effective(wide, 'landscape', v);
      expect(v - w.side - w.list).toBeGreaterThanOrEqual(NOTE_MIN);
    }
    for (let v = 744; v <= 1099; v += 1) expect(v - effective(wide, 'portrait', v).list).toBeGreaterThanOrEqual(NOTE_MIN);
  });

  it('respects the minimum and maximum per column', () => {
    expect(effective({ landscape: { side: 1, list: 1 } }, 'landscape', 1194)).toEqual({ side: 220, list: 240 });
    expect(effective({ landscape: { side: 999 } }, 'landscape', 1366).side).toBe(360);
    expect(maxFor('list', 'landscape', { side: 360, list: 270 }, 1100)).toBe(320);
    expect(maxFor('list', 'portrait', DEFAULTS.portrait, 744)).toBe(324);
  });

  it('resets one column and leaves the other', () => {
    let s = withWidth(withWidth({}, 'landscape', 'side', 300), 'landscape', 'list', 400);
    s = withWidth(s, 'landscape', 'list', null);
    expect(effective(s, 'landscape', 1366)).toEqual({ side: 300, list: 270 });
  });

  it('ignores broken storage', () => {
    for (const raw of [null, '', 'x', 'null', '[]', '{"landscape":{"side":"wide"}}'])
      expect(effective(parseSaved(raw), 'landscape', 1194)).toEqual(DEFAULTS.landscape);
    expect(parseSaved('{"portrait":{"list":350}}').portrait).toEqual({ list: 350 });
  });
});
