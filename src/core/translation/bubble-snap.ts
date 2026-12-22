import { BoundingBox, TextRegion } from '../types';
import { letteringSize, MIN_LETTERING, textOrientation } from './vision';

/**
 * Moves a vision model's text boxes onto the text they describe.
 *
 * OpenAI and Claude models read and translate a page well but place their boxes
 * loosely, often half a bubble off, so the translation covered one line of the
 * original and the next still showed. The pixels can settle it: a speech bubble
 * is a flat patch of colour closed off by an outline, and what is inside it is
 * the text.
 *
 * Every check fails towards the model's own box. Text drawn straight onto the
 * art, open bubbles and screentone all keep the position they came with.
 */

/** RGBA pixels, laid out like a canvas ImageData. */
export interface PixelGrid {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Reads part of the image. A large area may come back scaled down. */
export type ReadPixels = (area: BoundingBox) => PixelGrid;

/** Whole pixels; right and bottom are exclusive. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Which sides of a grid are the edge of the image itself, not just of the part that was read. */
export interface ImageEdges {
  left: boolean;
  top: boolean;
  right: boolean;
  bottom: boolean;
}

type Rgb = [number, number, number];

/** Per channel: how far a pixel may be from the bubble's colour and still belong to it. */
const SAME_COLOUR = 32;
/** Per channel: how far an outline, or the art behind a borderless bubble, must stand out from it. */
const OUTLINE_CONTRAST = 40;
/** Enough to separate glyph strokes, small enough to flood-fill quickly. */
const MAX_PIXELS = 400_000;
/**
 * How far around the model's box to look, as a multiple of its longer side. A
 * patch that runs on past this is more likely a panel or the page than a bubble,
 * and the marks in it are not all text.
 */
const REACHES = [1, 3];

const widthOf = (r: Rect): number => r.right - r.left;
const heightOf = (r: Rect): number => r.bottom - r.top;
const areaOf = (r: Rect): number => Math.max(0, widthOf(r)) * Math.max(0, heightOf(r));

function intersection(a: Rect, b: Rect): Rect {
  return {
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom),
  };
}

function union(a: Rect, b: Rect): Rect {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

/** Empty space between two boxes, 0 when they touch or overlap. */
function gapBetween(a: Rect, b: Rect): number {
  return Math.max(0, a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
}

function matches(data: Uint8ClampedArray, pixel: number, colour: Rgb, tolerance: number): boolean {
  const at = pixel * 4;
  return (
    Math.abs(data[at] - colour[0]) <= tolerance &&
    Math.abs(data[at + 1] - colour[1]) <= tolerance &&
    Math.abs(data[at + 2] - colour[2]) <= tolerance
  );
}

/** The most common colours inside `area`, most common first. */
function flatColours({ data, width }: PixelGrid, area: Rect): Rgb[] {
  const step = Math.max(1, Math.floor(Math.sqrt(areaOf(area) / 20_000)));
  const bins = new Map<number, { count: number; sum: Rgb }>();
  let samples = 0;

  for (let y = area.top; y < area.bottom; y += step) {
    for (let x = area.left; x < area.right; x += step) {
      const at = (y * width + x) * 4;
      const [r, g, b] = [data[at], data[at + 1], data[at + 2]];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bin = bins.get(key) ?? { count: 0, sum: [0, 0, 0] };
      bin.count += 1;
      bin.sum[0] += r;
      bin.sum[1] += g;
      bin.sum[2] += b;
      bins.set(key, bin);
      samples += 1;
    }
  }

  const colours: Rgb[] = [];
  for (const { count, sum } of [...bins.values()].sort((a, b) => b.count - a.count)) {
    if (colours.length === 3 || count < samples * 0.08) break;
    const colour = sum.map((total) => total / count) as Rgb;
    const isNew = colours.every((known) =>
      known.some((channel, i) => Math.abs(channel - colour[i]) > SAME_COLOUR)
    );
    if (isNew) colours.push(colour);
  }
  return colours;
}

/** The patch of `colour` that covers most of `guess`, followed as far as it goes in the grid. */
function patchUnder(
  { data, width, height }: PixelGrid,
  guess: Rect,
  colour: Rgb
): { labels: Int32Array; id: number; box: Rect } | null {
  const labels = new Int32Array(width * height);
  const queue = new Int32Array(width * height);
  let best: { id: number; box: Rect; hits: number } | null = null;
  let id = 0;

  for (let y = guess.top; y < guess.bottom; y++) {
    for (let x = guess.left; x < guess.right; x++) {
      const start = y * width + x;
      if (labels[start] !== 0 || !matches(data, start, colour, SAME_COLOUR)) continue;

      id += 1;
      labels[start] = id;
      queue[0] = start;
      let tail = 1;
      let hits = 0;
      const box: Rect = { left: x, top: y, right: x + 1, bottom: y + 1 };

      const visit = (pixel: number): void => {
        if (labels[pixel] === 0 && matches(data, pixel, colour, SAME_COLOUR)) {
          labels[pixel] = id;
          queue[tail++] = pixel;
        }
      };

      for (let head = 0; head < tail; head++) {
        const pixel = queue[head];
        const px = pixel % width;
        const py = (pixel - px) / width;
        if (px < box.left) box.left = px;
        if (px >= box.right) box.right = px + 1;
        if (py < box.top) box.top = py;
        if (py >= box.bottom) box.bottom = py + 1;
        if (px >= guess.left && px < guess.right && py >= guess.top && py < guess.bottom) hits += 1;
        if (px > 0) visit(pixel - 1);
        if (px < width - 1) visit(pixel + 1);
        if (py > 0) visit(pixel - width);
        if (py < height - 1) visit(pixel + width);
      }

      if (!best || hits > best.hits) best = { id, box, hits };
    }
  }

  return best && best.hits >= areaOf(guess) * 0.15 ? { labels, id: best.id, box: best.box } : null;
}

/** Closed: stays clear of the grid's border, except along one edge of the image itself. */
function isClosed(patch: Rect, { width, height }: PixelGrid, edges: ImageEdges): boolean {
  const touched = [
    patch.left === 0 && edges.left,
    patch.top === 0 && edges.top,
    patch.right === width && edges.right,
    patch.bottom === height && edges.bottom,
  ].filter(Boolean).length;
  const leaks =
    (patch.left === 0 && !edges.left) ||
    (patch.top === 0 && !edges.top) ||
    (patch.right === width && !edges.right) ||
    (patch.bottom === height && !edges.bottom);
  return !leaks && touched <= 1;
}

const UNSEEN = 0;
const PAPER = 1;
const OUTSIDE = 2;
const INK = 3;

/** The patch's surroundings as cells, with a one-cell margin so the outside is all connected. */
interface BubbleMap {
  cells: Uint8Array;
  width: number;
  height: number;
  /** Grid position of cell (0, 0). */
  originX: number;
  originY: number;
}

/** Mark everything reachable from outside the patch. What stays UNSEEN is enclosed by it. */
function mapBubble(labels: Int32Array, id: number, box: Rect, gridWidth: number): BubbleMap {
  const width = widthOf(box) + 2;
  const height = heightOf(box) + 2;
  const cells = new Uint8Array(width * height);
  for (let y = box.top; y < box.bottom; y++) {
    for (let x = box.left; x < box.right; x++) {
      if (labels[y * gridWidth + x] === id) {
        cells[(y - box.top + 1) * width + (x - box.left + 1)] = PAPER;
      }
    }
  }
  floodCells({ cells, width, height }, 0, OUTSIDE);
  return { cells, width, height, originX: box.left - 1, originY: box.top - 1 };
}

/** Re-mark the cells that are the same as `start` and joined to it, diagonals included. */
function floodCells(
  { cells, width, height }: Pick<BubbleMap, 'cells' | 'width' | 'height'>,
  start: number,
  mark: number
): { box: Rect; size: number } {
  const stack = [start];
  const from = cells[start];
  cells[start] = mark;
  const x0 = start % width;
  const y0 = (start - x0) / width;
  const box: Rect = { left: x0, top: y0, right: x0 + 1, bottom: y0 + 1 };
  let size = 0;

  while (stack.length > 0) {
    const cell = stack.pop() as number;
    const x = cell % width;
    const y = (cell - x) / width;
    size += 1;
    if (x < box.left) box.left = x;
    if (x >= box.right) box.right = x + 1;
    if (y < box.top) box.top = y;
    if (y >= box.bottom) box.bottom = y + 1;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const next = ny * width + nx;
        if (cells[next] === from) {
          cells[next] = mark;
          stack.push(next);
        }
      }
    }
  }
  return { box, size };
}

/**
 * Whether the patch really ends in an outline (or in art of another colour)
 * rather than fading out, which would leave part of the bubble, and of its
 * text, on the wrong side.
 */
function hasOutline(map: BubbleMap, { data, width, height }: PixelGrid, colour: Rgb): boolean {
  const directions = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  let border = 0;
  let outlined = 0;

  for (let y = 1; y < map.height - 1; y++) {
    for (let x = 1; x < map.width - 1; x++) {
      if (map.cells[y * map.width + x] !== PAPER) continue;
      for (const [dx, dy] of directions) {
        if (map.cells[(y + dy) * map.width + x + dx] !== OUTSIDE) continue;
        const gx = map.originX + x;
        const gy = map.originY + y;
        if (gx + dx < 0 || gy + dy < 0 || gx + dx >= width || gy + dy >= height) continue;
        border += 1;
        for (let step = 1; step <= 3; step++) {
          const px = gx + dx * step;
          const py = gy + dy * step;
          if (px < 0 || py < 0 || px >= width || py >= height) break;
          if (!matches(data, py * width + px, colour, OUTLINE_CONTRAST)) {
            outlined += 1;
            break;
          }
        }
      }
    }
  }
  return border > 0 && outlined >= border * 0.8;
}

/**
 * The block of glyphs the model's text describes: the marks under its box and
 * every mark within reach of those. Reach is measured in glyphs, so a second
 * text block in a joined bubble, or a face on a white background, stays out.
 */
function textBlock(map: BubbleMap, guess: Rect, text: string): Rect | null {
  const letters = Math.max(1, text.replace(/\s+/g, '').length);
  const glyph = Math.max(4, letteringSize(areaOf(guess), text));

  const marks: Rect[] = [];
  for (let cell = 0; cell < map.cells.length; cell++) {
    if (map.cells[cell] !== UNSEEN) continue;
    const { box, size } = floodCells(map, cell, INK);
    const span = Math.max(widthOf(box), heightOf(box));
    if (size < 3 || span < glyph * 0.08) {
      floodCells(map, cell, PAPER); // compression noise
      continue;
    }
    if (span > glyph * 4) continue; // art, not lettering
    marks.push(box);
    if (marks.length > 3000) return null; // screentone
  }
  if (marks.length === 0) return null;

  const pending = new Set(marks);
  let frontier = marks.filter((mark) => areaOf(intersection(mark, guess)) > 0);
  if (frontier.length === 0) {
    // The box sits in the bubble but beside its text: start from the nearest mark.
    const nearest = marks.reduce((a, b) => (gapBetween(b, guess) < gapBetween(a, guess) ? b : a));
    if (gapBetween(nearest, guess) > glyph * 3) return null;
    frontier = [nearest];
  }
  frontier.forEach((mark) => pending.delete(mark));

  let block = frontier.reduce(union);
  let count = 0;
  while (frontier.length > 0) {
    count += frontier.length;
    const next: Rect[] = [];
    for (const mark of pending) {
      if (frontier.some((known) => gapBetween(known, mark) <= glyph * 1.5)) next.push(mark);
    }
    next.forEach((mark) => {
      pending.delete(mark);
      block = union(block, mark);
    });
    frontier = next;
  }

  // Does this ink look like that text? One mark per letter at the very least
  // half the time, and not the dozens per letter that a texture has.
  if (count < letters / 3 || count > letters * 12) return null;
  const ratio = areaOf(block) / areaOf(guess);
  return ratio >= 1 / 8 && ratio <= 8 ? block : null;
}

/**
 * Whether the patch only hugs the lettering: the white edge around letters drawn
 * straight onto the art. Such an edge breaks off between letters, so part of the
 * text could be missing from it. A bubble leaves room on at least one side.
 */
function isHalo(patch: Rect, block: Rect, guess: Rect, text: string): boolean {
  const room = Math.max(
    block.left - patch.left,
    block.top - patch.top,
    patch.right - block.right,
    patch.bottom - block.bottom
  );
  return room < letteringSize(Math.max(areaOf(block), areaOf(guess)), text) * 0.35;
}

/** Whether the patch holds only part of the text, which runs on across the art beside it. */
function isFragment(patch: Rect, block: Rect, guess: Rect): boolean {
  const most = areaOf(guess) * 0.6;
  return areaOf(intersection(patch, guess)) < most && areaOf(block) < most;
}

/**
 * Widen the block inside the bubble, both sides together so it stays centred on
 * the original text. A translation usually needs more room than vertical
 * Japanese left it.
 */
function growInBubble(map: BubbleMap, block: Rect): Rect {
  const rowIsClear = (y: number, left: number, right: number): boolean => {
    if (y < 0 || y >= map.height || left < 0 || right > map.width) return false;
    for (let x = left; x < right; x++) {
      if (map.cells[y * map.width + x] !== PAPER) return false;
    }
    return true;
  };
  const columnIsClear = (x: number, top: number, bottom: number): boolean => {
    if (x < 0 || x >= map.width || top < 0 || bottom > map.height) return false;
    for (let y = top; y < bottom; y++) {
      if (map.cells[y * map.width + x] !== PAPER) return false;
    }
    return true;
  };

  const grown = { ...block };
  const limitX = widthOf(block) / 2;
  const limitY = heightOf(block) / 2;
  for (let growing = true; growing;) {
    growing = false;
    if (
      block.left - grown.left < limitX &&
      columnIsClear(grown.left - 1, grown.top, grown.bottom) &&
      columnIsClear(grown.right, grown.top, grown.bottom)
    ) {
      grown.left -= 1;
      grown.right += 1;
      growing = true;
    }
    if (
      block.top - grown.top < limitY &&
      rowIsClear(grown.top - 1, grown.left, grown.right) &&
      rowIsClear(grown.bottom, grown.left, grown.right)
    ) {
      grown.top -= 1;
      grown.bottom += 1;
      growing = true;
    }
  }
  return grown;
}

/**
 * Find the text of the bubble that `guess` lands on. `text` is the text itself,
 * `room` that text plus the free space around it. Null when there is no closed
 * bubble there, or what is in it does not look like the text.
 */
export function findBubbleText(
  grid: PixelGrid,
  guess: Rect,
  text: string,
  edges: ImageEdges
): { text: Rect; room: Rect } | null {
  const area = intersection(guess, { left: 0, top: 0, right: grid.width, bottom: grid.height });
  if (widthOf(area) < 4 || heightOf(area) < 4) return null;

  for (const colour of flatColours(grid, area)) {
    const patch = patchUnder(grid, area, colour);
    if (!patch || !isClosed(patch.box, grid, edges)) continue;

    const map = mapBubble(patch.labels, patch.id, patch.box, grid.width);
    if (!hasOutline(map, grid, colour)) continue;

    const toMap = (r: Rect): Rect => ({
      left: r.left - map.originX,
      top: r.top - map.originY,
      right: r.right - map.originX,
      bottom: r.bottom - map.originY,
    });
    const toGrid = (r: Rect): Rect => ({
      left: r.left + map.originX,
      top: r.top + map.originY,
      right: r.right + map.originX,
      bottom: r.bottom + map.originY,
    });

    const marks = textBlock(map, toMap(area), text);
    if (!marks) continue;
    const block = toGrid(marks);
    if (isHalo(patch.box, block, area, text) || isFragment(patch.box, block, area)) continue;

    // The plate behind a translation is white, so only a white bubble hides a
    // bigger one. Anywhere else keep it tight to the text.
    const isWhite = Math.min(...colour) >= 232;
    return { text: block, room: isWhite ? toGrid(growInBubble(map, marks)) : block };
  }
  return null;
}

/** Where a region belongs: `tight` covers its text, `roomy` also takes the free space around it. */
interface Placement {
  tight: Rect;
  roomy: Rect;
  region: TextRegion;
}

/** Look for the region's bubble, near its box first and then further out. */
function locate(
  region: TextRegion,
  imageWidth: number,
  imageHeight: number,
  readPixels: ReadPixels
): Placement | null {
  const box = region.boundingBox;
  const image: Rect = { left: 0, top: 0, right: imageWidth, bottom: imageHeight };

  for (const reach of REACHES) {
    const margin = Math.max(48, reach * Math.max(box.width, box.height));
    const part = intersection(image, {
      left: Math.floor(box.x - margin),
      top: Math.floor(box.y - margin),
      right: Math.ceil(box.x + box.width + margin),
      bottom: Math.ceil(box.y + box.height + margin),
    });
    if (widthOf(part) < 4 || heightOf(part) < 4) return null;

    const grid = readPixels({
      x: part.left,
      y: part.top,
      width: widthOf(part),
      height: heightOf(part),
    });
    const scaleX = grid.width / widthOf(part);
    const scaleY = grid.height / heightOf(part);
    const found = findBubbleText(
      grid,
      {
        left: Math.floor((box.x - part.left) * scaleX),
        top: Math.floor((box.y - part.top) * scaleY),
        right: Math.ceil((box.x + box.width - part.left) * scaleX),
        bottom: Math.ceil((box.y + box.height - part.top) * scaleY),
      },
      region.text,
      {
        left: part.left === image.left,
        top: part.top === image.top,
        right: part.right === image.right,
        bottom: part.bottom === image.bottom,
      }
    );
    if (!found) continue;

    const toImage = (r: Rect): Rect => ({
      left: part.left + r.left / scaleX,
      top: part.top + r.top / scaleY,
      right: part.left + r.right / scaleX,
      bottom: part.top + r.bottom / scaleY,
    });
    const block = toImage(found.text);
    const lettering = letteringSize(areaOf(block), region.text);
    // Glyphs have soft edges: cover a little more than the marks themselves.
    const edge = Math.max(2, lettering * 0.08);
    const tight = intersection(image, {
      left: block.left - edge,
      top: block.top - edge,
      right: block.right + edge,
      bottom: block.bottom + edge,
    });
    return {
      tight,
      roomy: union(tight, toImage(found.room)),
      region: {
        ...region,
        fontSize: Math.max(MIN_LETTERING, Math.round(lettering)),
        orientation: textOrientation(widthOf(block), heightOf(block)),
      },
    };
  }
  return null;
}

/** Move each region onto its bubble's text, where one can be made out. */
export function snapRegions(
  regions: TextRegion[],
  imageWidth: number,
  imageHeight: number,
  readPixels: ReadPixels
): TextRegion[] {
  const placements = regions.map((region) => locate(region, imageWidth, imageHeight, readPixels));

  return regions.map((region, i) => {
    const own = placements[i];
    if (!own) return region;
    const others = placements.filter((other, j): other is Placement => j !== i && other !== null);

    // Two regions on the same text means the model split one bubble in two.
    // Its own boxes at least keep the two translations apart.
    const sharesText = others.some(
      ({ tight }) =>
        areaOf(intersection(own.tight, tight)) > Math.min(areaOf(own.tight), areaOf(tight)) * 0.25
    );
    if (sharesText) return region;

    // Neighbours in a joined bubble may both have grown into the gap between them.
    const crowded = others.some(({ roomy }) => areaOf(intersection(own.roomy, roomy)) > 0);
    const place = crowded ? own.tight : own.roomy;
    return {
      ...own.region,
      boundingBox: {
        x: place.left,
        y: place.top,
        width: widthOf(place),
        height: heightOf(place),
      },
    };
  });
}

/** `snapRegions` for an encoded image. Runs anywhere OffscreenCanvas does, service workers included. */
export async function snapRegionsToBubbles(
  image: Blob,
  regions: TextRegion[],
  naturalWidth: number,
  naturalHeight: number
): Promise<TextRegion[]> {
  if (regions.length === 0) return regions;

  const bitmap = await createImageBitmap(image);
  try {
    const canvas = new OffscreenCanvas(1, 1);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return regions;

    // An on-page capture can be a different size from the image it stands for.
    const scaleX = bitmap.width / naturalWidth;
    const scaleY = bitmap.height / naturalHeight;
    return snapRegions(regions, naturalWidth, naturalHeight, (area) => {
      const width = area.width * scaleX;
      const height = area.height * scaleY;
      const shrink = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)));
      canvas.width = Math.max(1, Math.round(width * shrink));
      canvas.height = Math.max(1, Math.round(height * shrink));
      ctx.fillStyle = '#fff'; // under any transparency
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        bitmap,
        area.x * scaleX,
        area.y * scaleY,
        width,
        height,
        0,
        0,
        canvas.width,
        canvas.height
      );
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    });
  } finally {
    bitmap.close();
  }
}
