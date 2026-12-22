import {
  snapRegions,
  snapRegionsToBubbles,
  type PixelGrid,
  type ReadPixels,
} from '@core/translation/bubble-snap';
import type { BoundingBox, TextRegion } from '@core/types';

type Rgb = [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const GREY: Rgb = [150, 150, 150];

/** A page drawn pixel by pixel: jsdom has no canvas, and the module only needs pixels. */
class Page {
  readonly grid: PixelGrid;

  constructor(
    readonly width: number,
    readonly height: number,
    background: Rgb = GREY
  ) {
    this.grid = { data: new Uint8ClampedArray(width * height * 4), width, height };
    this.rect({ x: 0, y: 0, width, height }, background);
  }

  private paint(box: BoundingBox, colour: Rgb, inside: (x: number, y: number) => boolean): this {
    for (let y = Math.max(0, box.y); y < Math.min(this.height, box.y + box.height); y++) {
      for (let x = Math.max(0, box.x); x < Math.min(this.width, box.x + box.width); x++) {
        if (inside(x, y)) this.grid.data.set([...colour, 255], (y * this.width + x) * 4);
      }
    }
    return this;
  }

  rect(box: BoundingBox, colour: Rgb): this {
    return this.paint(box, colour, () => true);
  }

  private oval(box: BoundingBox, colour: Rgb): this {
    const [rx, ry] = [box.width / 2, box.height / 2];
    return this.paint(
      box,
      colour,
      (x, y) => ((x + 0.5 - box.x - rx) / rx) ** 2 + ((y + 0.5 - box.y - ry) / ry) ** 2 <= 1
    );
  }

  bubble(box: BoundingBox, fill: Rgb = WHITE, outline: Rgb = BLACK): this {
    const inner = { x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 };
    return this.oval(box, outline).oval(inner, fill);
  }

  /** A block of エ, `size` apart in both directions. Returns the box the letters cover. */
  text(x: number, y: number, columns: number, rows: number, size = 20, ink = BLACK): BoundingBox {
    const glyph = Math.round(size * 0.8);
    const stroke = Math.max(3, Math.round(size * 0.12));
    const stem = Math.round((glyph - stroke) / 2);
    for (let column = 0; column < columns; column++) {
      for (let row = 0; row < rows; row++) {
        const [gx, gy] = [x + column * size, y + row * size];
        this.rect({ x: gx, y: gy, width: glyph, height: stroke }, ink);
        this.rect({ x: gx + stem, y: gy, width: stroke, height: glyph }, ink);
        this.rect({ x: gx, y: gy + glyph - stroke, width: glyph, height: stroke }, ink);
      }
    }
    const gap = size - glyph;
    return { x, y, width: columns * size - gap, height: rows * size - gap };
  }

  read: ReadPixels = (area) => {
    const data = new Uint8ClampedArray(area.width * area.height * 4);
    for (let y = 0; y < area.height; y++) {
      const from = ((area.y + y) * this.width + area.x) * 4;
      data.set(this.grid.data.subarray(from, from + area.width * 4), y * area.width * 4);
    }
    return { data, width: area.width, height: area.height };
  };

  snap(...regions: TextRegion[]): TextRegion[] {
    return snapRegions(regions, this.width, this.height, this.read);
  }
}

function region(boundingBox: BoundingBox, letters: number, id = 'r1'): TextRegion {
  return {
    id,
    text: 'あ'.repeat(letters),
    boundingBox,
    confidence: 0.9,
    orientation: 'horizontal',
    fontSize: 12,
    language: 'ja',
  };
}

/** Up, to the left and too small: how gpt-4.1 placed its boxes on a real page. */
function misplaced(box: BoundingBox): BoundingBox {
  return {
    x: Math.round(box.x - box.width * 0.18),
    y: Math.round(box.y - box.height * 0.3),
    width: Math.round(box.width * 0.9),
    height: Math.round(box.height * 0.72),
  };
}

function covers(outer: BoundingBox, inner: BoundingBox): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}

function overlap(a: BoundingBox, b: BoundingBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

describe('snapRegions', () => {
  it("moves a misplaced box onto the bubble's text and stays inside the bubble", () => {
    const page = new Page(500, 500);
    const bubble = { x: 140, y: 80, width: 200, height: 320 };
    page.bubble(bubble);
    const text = page.text(210, 170, 3, 7);

    const [snapped] = page.snap(region(misplaced(text), 21));

    expect(covers(snapped.boundingBox, text)).toBe(true);
    expect(covers(bubble, snapped.boundingBox)).toBe(true);
  });

  it('takes free space in the bubble, evenly around the text', () => {
    const page = new Page(500, 500);
    page.bubble({ x: 100, y: 100, width: 300, height: 300 });
    const text = page.text(222, 180, 3, 7);

    const { boundingBox: box } = page.snap(region(text, 21))[0];

    // Vertical Japanese is narrow; the translation gets up to twice its width.
    expect(box.width).toBeGreaterThan(text.width * 1.8);
    expect(box.width).toBeLessThanOrEqual(text.width * 2 + 1);
    expect(box.x + box.width / 2).toBeCloseTo(text.x + text.width / 2, 0);
    expect(box.y + box.height / 2).toBeCloseTo(text.y + text.height / 2, 0);
  });

  it('reports the size and direction of the original lettering', () => {
    const page = new Page(500, 500);
    page.bubble({ x: 100, y: 60, width: 200, height: 380 });
    const text = page.text(170, 130, 2, 10, 24);

    const [snapped] = page.snap(region(misplaced(text), 20));

    expect(snapped.orientation).toBe('vertical');
    expect(snapped.fontSize).toBeGreaterThanOrEqual(18);
    expect(snapped.fontSize).toBeLessThanOrEqual(26);
  });

  it('hugs the text in a dark bubble, where a white plate would stand out', () => {
    const page = new Page(500, 500);
    page.bubble({ x: 140, y: 80, width: 220, height: 320 }, BLACK, WHITE);
    const text = page.text(215, 170, 3, 7, 20, WHITE);

    const { boundingBox: box } = page.snap(region(misplaced(text), 21))[0];

    expect(covers(box, text)).toBe(true);
    expect(box.width).toBeLessThan(text.width + 10);
    expect(box.height).toBeLessThan(text.height + 10);
  });

  it('finds text beside the box, as long as both are in the same bubble', () => {
    const page = new Page(500, 500);
    page.bubble({ x: 60, y: 100, width: 380, height: 300 });
    const text = page.text(270, 200, 5, 4);

    // Ends 20px to the left of the first letter.
    const [snapped] = page.snap(region({ ...text, x: text.x - text.width - 20 }, 20));

    expect(covers(snapped.boundingBox, text)).toBe(true);
  });

  it('is not stretched by specks of compression noise or a drawing in the bubble', () => {
    const page = new Page(600, 600);
    page.bubble({ x: 60, y: 60, width: 480, height: 480 });
    const text = page.text(240, 240, 5, 4);
    page.rect({ x: 180, y: 340, width: 200, height: 90 }, GREY); // the drawing
    [200, 215, 230].forEach((x) => page.rect({ x, y: 270, width: 1, height: 1 }, BLACK));

    const { boundingBox: box } = page.snap(region(text, 20))[0];

    expect(covers(box, text)).toBe(true);
    expect(box.width).toBeGreaterThan(text.width * 1.8);
    expect(box.x + box.width / 2).toBeCloseTo(text.x + text.width / 2, 0);
    expect(overlap(box, { x: 180, y: 340, width: 200, height: 90 })).toBe(0);
  });

  it('finds the edge of a bubble much larger than its text', () => {
    const page = new Page(1000, 1000);
    page.bubble({ x: 100, y: 100, width: 800, height: 800 });
    const text = page.text(420, 460, 8, 4);

    const [snapped] = page.snap(region(misplaced(text), 32));

    expect(covers(snapped.boundingBox, text)).toBe(true);
  });

  it('leaves text alone when the white around it goes on and on, like a whole panel', () => {
    const page = new Page(1400, 1400);
    page.bubble({ x: 100, y: 100, width: 1200, height: 1200 });
    const own = region(misplaced(page.text(620, 660, 8, 4)), 32);

    expect(page.snap(own)).toEqual([own]);
  });

  it('accepts a bubble cut off by the edge of the image', () => {
    const page = new Page(400, 400);
    page.bubble({ x: 80, y: -60, width: 240, height: 260 });
    const text = page.text(150, 40, 5, 4);

    const [snapped] = page.snap(region({ ...text, x: text.x - 25, y: text.y - 20 }, 20));

    expect(covers(snapped.boundingBox, text)).toBe(true);
  });

  it('maps back to image coordinates when the pixels were read at half size', () => {
    const page = new Page(600, 600);
    page.bubble({ x: 100, y: 100, width: 400, height: 400 });
    const text = page.text(200, 220, 5, 4, 40);
    const readHalf: ReadPixels = (area) => {
      const full = page.read(area);
      const [width, height] = [Math.floor(area.width / 2), Math.floor(area.height / 2)];
      const data = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const from = (y * 2 * full.width + x * 2) * 4;
          data.set(full.data.subarray(from, from + 4), (y * width + x) * 4);
        }
      }
      return { data, width, height };
    };

    const [snapped] = snapRegions([region(misplaced(text), 20)], 600, 600, readHalf);

    expect(covers(snapped.boundingBox, text)).toBe(true);
    expect(overlap(snapped.boundingBox, text) / (text.width * text.height)).toBeCloseTo(1);
  });

  describe("keeps the model's own box", () => {
    const expectUntouched = (page: Page, own: TextRegion) => {
      const [result] = page.snap(own);
      expect(result).toBe(own);
    };

    it('for lettering drawn straight onto the art', () => {
      const page = new Page(500, 500);
      expectUntouched(page, region(misplaced(page.text(200, 200, 5, 3)), 15));
    });

    it('for a bubble whose outline does not close', () => {
      const page = new Page(500, 500, WHITE);
      page.bubble({ x: 140, y: 80, width: 220, height: 320 });
      page.rect({ x: 240, y: 60, width: 30, height: 60 }, WHITE);
      expectUntouched(page, region(misplaced(page.text(215, 170, 3, 7)), 21));
    });

    it('for a light patch that fades out, where part of the text could lie beyond it', () => {
      const page = new Page(500, 500, WHITE);
      for (let ring = 0; ring < 100; ring++) {
        const shade = 155 + ring;
        const inset = 50 + ring;
        page.rect({ x: inset, y: inset, width: 500 - inset * 2, height: 500 - inset * 2 }, [
          shade,
          shade,
          shade,
        ]);
      }
      expectUntouched(page, region(page.text(200, 200, 5, 5), 25));
    });

    it('for lettering with a white edge, which breaks off between letters', () => {
      const page = new Page(500, 500);
      // The edges of the first two letters meet; the third stands on its own.
      page.rect({ x: 95, y: 195, width: 118, height: 58 }, WHITE);
      page.rect({ x: 215, y: 195, width: 58, height: 58 }, WHITE);
      expectUntouched(page, region(page.text(100, 200, 3, 1, 60), 3));
    });

    it('for text that runs on past a white shape', () => {
      const page = new Page(500, 500);
      page.bubble({ x: 150, y: 170, width: 110, height: 110 });
      expectUntouched(page, region(page.text(107, 207, 10, 2), 20));
    });

    it('for a patch with far more marks than letters, such as screentone', () => {
      const page = new Page(500, 500);
      page.bubble({ x: 100, y: 100, width: 300, height: 300 });
      for (let y = 160; y < 340; y += 10) {
        for (let x = 160; x < 340; x += 10) {
          page.rect({ x, y, width: 6, height: 6 }, BLACK);
        }
      }
      expectUntouched(page, region({ x: 180, y: 180, width: 140, height: 140 }, 6));
    });

    it('for an empty bubble', () => {
      const page = new Page(500, 500);
      page.bubble({ x: 100, y: 100, width: 300, height: 300 });
      expectUntouched(page, region({ x: 200, y: 200, width: 100, height: 100 }, 6));
    });

    it('for a box with no size or outside the image', () => {
      const page = new Page(200, 200, WHITE);
      expectUntouched(page, region({ x: 50, y: 50, width: 0, height: 0 }, 3));
      expectUntouched(page, region({ x: 900, y: 900, width: 40, height: 40 }, 3));
    });
  });

  describe('with several regions', () => {
    it('gives each text block of a joined bubble its own place, side by side', () => {
      const page = new Page(700, 500);
      page.bubble({ x: 110, y: 90, width: 420, height: 300 });
      const left = page.text(200, 190, 4, 5);
      const right = page.text(340, 190, 4, 5);

      const [a, b] = page.snap(
        region({ ...left, y: left.y - 20 }, 20, 'a'),
        region({ ...right, y: right.y - 20 }, 20, 'b')
      );

      expect(covers(a.boundingBox, left)).toBe(true);
      expect(covers(b.boundingBox, right)).toBe(true);
      expect(overlap(a.boundingBox, b.boundingBox)).toBe(0);
    });

    it('keeps two regions apart when the model split one text in two', () => {
      const page = new Page(500, 500);
      page.bubble({ x: 100, y: 100, width: 300, height: 300 });
      const text = page.text(190, 200, 6, 4);
      const top = region({ ...text, height: text.height / 2 }, 12, 'top');
      const bottom = region(
        { ...text, y: text.y + text.height / 2, height: text.height / 2 },
        12,
        'bottom'
      );

      expect(page.snap(top, bottom)).toEqual([top, bottom]);
    });

    it('leaves the order and ids alone', () => {
      const page = new Page(700, 500);
      page.bubble({ x: 40, y: 60, width: 220, height: 320 });
      const inBubble = page.text(120, 160, 3, 7);
      const onArt = page.text(450, 200, 5, 3);

      const result = page.snap(
        region(misplaced(onArt), 15, 'art'),
        region(misplaced(inBubble), 21, 'bubble')
      );

      expect(result.map((r) => r.id)).toEqual(['art', 'bubble']);
      expect(result[0].boundingBox).toEqual(misplaced(onArt));
      expect(covers(result[1].boundingBox, inBubble)).toBe(true);
    });
  });
});

describe('snapRegionsToBubbles', () => {
  const scope = globalThis as unknown as Record<string, unknown>;
  const saved = { bitmap: scope.createImageBitmap, canvas: scope.OffscreenCanvas };
  let close: jest.Mock;
  let drawn: Array<{ width: number; height: number }>;

  /** Decodes to `page`. The canvas samples it the way drawImage would. */
  function decodeTo(page: Page): void {
    close = jest.fn();
    drawn = [];
    scope.createImageBitmap = jest.fn(async () => ({
      width: page.width,
      height: page.height,
      close,
    }));
    scope.OffscreenCanvas = class {
      width = 1;
      height = 1;
      private area = [0, 0, 1, 1];
      getContext() {
        return {
          fillRect: () => undefined,
          drawImage: (_bitmap: unknown, ...[x, y, width, height]: number[]) => {
            this.area = [x, y, width, height];
          },
          getImageData: (): PixelGrid => {
            const [x0, y0, width, height] = this.area;
            const data = new Uint8ClampedArray(this.width * this.height * 4);
            for (let y = 0; y < this.height; y++) {
              for (let x = 0; x < this.width; x++) {
                const px = Math.min(
                  page.width - 1,
                  Math.floor(x0 + ((x + 0.5) * width) / this.width)
                );
                const py = Math.min(
                  page.height - 1,
                  Math.floor(y0 + ((y + 0.5) * height) / this.height)
                );
                const from = (py * page.width + px) * 4;
                data.set(page.grid.data.subarray(from, from + 4), (y * this.width + x) * 4);
              }
            }
            drawn.push({ width: this.width, height: this.height });
            return { data, width: this.width, height: this.height };
          },
        };
      }
    };
  }

  afterEach(() => {
    scope.createImageBitmap = saved.bitmap;
    scope.OffscreenCanvas = saved.canvas;
  });

  it('works in the coordinates of the page even if the picture it got is another size', async () => {
    // The page shows the image at 1000x1000; what was fetched is 500x500.
    const page = new Page(500, 500);
    page.bubble({ x: 140, y: 80, width: 200, height: 320 });
    const text = page.text(210, 170, 3, 7);
    const doubled = {
      x: text.x * 2,
      y: text.y * 2,
      width: text.width * 2,
      height: text.height * 2,
    };
    decodeTo(page);

    const [snapped] = await snapRegionsToBubbles(
      new Blob(['image']),
      [region(misplaced(doubled), 21)],
      1000,
      1000
    );

    expect(covers(snapped.boundingBox, doubled)).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('reads large areas scaled down', async () => {
    const page = new Page(1600, 1600);
    page.bubble({ x: 100, y: 100, width: 1400, height: 1400 });
    const text = page.text(400, 500, 10, 8, 80);
    decodeTo(page);

    const [snapped] = await snapRegionsToBubbles(
      new Blob(['image']),
      [region(misplaced(text), 80)],
      1600,
      1600
    );

    expect(covers(snapped.boundingBox, text)).toBe(true);
    expect(drawn.length).toBeGreaterThan(0);
    drawn.forEach(({ width, height }) => expect(width * height).toBeLessThan(410_000));
  });

  it('does not decode anything when there is no text', async () => {
    decodeTo(new Page(10, 10));
    expect(await snapRegionsToBubbles(new Blob(['image']), [], 10, 10)).toEqual([]);
    expect(scope.createImageBitmap).not.toHaveBeenCalled();
  });

  it('frees the bitmap and reports the problem when the picture cannot be read', async () => {
    decodeTo(new Page(500, 500));
    scope.OffscreenCanvas = class {
      getContext() {
        throw new Error('no canvas');
      }
    };
    const own = region({ x: 10, y: 10, width: 50, height: 50 }, 3);
    await expect(snapRegionsToBubbles(new Blob(['image']), [own], 500, 500)).rejects.toThrow(
      'no canvas'
    );
    expect(close).toHaveBeenCalledTimes(1);
  });
});
