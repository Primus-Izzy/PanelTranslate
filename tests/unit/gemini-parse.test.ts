import { parseGeminiBubbles } from '@core/translation/gemini';
import { letteringSize } from '@core/translation/vision';

describe('parseGeminiBubbles', () => {
  const W = 1000;
  const H = 1500;

  it('converts normalized boxes to pixel coordinates', () => {
    const raw = [{ original: 'こんにちは', translation: 'Hello', box: [100, 200, 300, 600] }];
    const { regions, translations } = parseGeminiBubbles(raw, W, H, 'ja');

    expect(regions).toHaveLength(1);
    expect(translations).toHaveLength(1);

    const box = regions[0].boundingBox;
    expect(box.x).toBeCloseTo((200 / 1000) * W);
    expect(box.y).toBeCloseTo((100 / 1000) * H);
    expect(box.width).toBeCloseTo(((600 - 200) / 1000) * W);
    expect(box.height).toBeCloseTo(((300 - 100) / 1000) * H);
    expect(translations[0].translatedText).toBe('Hello');
    expect(regions[0].id).toBe(translations[0].id);
  });

  it('falls back to a full-image box when box data is malformed', () => {
    const raw = [{ original: 'text', translation: 'texto', box: [900, 800, 100] }];
    const { regions } = parseGeminiBubbles(raw, W, H, 'auto');
    expect(regions[0].boundingBox).toEqual({ x: 0, y: 0, width: W, height: H });
  });

  it('drops entries missing original or translation', () => {
    const raw = [
      { original: 'keep', translation: 'behalten', box: [0, 0, 100, 100] },
      { original: '', translation: 'nope' },
      { translation: 'orphan' },
      null,
      'garbage',
    ];
    const { regions } = parseGeminiBubbles(raw, W, H, 'auto');
    expect(regions).toHaveLength(1);
    expect(regions[0].text).toBe('keep');
  });

  it('clamps out-of-range coordinates instead of producing negatives', () => {
    const raw = [{ original: 'a', translation: 'b', box: [-50, -100, 1200, 1100] }];
    const { regions } = parseGeminiBubbles(raw, W, H, 'auto');
    const box = regions[0].boundingBox;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(W + 0.001);
    expect(box.y + box.height).toBeLessThanOrEqual(H + 0.001);
  });

  it('marks tall boxes as vertical text', () => {
    const raw = [{ original: '縦書き', translation: 'vertical', box: [100, 100, 900, 200] }];
    const { regions } = parseGeminiBubbles(raw, W, H, 'ja');
    expect(regions[0].orientation).toBe('vertical');
  });

  it('reads the lettering size off the box and its text', () => {
    // A wide bubble with two short lines: 0.2 of its height said 20px here.
    const raw = [{ original: 'この本を借りてもいい', translation: 'x', box: [0, 0, 67, 250] }];
    const { regions } = parseGeminiBubbles(raw, W, H, 'ja');
    expect(regions[0].fontSize).toBe(45);

    const tiny = [{ original: '小さな文字', translation: 'x', box: [0, 0, 5, 20] }];
    expect(parseGeminiBubbles(tiny, W, H, 'ja').regions[0].fontSize).toBe(12);
  });

  it('rejects a non-array payload', () => {
    expect(() => parseGeminiBubbles({ not: 'array' }, W, H, 'auto')).toThrow();
  });
});

describe('letteringSize', () => {
  it('finds the em of Japanese text set two columns wide', () => {
    // Ten 24px letters to a column, columns 30px apart.
    expect(letteringSize(2 * 30 * 240, 'あいうえおかきくけこさしすせそたちつてと')).toBeCloseTo(24);
  });

  it('allows for Latin letters being narrower', () => {
    const [size, letters] = [20, 11];
    expect(letteringSize(letters * 0.55 * size * (1.25 * size), 'Hello there!')).toBeCloseTo(size);
  });

  it('ignores spaces and copes with text that has no letters', () => {
    expect(letteringSize(2500, 'a b')).toBe(letteringSize(2500, 'ab'));
    expect(letteringSize(2500, ' ')).toBeLessThan(50);
  });
});
