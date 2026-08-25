import { coveredFraction, boxesOverlap, BUBBLE_RESCUE_COVERAGE } from '@core/ocr';
import { BoundingBox } from '@core/types';

const box = (x: number, y: number, width: number, height: number): BoundingBox => ({
  x,
  y,
  width,
  height,
});

describe('coveredFraction', () => {
  // A speech bubble, and one line of text sitting inside it.
  const bubble = box(0, 0, 200, 200); // 40,000 sq px
  const oneLine = box(20, 20, 160, 20); // 3,200 sq px, fully inside

  // The regression this guards: the rescue filter used boxesOverlap, which
  // normalises by the SMALLER box. A fully contained line scores ~1.0 there,
  // so one line found inside a bubble disabled rescue for the whole bubble --
  // exactly the partial reads pass 2 exists to repair.
  it('reports a bubble as mostly unread when only one line was found', () => {
    expect(coveredFraction(bubble, [oneLine])).toBeLessThan(BUBBLE_RESCUE_COVERAGE);

    // The old predicate considered this a full overlap, which is the bug.
    expect(boxesOverlap(bubble, oneLine)).toBe(true);
  });

  it('reports a bubble as read once most of it is covered', () => {
    const most = box(0, 0, 200, 150); // 75% of the bubble
    expect(coveredFraction(bubble, [most])).toBeGreaterThanOrEqual(BUBBLE_RESCUE_COVERAGE);
  });

  it('accumulates coverage across several lines', () => {
    const lines = [box(0, 0, 200, 60), box(0, 70, 200, 60)]; // 60% together
    expect(coveredFraction(bubble, lines)).toBeCloseTo(0.6, 2);
  });

  it('is zero when nothing overlaps', () => {
    expect(coveredFraction(bubble, [box(500, 500, 50, 50)])).toBe(0);
    expect(coveredFraction(bubble, [])).toBe(0);
  });

  it('never exceeds one even when regions overlap each other', () => {
    const overlapping = [bubble, bubble, bubble];
    expect(coveredFraction(bubble, overlapping)).toBe(1);
  });

  it('treats a degenerate box as fully covered rather than dividing by zero', () => {
    expect(coveredFraction(box(0, 0, 0, 0), [oneLine])).toBe(1);
  });
});
