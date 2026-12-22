import { wrapVerticalText } from '@core/overlay';
import { wrapHorizontalText } from '@core/render-utils';

// A stand-in for canvas text measurement: every character is 10px wide.
const measure = (s: string) => s.length * 10;

describe('wrapVerticalText', () => {
  // The regression: the break condition read `lines.length * lineHeight >
  // maxHeight` while only appending inside that branch, so length stayed 0,
  // the test never fired, and the entire translation became one column.
  it('breaks a long line into multiple columns', () => {
    const text = 'あいうえおかきくけこさしすせそ'; // 15 chars
    // fontSize 10 -> charHeight 12 -> 4 per column at maxHeight 50
    const columns = wrapVerticalText(text, 50, 10);

    expect(columns.length).toBeGreaterThan(1);
    expect(columns.every((c) => c.length <= 4)).toBe(true);
    expect(columns.join('')).toBe(text);
  });

  it('keeps a short line as a single column', () => {
    expect(wrapVerticalText('あい', 500, 10)).toEqual(['あい']);
  });

  it('never returns a zero-capacity column even in a tiny box', () => {
    const columns = wrapVerticalText('あいう', 1, 100);

    expect(columns).toEqual(['あ', 'い', 'う']);
  });

  it('loses no characters', () => {
    const text = '吾輩は猫である名前はまだ無い';
    expect(wrapVerticalText(text, 40, 10).join('')).toBe(text);
  });
});

describe('wrapHorizontalText', () => {
  it('wraps on spaces when the language has them', () => {
    const lines = wrapHorizontalText('one two three four', 70, measure);

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => measure(l) <= 70)).toBe(true);
  });

  // The regression: a CJK translation is one enormous "word", and the
  // `&& currentLine` guard meant it never broke, so it rendered as one line
  // running straight out of the bubble.
  it('wraps a language with no spaces at all', () => {
    const text = '今日はとても良い天気ですね散歩に行きましょう'; // no spaces
    const lines = wrapHorizontalText(text, 50, measure);

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => measure(l) <= 50)).toBe(true);
    expect(lines.join('')).toBe(text);
  });

  it('breaks a single word that is wider than the box', () => {
    const lines = wrapHorizontalText('supercalifragilistic', 50, measure);

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((l) => measure(l) <= 50)).toBe(true);
    expect(lines.join('')).toBe('supercalifragilistic');
  });

  it('leaves text that already fits on one line', () => {
    expect(wrapHorizontalText('short', 500, measure)).toEqual(['short']);
  });
});
