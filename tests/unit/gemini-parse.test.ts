import { parseGeminiBubbles } from '@core/translation/gemini';

describe('parseGeminiBubbles', () => {
  const W = 1000;
  const H = 1500;

  it('converts normalized boxes to pixel coordinates', () => {
    const raw = [
      { original: 'こんにちは', translation: 'Hello', box: [100, 200, 300, 600] },
    ];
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

  it('rejects a non-array payload', () => {
    expect(() => parseGeminiBubbles({ not: 'array' }, W, H, 'auto')).toThrow();
  });
});
