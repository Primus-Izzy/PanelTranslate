import { drawTranslationsOnCanvas, roundRectPath, type DrawOptions } from '@core/render-utils';
import type { RenderOptions, TextRegion, Translation } from '@core/types';

function makeCtx() {
  return {
    beginPath: jest.fn(),
    moveTo: jest.fn(),
    arcTo: jest.fn(),
    closePath: jest.fn(),
    fill: jest.fn(),
    stroke: jest.fn(),
    fillText: jest.fn(),
    measureText: jest.fn((text: string) => ({ width: text.length * 6 })),
    fillStyle: '' as string,
    globalAlpha: 1,
    font: '',
    textBaseline: '',
  };
}

function canvasWith(ctx: ReturnType<typeof makeCtx> | null) {
  return { getContext: jest.fn(() => ctx) } as unknown as HTMLCanvasElement;
}

function region(id: string, box = { x: 10, y: 20, width: 200, height: 60 }): TextRegion {
  return {
    id,
    text: 'src',
    boundingBox: box,
    confidence: 0.9,
    orientation: 'horizontal',
    fontSize: 16,
    language: 'ja',
  };
}

function translation(id: string, text: string): Translation {
  return {
    id,
    originalText: 'src',
    translatedText: text,
    confidence: 0.9,
    provider: 'google',
    processingTime: 1,
  };
}

describe('roundRectPath', () => {
  it('traces four arcs starting after the top-left radius', () => {
    const ctx = makeCtx();
    roundRectPath(ctx as unknown as CanvasRenderingContext2D, 10, 20, 100, 50, 6);
    expect(ctx.beginPath).toHaveBeenCalled();
    expect(ctx.moveTo).toHaveBeenCalledWith(16, 20);
    expect(ctx.arcTo).toHaveBeenCalledTimes(4);
    expect(ctx.arcTo).toHaveBeenNthCalledWith(1, 110, 20, 110, 70, 6);
    expect(ctx.closePath).toHaveBeenCalled();
  });

  it('caps the radius at half the shortest side', () => {
    const ctx = makeCtx();
    roundRectPath(ctx as unknown as CanvasRenderingContext2D, 0, 0, 100, 8, 20);
    expect(ctx.moveTo).toHaveBeenCalledWith(4, 0);
    expect(ctx.arcTo.mock.calls[0][4]).toBe(4);
  });
});

describe('drawTranslationsOnCanvas', () => {
  it('does nothing when the canvas has no 2d context', () => {
    expect(() =>
      drawTranslationsOnCanvas(canvasWith(null), [region('a')], [translation('a', 'Hi')])
    ).not.toThrow();
  });

  it('paints a plate and the translated text for each region', () => {
    const ctx = makeCtx();
    drawTranslationsOnCanvas(canvasWith(ctx), [region('a')], [translation('a', 'Hello')]);

    expect(ctx.fill).toHaveBeenCalledTimes(1);
    // no outline: there is none on the page either
    expect(ctx.stroke).not.toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledTimes(1);
    const [text, x, y] = ctx.fillText.mock.calls[0];
    expect(text).toBe('Hello');
    // text is centred inside the box and stays within it
    expect(x).toBeGreaterThanOrEqual(10);
    expect(x).toBeLessThanOrEqual(210);
    expect(y).toBeGreaterThanOrEqual(20);
    expect(y).toBeLessThanOrEqual(80);
    expect(ctx.textBaseline).toBe('top');
  });

  /** Color and opacity at the moment the plate, and then the text, is painted. */
  function paintedWith(options?: DrawOptions) {
    const ctx = makeCtx();
    const painted: Record<string, [string, number]> = {};
    ctx.fill.mockImplementation(() => (painted.plate = [ctx.fillStyle, ctx.globalAlpha]));
    ctx.fillText.mockImplementation(() => (painted.text = [ctx.fillStyle, ctx.globalAlpha]));
    drawTranslationsOnCanvas(canvasWith(ctx), [region('a')], [translation('a', 'x')], options);
    return painted;
  }

  it('paints black on white unless told otherwise', () => {
    expect(paintedWith()).toEqual({ plate: ['#ffffff', 1], text: ['#000000', 1] });
  });

  it('follows the overlay settings, and only the plate is see-through', () => {
    const settings: RenderOptions = {
      mode: 'overlay',
      opacity: 0.4,
      backgroundColor: '#ff0000',
      textColor: '#00ff00',
    };
    expect(paintedWith(settings)).toEqual({ plate: ['#ff0000', 0.4], text: ['#00ff00', 1] });
  });

  it('matches translations to regions by id, not just by position', () => {
    const ctx = makeCtx();
    drawTranslationsOnCanvas(
      canvasWith(ctx),
      [region('a'), region('b')],
      [translation('b', 'second'), translation('a', 'first')]
    );
    expect(ctx.fillText.mock.calls.map((c) => c[0])).toEqual(['first', 'second']);
  });

  it('falls back to the translation at the same index when ids do not match', () => {
    const ctx = makeCtx();
    drawTranslationsOnCanvas(canvasWith(ctx), [region('zzz')], [translation('other', 'by index')]);
    expect(ctx.fillText.mock.calls.map((c) => c[0])).toEqual(['by index']);
  });

  it('skips regions that have no translation at all', () => {
    const ctx = makeCtx();
    drawTranslationsOnCanvas(canvasWith(ctx), [region('a'), region('b')], [translation('a', 'x')]);
    // region b: no id match and no translation at index 1
    expect(ctx.fill).toHaveBeenCalledTimes(1);
  });

  it('wraps long translations over several lines inside the box width', () => {
    const ctx = makeCtx();
    drawTranslationsOnCanvas(
      canvasWith(ctx),
      [region('a', { x: 0, y: 0, width: 120, height: 200 })],
      [translation('a', 'alpha beta gamma delta epsilon zeta eta theta')]
    );
    const lines = ctx.fillText.mock.calls.map((c) => c[0] as string);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe('alpha beta gamma delta epsilon zeta eta theta');
  });

  it('scales the font with fontScale', () => {
    const sizeFor = (fontScale: number) => {
      const ctx = makeCtx();
      drawTranslationsOnCanvas(canvasWith(ctx), [region('a')], [translation('a', 'Hello')], {
        fontScale,
      });
      return Number(/(\d+)px/.exec(ctx.font)?.[1]);
    };
    expect(sizeFor(1.5)).toBeGreaterThan(sizeFor(1));
    expect(sizeFor(100)).toBe(sizeFor(1.6)); // clamped
  });
});
