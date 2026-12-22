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
    scale: jest.fn(),
    translate: jest.fn(),
    rotate: jest.fn(),
    imageSmoothingQuality: 'low',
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

type Box = { top: number; left: number; width: number; height: number };
const rect = (box: Box) =>
  ({ ...box, right: box.left + box.width, bottom: box.top + box.height }) as DOMRect;

/** Let the page show the image somewhere else, at the size it had. */
function moveTo(image: HTMLImageElement, place: { top: number; left: number }) {
  const { width, height } = image.getBoundingClientRect();
  image.getBoundingClientRect = () => rect({ ...place, width, height });
}

const observers = ResizeObserver as unknown as jest.Mock;
/** What the newest overlay watches the layout with. */
const layoutObserver = () =>
  observers.mock.results.at(-1)!.value as { observe: jest.Mock; disconnect: jest.Mock };
const layoutChanged = () => observers.mock.calls.at(-1)![0]();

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

    it('scales region boxes from natural to display size', async () => {
      const { image } = makeImage(200, 100, 400, 200); // 0.5 scale

      await renderer.renderOverlay(image, [translation('Hello')], [region()], {
        mode: 'overlay',
        fontMatching: false,
        opacity: 0.5,
        backgroundColor: '#ffeeaa',
        textColor: '#123456',
      });

      expect(ctx.fillRect).toHaveBeenCalledWith(5, 10, 50, 20);
      expect(ctx.globalAlpha).toBe(0.5);
      expect(ctx.fillStyle).toBe('#123456');
      expect(ctx.fillText).toHaveBeenCalledWith('Hello', 5 + 25, expect.any(Number));
      expect(ctx.drawImage).not.toHaveBeenCalled();
    });

    it('does not let an earlier label show through a see-through one', async () => {
      const { image } = makeImage(200, 100, 400, 200);
      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'overlay',
        opacity: 0.5,
      });
      expect(ctx.clearRect).toHaveBeenCalledWith(5, 10, 50, 20);
    });

    it('draws no plate when the background is transparent', async () => {
      const { image } = makeImage();
      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'overlay',
        opacity: 1,
        backgroundColor: 'transparent',
      });
      expect(ctx.fillRect).not.toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalled();
    });

    it.each([
      ['contain', 100, 100], // a 2:1 picture in a square box
      ['scale-down', 100, 100],
      ['cover', 200, 200],
      ['none', 200, 200],
      ['fill', 100, 200],
    ])('draws labels at the scale of the picture for object-fit: %s', async (fit, x, y) => {
      const { image } = makeImage(200, 200, 400, 200);
      image.style.objectFit = fit;
      image.style.objectPosition = 'left top';
      const whole = region({ boundingBox: { x: 0, y: 0, width: 200, height: 200 } });

      await renderer.renderOverlay(image, [translation('Hi')], [whole], { mode: 'overlay' });

      // half of the picture's width and all of its height
      const [, , width, height] = ctx.fillRect.mock.calls[0];
      expect([width, height]).toEqual([x, fit === 'fill' ? 200 : y]);
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      expect(canvas.style.objectFit).toBe(fit);
      expect(canvas.style.objectPosition).toBe('left top');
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
            fontMatching: false,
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

    it('clearOverlay removes the canvas and stops following the image', async () => {
      const add = jest.spyOn(window, 'addEventListener');
      const remove = jest.spyOn(window, 'removeEventListener');
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);

      const scroll = add.mock.calls.find((c) => c[0] === 'scroll')!;
      const resize = add.mock.calls.find((c) => c[0] === 'resize')!;

      renderer.clearOverlay(image);

      expect(parent.querySelector('canvas')).toBeNull();
      expect(renderer.hasOverlay(image)).toBe(false);
      // `capture` is part of what identifies a listener
      expect(remove).toHaveBeenCalledWith('scroll', scroll[1], { capture: true });
      expect(remove).toHaveBeenCalledWith('resize', resize[1]);
      expect(layoutObserver().disconnect).toHaveBeenCalled();
    });

    it('repositions the canvas by the offset between image and canvas on scroll', async () => {
      const { image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      // image now appears 30px lower than the canvas landed
      moveTo(image, { top: 30, left: 12 });

      window.dispatchEvent(new Event('scroll'));

      expect(canvas.style.top).toBe('30px');
      expect(canvas.style.left).toBe('12px');
      expect(canvas.style.width).toBe('200px');
    });

    it('follows when a panel inside the page scrolls', async () => {
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      moveTo(image, { top: -50, left: 0 });

      parent.dispatchEvent(new Event('scroll')); // does not bubble

      expect((image.nextElementSibling as HTMLElement).style.top).toBe('-50px');
    });

    it('follows when the layout changes without any scrolling', async () => {
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      const watched = layoutObserver().observe.mock.calls.map(([element]) => element);
      expect(watched).toEqual([image, parent, document.body, document.documentElement]);

      moveTo(image, { top: 700, left: 0 });
      layoutChanged();

      expect((image.nextElementSibling as HTMLElement).style.top).toBe('700px');
    });

    it('is in the right place again after being hidden while the page scrolled', async () => {
      const { image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      renderer.setAllOverlaysVisible(false);
      moveTo(image, { top: -80, left: 0 });
      window.dispatchEvent(new Event('scroll'));

      renderer.setAllOverlaysVisible(true);

      expect((image.nextElementSibling as HTMLElement).style.top).toBe('-80px');
    });

    it('goes when the page takes the image away, and comes back with it', async () => {
      const { parent, image } = makeImage();
      await renderer.renderOverlay(image, [translation('A')], [region()]);

      image.remove();
      layoutChanged();
      expect(parent.querySelector('canvas')).toBeNull();

      parent.append(image);
      layoutChanged();
      expect(image.nextElementSibling!.tagName).toBe('CANVAS');
    });

    it('waits with the drawing until the page shows the image', async () => {
      // a reader with an <img> for every page of the chapter, all but one hidden
      const { image } = makeImage(200, 100, 400, 200);
      const shown = image.getBoundingClientRect;
      image.getBoundingClientRect = () => rect({ top: 0, left: 0, width: 0, height: 0 });

      await renderer.renderOverlay(image, [translation('Hi')], [region()]);
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      expect(canvas.style.display).toBe('none');
      expect(ctx.fillText).not.toHaveBeenCalled();

      image.getBoundingClientRect = shown; // its turn
      layoutChanged();
      expect(canvas.style.display).toBe('');
      expect([canvas.width, canvas.height]).toEqual([200, 100]);
      expect(ctx.fillRect).toHaveBeenCalledWith(5, 10, 50, 20);
    });

    it('goes and comes with its page', async () => {
      const { image } = makeImage();
      const shown = image.getBoundingClientRect;
      await renderer.renderOverlay(image, [translation('Hi')], [region()]);
      const canvas = image.nextElementSibling as HTMLCanvasElement;

      image.getBoundingClientRect = () => rect({ top: 0, left: 0, width: 0, height: 0 });
      layoutChanged();
      expect(canvas.style.display).toBe('none');

      image.getBoundingClientRect = shown;
      layoutChanged();
      expect(canvas.style.display).toBe('');
      expect(ctx.fillText).toHaveBeenCalledTimes(1); // no need to draw it again
    });

    it('is drawn again when the page shows the image much larger', async () => {
      const { image } = makeImage(200, 100, 800, 400);
      await renderer.renderOverlay(image, [translation('Hi')], [region()]);
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      const showAt = (width: number) => {
        image.getBoundingClientRect = () => rect({ top: 0, left: 0, width, height: width / 2 });
        layoutChanged();
        return [canvas.width, canvas.style.width];
      };
      expect(showAt(250)).toEqual([200, '250px']); // stretched a little
      expect(showAt(800)).toEqual([800, '800px']); // the reader's "original size"
      expect(showAt(200)).toEqual([800, '200px']); // smaller is sharp enough
    });

    it('stays inside a panel that cuts off the image', async () => {
      const { parent, image } = makeImage(200, 100);
      parent.style.overflow = 'auto';
      parent.getBoundingClientRect = () => rect({ top: 20, left: 0, width: 150, height: 60 });

      await renderer.renderOverlay(image, [translation('A')], [region()]);

      // 20 above the panel, 50 right of it, 20 below it
      expect((image.nextElementSibling as HTMLElement).style.clipPath).toBe(
        'inset(20px 50px 20px 0px)'
      );
    });

    it('covers the image inside something the page has scaled', async () => {
      const { image } = makeImage(300, 150); // 200x100, shown at 1.5 times that
      Object.defineProperty(image, 'offsetWidth', { value: 200 });
      moveTo(image, { top: 45, left: 0 });

      await renderer.renderOverlay(image, [translation('A')], [region()]);

      const { style } = image.nextElementSibling as HTMLElement;
      expect([style.width, style.height, style.top]).toEqual(['200px', '100px', '30px']);
    });

    it('sits directly above the image, below what the page puts over it', async () => {
      const { image } = makeImage();
      image.style.zIndex = '3';
      await renderer.renderOverlay(image, [translation('A')], [region()]);
      expect((image.nextElementSibling as HTMLElement).style.zIndex).toBe('3');
    });

    it('leaves nothing behind when drawing fails', async () => {
      const { parent, image } = makeImage();
      ctx.fillRect.mockImplementation(() => {
        throw new Error('canvas broke');
      });
      await expect(
        renderer.renderOverlay(image, [translation('A')], [region()], { mode: 'side-by-side' })
      ).rejects.toThrow('canvas broke');
      expect(parent.innerHTML).toBe(image.outerHTML);
      expect(image.style.width).toBe('');
      expect(renderer.hasOverlay(image)).toBe(false);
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

  describe.each(['overlay', 'side-by-side', 'replace'] as const)('in %s mode', (mode) => {
    it("keeps the page's own image where the page put it", async () => {
      const { parent, image } = makeImage();
      const before = parent.cloneNode(true) as HTMLElement;

      await renderer.renderOverlay(image, [translation('Hi')], [region()], { mode });
      expect(image.parentElement).toBe(parent);
      expect(parent.querySelectorAll('img')).toHaveLength(1);
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      expect(canvas.classList.contains('paneltranslate-overlay')).toBe(true);
      expect(canvas.style.pointerEvents).toBe('none');

      renderer.clearOverlay(image);
      expect(parent.children).toHaveLength(before.children.length);
      expect(image.style.cssText).toBe('');
    });
  });

  describe('replace', () => {
    it('draws the whole picture with solid labels, as large as the page shows it', async () => {
      const { image } = makeImage(200, 100, 400, 200);

      await renderer.renderOverlay(image, [translation('Hi')], [region()], {
        mode: 'replace',
        opacity: 0.4,
        backgroundColor: '#ffeeaa',
      });

      expect(ctx.drawImage.mock.calls).toEqual([[image, 0, 0, 200, 100]]);
      expect(ctx.fillRect).toHaveBeenCalledWith(5, 10, 50, 20);
      expect(ctx.globalAlpha).toBe(1);
      // clearing would cut a hole in the picture
      expect(ctx.clearRect).not.toHaveBeenCalled();
      // all the pixels of the file, so that it stays sharp when zoomed in
      const canvas = image.nextElementSibling as HTMLCanvasElement;
      expect([canvas.width, canvas.height]).toEqual([400, 200]);
      expect(ctx.scale).toHaveBeenCalledWith(2, 2);
      expect([canvas.style.width, canvas.style.height]).toEqual(['200px', '100px']);
    });

    it('does not keep every pixel of a very large scan', async () => {
      const { image } = makeImage(800, 1200, 6000, 9000);
      await renderer.renderOverlay(image, [], [], { mode: 'replace' });
      const { width, height } = image.nextElementSibling as HTMLCanvasElement;
      expect(width * height).toBeLessThan(8_100_000);
      expect(width).toBeGreaterThan(2 * 800);
      expect(height / width).toBeCloseTo(1.5, 2);
    });
  });

  describe('side by side', () => {
    const show = (image: HTMLImageElement) =>
      renderer.renderOverlay(image, [translation('Hi')], [region()], { mode: 'side-by-side' });

    it('gives the image room for two and draws the translated picture in the right half', async () => {
      const { image } = makeImage(200, 100, 400, 200);
      // The page shows it as wide as it is asked to.
      image.getBoundingClientRect = () =>
        rect({ top: 0, left: 10, width: parseFloat(image.style.width) || 200, height: 100 });
      await show(image);

      const { style } = image;
      expect(style.width).toBe('404px'); // two of 200 and a little space
      expect(style.maxWidth).toBe('100%');
      expect(style.height).toBe('auto');
      // the original in the left half
      expect([style.objectFit, style.objectPosition]).toEqual(['contain', 'left top']);
      expect(style.getPropertyPriority('width')).toBe('important');

      const canvas = image.nextElementSibling as HTMLCanvasElement;
      expect([canvas.style.left, canvas.style.width]).toEqual(['214px', '200px']);
      expect(ctx.drawImage).toHaveBeenCalledTimes(1);
    });

    it('gives the room back while the original is shown, and keeps what the page set', async () => {
      const { image } = makeImage(200, 100, 400, 200);
      image.style.cssText = 'width: 50%; height: 300px !important;';
      await show(image);

      renderer.setOverlayVisible(image, false);
      expect(image.style.width).toBe('50%');
      expect(image.style.height).toBe('300px');
      expect(image.style.getPropertyPriority('height')).toBe('important');
      expect(image.style.objectFit).toBe('');

      renderer.setOverlayVisible(image, true);
      expect(image.style.width).toBe('404px');
    });

    it('makes no room in an image that is hidden, or it would never appear again', async () => {
      const { image } = makeImage(200, 100, 400, 200);
      const shown = image.getBoundingClientRect;
      await show(image);
      image.getBoundingClientRect = () => rect({ top: 0, left: 0, width: 0, height: 0 });
      renderer.setAllOverlaysVisible(false);
      renderer.setAllOverlaysVisible(true);
      expect(image.style.cssText).toBe('');

      image.getBoundingClientRect = shown;
      layoutChanged();
      expect(image.style.width).toBe('404px');
    });

    it('does not undo a size the page has set in the meantime', async () => {
      const { image } = makeImage(200, 100, 400, 200);
      await show(image);
      image.style.width = '900px'; // the reader's zoom button

      renderer.clearOverlay(image);

      expect(image.style.width).toBe('900px');
      expect(image.style.height).toBe('');
    });

    it('stays in the middle when the image was wider than the picture in it', async () => {
      const wide = makeImage(1000, 100, 400, 200).image;
      wide.style.objectFit = 'contain';
      await show(wide);
      expect([wide.style.width, wide.style.marginLeft]).toEqual(['404px', 'auto']);

      const tight = makeImage(200, 100, 400, 200).image;
      await show(tight);
      expect(tight.style.marginLeft).toBe('');
    });
  });

  it('setRenderMode changes the mode used when none is passed explicitly', async () => {
    const { image } = makeImage();
    renderer.setRenderMode('replace');
    await renderer.renderOverlay(image, [translation('Hi')], [region()]);
    expect(ctx.drawImage).toHaveBeenCalled();
  });

  it('updateAppearance changes defaults for later renders', async () => {
    const { image } = makeImage();
    const fills: string[] = [];
    Object.defineProperty(ctx, 'fillStyle', { set: (colour: string) => fills.push(colour) });
    renderer.updateAppearance({ backgroundColor: '#abcdef' });
    await renderer.renderOverlay(image, [translation('Hi')], [region()]);
    expect(fills).toContain('#abcdef');
  });

  it('createOverlayRenderer returns a working renderer', () => {
    const created = createOverlayRenderer();
    const { image } = makeImage();
    expect(created.hasOverlay(image)).toBe(false);
  });
});
