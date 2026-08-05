import {
  isoToTesseractLanguages,
  languagesCoveredBy,
  AUTO_OCR_LANGUAGES,
} from '@core/ocr/languages';
import { TesseractOCREngine, dropSparseOversizedRegions } from '@core/ocr';
import { TextRegion, BoundingBox } from '@core/types';

describe('isoToTesseractLanguages', () => {
  it('maps common manga languages', () => {
    expect(isoToTesseractLanguages('ja')).toBe('jpn');
    expect(isoToTesseractLanguages('ko')).toBe('kor');
    expect(isoToTesseractLanguages('zh')).toBe('chi_sim');
    expect(isoToTesseractLanguages('zh-tw')).toBe('chi_tra');
    expect(isoToTesseractLanguages('en')).toBe('eng');
  });

  it('auto covers all main comic scripts, not just Japanese', () => {
    // The old auto value (jpn+eng) read Korean manhwa with Japanese models.
    const langs = isoToTesseractLanguages('auto').split('+');
    expect(langs).toEqual(expect.arrayContaining(['jpn', 'eng', 'kor', 'chi_sim']));
    expect(isoToTesseractLanguages(undefined)).toBe(AUTO_OCR_LANGUAGES);
  });

  it('defaults auto and unknown to the full comic-script combo', () => {
    expect(isoToTesseractLanguages('auto')).toBe(AUTO_OCR_LANGUAGES);
    expect(isoToTesseractLanguages(undefined)).toBe(AUTO_OCR_LANGUAGES);
    expect(isoToTesseractLanguages('xx')).toBe(AUTO_OCR_LANGUAGES);
  });
});

describe('TesseractOCREngine.analyzeLayout', () => {
  const engine = new TesseractOCREngine();

  function region(overrides: Partial<TextRegion>): TextRegion {
    return {
      id: 'r',
      text: 'text',
      boundingBox: { x: 0, y: 0, width: 100, height: 20 },
      confidence: 0.9,
      orientation: 'horizontal',
      fontSize: 14,
      ...overrides,
    };
  }

  it('detects top-to-bottom reading for mostly vertical text', () => {
    const layout = engine.analyzeLayout([
      region({ orientation: 'vertical' }),
      region({ orientation: 'vertical' }),
      region({ orientation: 'horizontal' }),
    ]);
    expect(layout.readingDirection).toBe('ttb');
  });

  it('classifies large text as sound effects', () => {
    const layout = engine.analyzeLayout([region({ fontSize: 40 })]);
    expect(layout.bubbleType).toBe('sound_effect');
  });

  it('rates complexity by region count', () => {
    expect(engine.analyzeLayout([region({})]).layoutComplexity).toBe('simple');
    const six = Array.from({ length: 6 }, () => region({}));
    expect(engine.analyzeLayout(six).layoutComplexity).toBe('complex');
  });
});

describe('dropSparseOversizedRegions', () => {
  const image = { width: 1000, height: 1000 };

  function region(text: string, box: Partial<BoundingBox>): TextRegion {
    return {
      id: 'r',
      text,
      boundingBox: { x: 0, y: 0, width: 100, height: 20, ...box },
      confidence: 0.9,
      orientation: 'horizontal',
      fontSize: 14,
    };
  }

  it('keeps normal bubble-sized regions', () => {
    const regions = [region('こんにちは', { width: 200, height: 80 })];
    expect(dropSparseOversizedRegions(regions, image)).toHaveLength(1);
  });

  it('drops a near-empty region that spans most of the page', () => {
    // The failure this guards: one stray glyph in a page-wide box rendered as
    // a band of translated text smeared across the artwork.
    const regions = [region('|', { width: 900, height: 400 })];
    expect(dropSparseOversizedRegions(regions, image)).toHaveLength(0);
  });

  it('drops on either dimension alone', () => {
    const tallOnly = [region('.', { width: 40, height: 400 })];
    const wideOnly = [region('.', { width: 900, height: 10 })];
    expect(dropSparseOversizedRegions(tallOnly, image)).toHaveLength(0);
    expect(dropSparseOversizedRegions(wideOnly, image)).toHaveLength(0);
  });

  it('keeps an oversized region when it actually carries text', () => {
    const regions = [region('a long line of real dialogue', { width: 900, height: 400 })];
    expect(dropSparseOversizedRegions(regions, image)).toHaveLength(1);
  });

  it('ignores whitespace when measuring how much text a region holds', () => {
    // "a b" is 3 non-whitespace characters, so it stays sparse despite length 5.
    const regions = [region('a b', { width: 900, height: 400 })];
    expect(dropSparseOversizedRegions(regions, image)).toHaveLength(0);
  });

  it('leaves small regions alone however little text they hold', () => {
    const regions = [region('!', { width: 30, height: 30 })];
    expect(dropSparseOversizedRegions(regions, image)).toHaveLength(1);
  });
});

describe('languagesCoveredBy (bundled traineddata routing)', () => {
  const bundle = ['eng', 'jpn', 'kor', 'chi_sim'];

  it('accepts sets fully inside the bundle', () => {
    expect(languagesCoveredBy('jpn+eng', bundle)).toBe(true);
    expect(languagesCoveredBy('kor', bundle)).toBe(true);
    expect(languagesCoveredBy('jpn+eng+kor+chi_sim', bundle)).toBe(true);
  });

  it('rejects sets needing anything outside the bundle', () => {
    expect(languagesCoveredBy('chi_tra', bundle)).toBe(false);
    expect(languagesCoveredBy('jpn+tha', bundle)).toBe(false);
    expect(languagesCoveredBy('', bundle)).toBe(false);
    expect(languagesCoveredBy('jpn', [])).toBe(false);
  });
});
