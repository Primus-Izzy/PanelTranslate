import { CanvasOverlayRenderer, createOverlayRenderer, readsInColumns } from '@core/overlay';
import type { TextRegion, Translation } from '@core/types';

function makeCtx() {
  return {
    drawImage: jest.fn(),
    fillText: jest.fn(),
    measureText: jest.fn((text: string) => ({ width: text.length * 5 })),
    clearRect: jest.fn(),
    fillRect: jest.fn(),
    save: jest.fn(),
    restore: jest.fn(),
    translate: jest.fn(),
    rotate: jest.fn(),
    font: '',
    fillStyle: '',
    textAlign: '',
    textBaseline: '',
    globalAlpha: 1,
  };
}

function region(overrides: Partial<TextRegion> = {}): TextRegion {
  return {
    id: 'r1',
    text: 'テスト',
    boundingBox: { x: 10, y: 20, width: 100, height: 40 },
    confidence: 0.9,
    orientation: 'horizontal',
    fontSize: 16,
    language: 'en',
    ...overrides,
  };
}

function translation(text: string, id = 'r1'): Translation {
  return {
    id,
    originalText: 'src',
    translatedText: text,
    confidence: 0.9,
    provider: 'google',
    processingTime: 1,
  };
}

function makeImage(width = 200, height = 100, naturalWidth = 400, naturalHeight = 200) {
  const parent = document.createElement('div');
  const image = document.createElement('img');
  parent.appendChild(image);
  document.body.appendChild(parent);
  Object.defineProperty(image, 'naturalWidth', { value: naturalWidth });
  Object.defineProperty(image, 'naturalHeight', { value: naturalHeight });
  image.getBoundingClientRect = () =>
    ({ top: 0, left: 0, width, height, right: width, bottom: height }) as DOMRect;
  return { parent, image };
}

describe('CanvasOverlayRenderer', () => {
  let ctx: ReturnType<typeof makeCtx>;
  let getContext: jest.Mock;
  let originalImpl: ((...args: unknown[]) => unknown) | undefined;
  let renderer: CanvasOverlayRenderer;

  beforeEach(() => {
    document.body.innerHTML = '';
    // setup.ts shares one getContext mock across all canvases; point it at a
    // context we can inspect, and put the original behaviour back afterwards.
    getContext = document.createElement('canvas').getContext as unknown as jest.Mock;
    originalImpl = getContext.getMockImplementation();
    ctx = makeCtx();
    getContext.mockImplementation(() => ctx);
    renderer = new CanvasOverlayRenderer();
  });

  afterEach(() => {
    if (originalImpl) getContext.mockImplementation(originalImpl);
    jest.restoreAllMocks();
  });

  describe('overlay mode', () => {
    it('inserts a pointer-transparent canvas after the image sized to its display box', async () => {
      const { parent, image } = makeImage(200, 100);

      await renderer.renderOverlay(image, [translation('Hello')], [region()]);

      const canvas = image.nextElementSibling as HTMLCanvasElement;
      expect(canvas.tagName).toBe('CANVAS');
      expect(canvas.classList.contains('paneltranslate-overlay')).toBe(true);
      expect(canvas.style.position).toBe('absolute');
      expect(canvas.style.pointerEvents).toBe('none');
      expect(canvas.width).toBe(200);
      expect(canvas.height).toBe(100);
      expect(parent.children).toHaveLength(2);
      expect(renderer.hasOverlay(image)).toBe(true);
    });

    it('scales region boxes from natural to display size when clearing and filling', async () => {
      const { image } = makeImage(200, 100, 400, 200); // 0.5 scale

      await renderer.renderOverlay(image, [translation('Hello')], [region()], {
        mode: 'overlay',
        preserveOriginal: false,
        fontMatching: false,
        bubbleDetection: true,
        opacity: 0.5,
        backgroundColor: '#ffeeaa',
        textColor: '#123456',
      });

      // 100x40 region has area 4000 > 1000, so it is treated as a bubble: padded clear
      expect(ctx.clearRect).toHaveBeenCalledWith(5 - 2, 10 - 2, 50 + 4, 20 + 4);
      expect(ctx.fillRect).toHaveBeenCalledWith(5, 10, 50, 20);
      expect(ctx.globalAlpha).toBe(0.5);
      expect(ctx.fillStyle).toBe('#123456');
      expect(ctx.fillText).toHaveBeenCalledWith('Hello', 5 + 25, expect.any(Number));
    });

    it('uses an unpadded clear for small regions that are not bubbles', async () => {
      const { image } = makeImage(400, 200, 400, 200);
      await renderer.renderOverlay(
        image,
        [translation('Hi')],
        [region({ boundingBox: { x: 1, y: 2, width: 20, height: 10 } })]
      );
      expect(ctx.clearRect).toHaveBeenCalledWith(1, 2, 20, 10);
    });

    it('skips clearing when bubble detection is off and skips the plate when transparent', async () => {
      const { image } = makeImage();
      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'overlay',
        preserveOriginal: false,
        fontMatching: true,
        bubbleDetection: false,
        opacity: 1,
        backgroundColor: 'transparent',
        textColor: '#000',
      });
      expect(ctx.clearRect).not.toHaveBeenCalled();
      expect(ctx.fillRect).not.toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalled();
    });

    it('only draws as many regions as there are matching translations', async () => {
      const { image } = makeImage();
      await renderer.renderOverlay(
        image,
        [translation('One')],
        [region(), region({ id: 'r2' }), region({ id: 'r3' })]
      );
      const drawn = ctx.fillText.mock.calls.map((c) => c[0]);
      expect(drawn).toEqual(['One']);
    });

    it('wraps long text onto several lines', async () => {
      const { image } = makeImage(400, 200, 400, 200);
      await renderer.renderOverlay(
        image,
        [translation('aaaa bbbb cccc dddd eeee ffff')],
        [region({ boundingBox: { x: 0, y: 0, width: 60, height: 150 } })]
      );
      // measureText is 5px per char, box is 60 wide: at most 12 chars a line
      const lines = ctx.fillText.mock.calls.map((c) => c[0] as string);
      expect(lines.length).toBeGreaterThan(1);
      expect(lines.join(' ')).toBe('aaaa bbbb cccc dddd eeee ffff');
      lines.forEach((line) => expect(line.length * 5).toBeLessThanOrEqual(60));
    });

    describe('in a bubble of vertical text', () => {
      const letters = () =>
        ctx.fillText.mock.calls.map(([letter, x, y]) => ({ letter, x, y }) as const);

      /** 80px tall, 20px letters in 24px cells: three letters to a column. */
      const column = region({
        orientation: 'vertical',
        fontSize: 20,
        boundingBox: { x: 100, y: 0, width: 80, height: 80 },
      });

      it('sets Japanese letters upright, down each column, columns right to left', async () => {
        const { image } = makeImage(400, 200, 400, 200);
        await renderer.renderOverlay(image, [translation('あいうえお')], [column]);

        const drawn = letters();
        expect(drawn.map((d) => d.letter).join('')).toBe('あいうえお');
        expect(ctx.rotate).not.toHaveBeenCalled();
        const [first, second] = [drawn.slice(0, 3), drawn.slice(3)];
        expect(new Set(first.map((d) => d.x)).size).toBe(1);
        expect(new Set(second.map((d) => d.x)).size).toBe(1);
        expect(second[0].x).toBeLessThan(first[0].x);
        expect(second[0].y).toBe(first[0].y);
        expect(first[1].y - first[0].y).toBeCloseTo(24);
        // The two columns sit in the middle of the box.
        expect((first[0].x + second[0].x) / 2).toBeCloseTo(140);
      });

      it('turns long marks and raises full stops, as vertical text does', async () => {
        const { image } = makeImage(400, 200, 400, 200);
        await renderer.renderOverlay(image, [translation('スー。')], [column]);

        expect(ctx.rotate.mock.calls).toEqual([[Math.PI / 2]]);
        const [plain, turned, stop] = letters();
        expect(turned).toEqual({ letter: 'ー', x: 0, y: 0 }); // drawn around the moved origin
        expect(ctx.translate).toHaveBeenCalledWith(plain.x, plain.y + 24);
        expect(stop.x).toBeGreaterThan(plain.x);
        expect(stop.y).toBeLessThan(plain.y + 48);
      });

      it('sets English across the bubble with whole words that fit its width', async () => {
        const { image } = makeImage(400, 400, 400, 400);
        const widthOf = (text: string) =>
          text.length * 0.5 * Number(/([\d.]+)px/.exec(ctx.font)?.[1]);
        ctx.measureText.mockImplementation((text: string) => ({ width: widthOf(text) }));
        const text = "It's lovely weather today. Let's go for a walk!";

        await renderer.renderOverlay(
          image,
          [translation(text)],
          [
            region({
              orientation: 'vertical',
              fontSize: 40,
              boundingBox: { x: 0, y: 0, width: 70, height: 300 },
            }),
          ]
        );

        const lines = letters().map((d) => d.letter as string);
        expect(ctx.rotate).not.toHaveBeenCalled();
        expect(lines.join(' ')).toBe(text);
        lines.forEach((line) => expect(widthOf(line)).toBeLessThanOrEqual(70));
      });
    });

    it.each([
      ['こんにちは', true],
      ['漢字のABC表記', true],
      ['散歩', true],
      ['Hello there', false],
      ['안녕하세요', false],
      ['Mr. 山田 is here', false],
      ['?!', false],
    ])('reads %s in columns: %s', (text, expected) => {
      expect(readsInColumns(text)).toBe(expected);
    });

    it('starts from the size of the original lettering, as large as the page shows it', async () => {
      const size = () => Number(/([\d.]+)px/.exec(ctx.font)?.[1]);
      const own = region({ fontSize: 20, boundingBox: { x: 0, y: 0, width: 300, height: 100 } });

      await renderer.renderOverlay(makeImage(400, 200, 400, 200).image, [translation('Hi')], [own]);
      expect(size()).toBe(20);

      // Shown at twice its size.
      await renderer.renderOverlay(makeImage(800, 400, 400, 200).image, [translation('Hi')], [own]);
      expect(size()).toBe(40);

      // Shown at half its size: a translation that fits does not have to shrink with it.
      await renderer.renderOverlay(makeImage(200, 100, 400, 200).image, [translation('Hi')], [own]);
      expect(size()).toBe(20);
    });

    it('applies the user font scale to the drawn size', async () => {
      const { image } = makeImage(400, 200, 400, 200);
      const draw = async (fontScale: number) => {
        ctx.font = '';
        await renderer.renderOverlay(
          image,
          [translation('Hi')],
          [region({ boundingBox: { x: 0, y: 0, width: 300, height: 100 } })],
          {
            mode: 'overlay',
            preserveOriginal: false,
            fontMatching: false,
            bubbleDetection: false,
            opacity: 1,
            backgroundColor: '#fff',
            textColor: '#000',
            fontScale,
          }
        );
        return Number(/(\d+)px/.exec(ctx.font)?.[1]);
      };
      const normal = await draw(1);
      const big = await draw(1.5);
      expect(big).toBe(Math.round(normal * 1.5));
    });

    it('picks CJK font families from the region language', async () => {
      const { image } = makeImage(400, 200, 400, 200);
      const fonts: string[] = [];
      Object.defineProperty(ctx, 'font', {
        set: (v: string) => fonts.push(v),
        get: () => fonts[fonts.length - 1] ?? '',
      });
      for (const language of ['ja', 'ko', 'zh']) {
        await renderer.renderOverlay(image, [translation('x')], [region({ language })]);
      }
      expect(fonts.some((f) => f.includes('Noto Sans JP'))).toBe(true);
      expect(fonts.some((f) => f.includes('Noto Sans KR'))).toBe(true);
      expect(fonts.some((f) => f.includes('Noto Sans SC'))).toBe(true);
    });

    it('replaces the previous overlay when rendered again', async () => {
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      await renderer.renderOverlay(image, [translation('B')], [region()]);
      expect(parent.querySelectorAll('canvas')).toHaveLength(1);
    });
  });

  describe('visibility and cleanup', () => {
    it('toggles a single overlay and all overlays without destroying them', async () => {
      const a = makeImage();
      const b = makeImage();
      await renderer.renderOverlay(a.image, [translation('A')], [region()]);
      await renderer.renderOverlay(b.image, [translation('B')], [region()]);
      const canvasA = a.image.nextElementSibling as HTMLElement;
      const canvasB = b.image.nextElementSibling as HTMLElement;

      renderer.setOverlayVisible(a.image, false);
      expect(canvasA.style.display).toBe('none');
      expect(canvasB.style.display).toBe('');

      renderer.setAllOverlaysVisible(false);
      expect(canvasB.style.display).toBe('none');
      renderer.setAllOverlaysVisible(true);
      expect(canvasA.style.display).toBe('');
      expect(canvasB.style.display).toBe('');
      expect(renderer.hasOverlay(a.image)).toBe(true);
    });

    it('ignores visibility changes for images with no overlay', () => {
      const { image } = makeImage();
      expect(() => renderer.setOverlayVisible(image, false)).not.toThrow();
      expect(renderer.hasOverlay(image)).toBe(false);
    });

    it('clearOverlay removes the canvas and detaches the scroll and resize listeners', async () => {
      const add = jest.spyOn(window, 'addEventListener');
      const remove = jest.spyOn(window, 'removeEventListener');
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);

      const scrollHandler = add.mock.calls.find((c) => c[0] === 'scroll')?.[1];
      const resizeHandler = add.mock.calls.find((c) => c[0] === 'resize')?.[1];
      expect(scrollHandler).toBeDefined();

      renderer.clearOverlay(image);

      expect(parent.querySelector('canvas')).toBeNull();
      expect(renderer.hasOverlay(image)).toBe(false);
      expect(remove).toHaveBeenCalledWith('scroll', scrollHandler);
      expect(remove).toHaveBeenCalledWith('resize', resizeHandler);
    });

    it('repositions the canvas by the offset between image and canvas on scroll', async () => {
      const { image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      // image now appears 30px lower than the canvas landed
      image.getBoundingClientRect = () =>
        ({ top: 30, left: 12, width: 200, height: 100, right: 212, bottom: 130 }) as DOMRect;

      window.dispatchEvent(new Event('scroll'));

      expect(canvas.style.top).toBe('30px');
      expect(canvas.style.left).toBe('12px');
      expect(canvas.style.width).toBe('200px');
    });

    it('clearOverlay also removes a stray overlay canvas next to an untracked image', () => {
      const { parent, image } = makeImage();
      const stray = document.createElement('canvas');
      stray.classList.add('paneltranslate-overlay');
      parent.insertBefore(stray, image.nextSibling);
      renderer.clearOverlay(image);
      expect(parent.querySelector('canvas')).toBeNull();
    });
  });

  describe('other render modes', () => {
    it('side-by-side swaps the image for a flex container holding original and translated copies', async () => {
      const { parent, image } = makeImage();
      image.src = 'https://example.com/a.png';

      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'side-by-side',
        preserveOriginal: true,
        fontMatching: false,
        bubbleDetection: false,
        opacity: 1,
        backgroundColor: '#fff',
        textColor: '#000',
      });

      const container = parent.querySelector('.paneltranslate-sidebyside') as HTMLElement;
      expect(container).not.toBeNull();
      expect(container.style.display).toBe('flex');
      expect(parent.contains(image)).toBe(false);
      const imgs = container.querySelectorAll('img');
      expect(imgs).toHaveLength(2);
      imgs.forEach((i) => expect(i.style.width).toBe('50%'));
      expect(container.querySelector('canvas.paneltranslate-overlay')).not.toBeNull();
    });

    it('replace mode draws the image onto a canvas that takes its place', async () => {
      const { parent, image } = makeImage(200, 100, 400, 200);
      image.style.width = '50%';

      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'replace',
        preserveOriginal: false,
        fontMatching: false,
        bubbleDetection: false,
        opacity: 1,
        backgroundColor: '#fff',
        textColor: '#000',
      });

      const canvas = parent.querySelector('canvas.paneltranslate-replaced') as HTMLCanvasElement;
      expect(canvas).not.toBeNull();
      expect(canvas.width).toBe(400);
      expect(canvas.height).toBe(200);
      expect(canvas.style.width).toBe('50%');
      expect(canvas.style.height).toBe('auto');
      expect(parent.contains(image)).toBe(false);
      expect(ctx.drawImage).toHaveBeenCalledWith(image, 0, 0);
      // scale factor 1: region drawn at natural coordinates
      expect(ctx.fillRect).toHaveBeenCalledWith(10, 20, 100, 40);
    });

    it('setRenderMode changes the mode used when none is passed explicitly', async () => {
      const { parent, image } = makeImage();
      renderer.setRenderMode('replace');
      await renderer.renderOverlay(image, [translation('Hi')], [region()]);
      expect(parent.querySelector('canvas.paneltranslate-replaced')).not.toBeNull();
    });

    it('updateAppearance changes defaults for later renders', async () => {
      const { image } = makeImage();
      renderer.updateAppearance({ backgroundColor: '#abcdef', bubbleDetection: false });
      await renderer.renderOverlay(image, [translation('Hi')], [region()]);
      // background colour from updated defaults is applied
      expect(ctx.fillStyle).not.toBe('#ffffff');
      expect(ctx.fillRect).toHaveBeenCalled();
    });

    test('clearing a replace-mode overlay puts the original image back', async () => {
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'replace',
        preserveOriginal: false,
        fontMatching: false,
        bubbleDetection: false,
        opacity: 1,
        backgroundColor: '#fff',
        textColor: '#000',
      });
      renderer.clearOverlay(image);
      expect(parent.contains(image)).toBe(true);
    });
  });

  describe('exportTranslatedImage', () => {
    it('draws the image and its overlay canvas and resolves the blob from toBlob', async () => {
      const { image } = makeImage(200, 100, 400, 200);
      await renderer.renderOverlay(image, [translation('Hi')], [region()]);
      const overlay = image.nextElementSibling;
      ctx.drawImage.mockClear();

      const blob = await renderer.exportTranslatedImage(image);

      expect(ctx.drawImage).toHaveBeenNthCalledWith(1, image, 0, 0);
      expect(ctx.drawImage).toHaveBeenNthCalledWith(2, overlay, 0, 0);
      expect(blob).toBeDefined();
    });

    it('exports just the image when there is no overlay', async () => {
      const { image } = makeImage();
      await renderer.exportTranslatedImage(image);
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    });
  });

  it('createOverlayRenderer returns a working renderer', () => {
    const created = createOverlayRenderer();
    const { image } = makeImage();
    expect(created.hasOverlay(image)).toBe(false);
  });
});
