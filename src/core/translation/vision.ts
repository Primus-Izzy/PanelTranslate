import { Language, TextRegion, Translation, TranslationProvider } from '../types';

/**
 * Shared plumbing for the "one call reads and translates the image" providers.
 *
 * Gemini, OpenAI and Anthropic all take an image plus a prompt and return a
 * JSON array of bubbles. Only the transport differs, so the prompt, the JSON
 * salvaging and the bubble-to-region mapping live here and each provider
 * module supplies just its own HTTP call.
 */

export interface VisionResult {
  regions: TextRegion[];
  translations: Translation[];
}

interface VisionBubble {
  original: string;
  translation: string;
  /** [ymin, xmin, ymax, xmax], normalized to 0-1000. */
  box: [number, number, number, number];
}

/** The instruction every vision provider gets. Identical wording keeps output comparable. */
export function buildVisionPrompt(sourceLanguage: Language, targetLanguage: Language): string {
  const sourceHint =
    sourceLanguage && sourceLanguage !== 'auto'
      ? `The text is in language code "${sourceLanguage}".`
      : 'Detect the language of the text automatically.';

  return [
    'You are a manga and comic translation engine.',
    'Find every distinct text region in this image (speech bubbles, captions, sound effects).',
    sourceHint,
    `Translate each region into language code "${targetLanguage}".`,
    'Respond with ONLY a JSON array. Each element:',
    '{"original": "<text exactly as written>", "translation": "<translated text>", "box": [ymin, xmin, ymax, xmax]}',
    'Box coordinates are integers normalized to 0-1000 relative to the image.',
    'Order regions in natural reading order. If there is no text, return [].',
  ].join('\n');
}

/**
 * Pull the JSON array out of a model response. Models wrap JSON in code fences
 * or add a sentence of preamble often enough that trusting the raw body, even
 * with a JSON response format requested, loses real translations.
 */
export function extractJsonArray(text: string, label: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error(`${label} response contained no JSON array`);
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

/** Smallest lettering size to report, so a translation never starts out unreadable. */
export const MIN_LETTERING = 12;

const FULL_WIDTH =
  /[\u1100-\u11ff\u3000-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/;

/**
 * Size of the original lettering, read off the area its text covers: a CJK
 * letter fills about one em by a line, a Latin one a little over half that.
 */
export function letteringSize(area: number, text: string): number {
  const lineHeight = 1.25;
  let ems = 0;
  for (const letter of text) {
    if (letter.trim()) ems += (FULL_WIDTH.test(letter) ? 1 : 0.55) * lineHeight;
  }
  return Math.sqrt(area / Math.max(lineHeight, ems));
}

export function textOrientation(width: number, height: number): TextRegion['orientation'] {
  return height > width * 1.5 ? 'vertical' : 'horizontal';
}

/** Map the model's bubble list into pixel-space regions plus translations. */
export function parseVisionBubbles(
  raw: unknown,
  naturalWidth: number,
  naturalHeight: number,
  sourceLanguage: string,
  provider: TranslationProvider,
  label: string
): VisionResult {
  if (!Array.isArray(raw)) {
    throw new Error(`${label} response was not an array`);
  }

  const regions: TextRegion[] = [];
  const translations: Translation[] = [];
  const now = Date.now();

  raw.forEach((item, index) => {
    const bubble = item as Partial<VisionBubble>;
    if (!bubble || typeof bubble.original !== 'string' || typeof bubble.translation !== 'string') {
      return;
    }

    const original = bubble.original.trim();
    const translated = bubble.translation.trim();
    if (!original || !translated) {
      return;
    }

    let box = { x: 0, y: 0, width: naturalWidth, height: naturalHeight };
    if (Array.isArray(bubble.box) && bubble.box.length === 4) {
      const [ymin, xmin, ymax, xmax] = bubble.box.map((v) => Number(v));
      if ([ymin, xmin, ymax, xmax].every((v) => Number.isFinite(v)) && ymax > ymin && xmax > xmin) {
        const clamp = (v: number) => Math.min(1000, Math.max(0, v));
        box = {
          x: (clamp(xmin) / 1000) * naturalWidth,
          y: (clamp(ymin) / 1000) * naturalHeight,
          width: ((clamp(xmax) - clamp(xmin)) / 1000) * naturalWidth,
          height: ((clamp(ymax) - clamp(ymin)) / 1000) * naturalHeight,
        };
      }
    }

    const id = `${provider}_${now}_${index}`;
    regions.push({
      id,
      text: original,
      boundingBox: box,
      confidence: 0.9,
      orientation: textOrientation(box.width, box.height),
      fontSize: Math.max(
        MIN_LETTERING,
        Math.round(letteringSize(box.width * box.height, original))
      ),
      language: sourceLanguage,
    });
    translations.push({
      id,
      originalText: original,
      translatedText: translated,
      confidence: 0.9,
      provider,
      detectedLanguage: sourceLanguage,
    });
  });

  return { regions, translations };
}
