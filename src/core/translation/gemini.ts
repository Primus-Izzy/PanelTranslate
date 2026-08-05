import { Language, TextRegion, Translation } from '../types';
import { fetchWithRetry } from './index';
import type { TranslationProviderInterface } from './index';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

/**
 * Tried in order when the configured model is missing for a key. Google
 * retires model IDs on its own schedule, so a hard-pinned model strands
 * users with a working key and a dead default.
 */
export const GEMINI_MODEL_FALLBACKS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-flash-latest',
  'gemini-1.5-flash',
];

/** Preferred model first, then the fallback chain, deduplicated. */
export function geminiModelCandidates(preferred?: string): string[] {
  const head = preferred && preferred.trim() ? [preferred.trim()] : [];
  return [...new Set([...head, ...GEMINI_MODEL_FALLBACKS])];
}

export class GeminiApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'GeminiApiError';
    this.status = status;
  }
}

/** True when the error means "this model ID does not exist for this key". */
export function isGeminiModelMissing(error: unknown): boolean {
  if (!(error instanceof GeminiApiError)) return false;
  return error.status === 404 || /not found|is not supported/i.test(error.message);
}

export interface GeminiVisionResult {
  regions: TextRegion[];
  translations: Translation[];
}

interface GeminiBubble {
  original: string;
  translation: string;
  box: [number, number, number, number]; // [ymin, xmin, ymax, xmax] normalized to 0-1000
}

function extractJson(text: string): unknown {
  // The model sometimes wraps JSON in code fences despite responseMimeType.
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Gemini response contained no JSON array');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

/** Parse the model's bubble list into pixel-space regions + translations. Exported for unit tests. */
export function parseGeminiBubbles(
  raw: unknown,
  naturalWidth: number,
  naturalHeight: number,
  sourceLanguage: string
): GeminiVisionResult {
  if (!Array.isArray(raw)) {
    throw new Error('Gemini response was not an array');
  }

  const regions: TextRegion[] = [];
  const translations: Translation[] = [];
  const now = Date.now();

  raw.forEach((item, index) => {
    const bubble = item as Partial<GeminiBubble>;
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

    const id = `gemini_${now}_${index}`;
    regions.push({
      id,
      text: original,
      boundingBox: box,
      confidence: 0.9,
      orientation: box.height > box.width * 1.5 ? 'vertical' : 'horizontal',
      fontSize: Math.max(12, Math.round(box.height * 0.2)),
      language: sourceLanguage,
    });
    translations.push({
      id,
      originalText: original,
      translatedText: translated,
      confidence: 0.9,
      provider: 'gemini',
      detectedLanguage: sourceLanguage,
    });
  });

  return { regions, translations };
}

async function callGemini(
  apiKey: string,
  model: string,
  body: Record<string, unknown>
): Promise<string> {
  const response = await fetchWithRetry(`${GEMINI_BASE}/${model}:generateContent?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      detail = err?.error?.message ?? detail;
    } catch {
      // keep status
    }
    throw new GeminiApiError(`Gemini API error: ${detail}`, response.status);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text ?? '')
    .join('');
  if (!text) {
    throw new Error('Gemini returned an empty response');
  }
  return text;
}

/**
 * Call Gemini, walking the model fallback chain when the preferred model ID
 * is gone (404 / NOT_FOUND). Returns the working model alongside the text so
 * callers can pin it and skip dead models on later calls.
 */
export async function callGeminiWithFallback(
  apiKey: string,
  preferredModel: string | undefined,
  body: Record<string, unknown>
): Promise<{ text: string; model: string }> {
  const candidates = geminiModelCandidates(preferredModel);
  let lastError: unknown = null;

  for (const model of candidates) {
    try {
      const text = await callGemini(apiKey, model, body);
      return { text, model };
    } catch (error) {
      if (isGeminiModelMissing(error)) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  const lastDetail = lastError instanceof Error ? ` Last error: ${lastError.message}` : '';
  throw new Error(
    `No Gemini model in [${candidates.join(', ')}] is available for this key.${lastDetail}`
  );
}

export interface GeminiKeyCheck {
  ok: boolean;
  /** Google's actual error text (invalid key, API disabled, quota), not a guess. */
  error?: string;
  modelCount?: number;
  /** First model from the candidate chain this key can actually use. */
  resolvedModel?: string;
}

/**
 * Validate a key against the models list endpoint. This is the cheapest call
 * that authenticates, and unlike a bare fetch it surfaces Google's real error
 * message so the settings page can show why a key failed.
 */
export async function checkGeminiKey(
  apiKey: string,
  preferredModel?: string
): Promise<GeminiKeyCheck> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, error: 'No key provided' };
  }

  let response: Response;
  try {
    response = await fetchWithRetry(`${GEMINI_BASE}?pageSize=200&key=${encodeURIComponent(key)}`, {
      method: 'GET',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'network error';
    return { ok: false, error: `Could not reach the Gemini API (${detail})` };
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      detail = err?.error?.message ?? detail;
    } catch {
      // keep status
    }
    return { ok: false, error: detail };
  }

  try {
    const data = await response.json();
    const names: string[] = Array.isArray(data?.models)
      ? data.models.map((m: { name?: string }) => String(m?.name ?? '').replace(/^models\//, ''))
      : [];
    const resolvedModel = geminiModelCandidates(preferredModel).find((c) => names.includes(c));
    return { ok: true, modelCount: names.length, resolvedModel };
  } catch {
    return { ok: true };
  }
}

/** One call does OCR + translation: image in, positioned translations out. */
export async function translateImageWithGemini(params: {
  apiKey: string;
  model?: string;
  base64Data: string;
  mimeType: string;
  sourceLanguage: Language;
  targetLanguage: Language;
  naturalWidth: number;
  naturalHeight: number;
}): Promise<GeminiVisionResult> {
  const {
    apiKey,
    model = DEFAULT_GEMINI_MODEL,
    base64Data,
    mimeType,
    sourceLanguage,
    targetLanguage,
    naturalWidth,
    naturalHeight,
  } = params;

  const sourceHint =
    sourceLanguage && sourceLanguage !== 'auto'
      ? `The text is in language code "${sourceLanguage}".`
      : 'Detect the language of the text automatically.';

  const prompt = [
    'You are a manga and comic translation engine.',
    'Find every distinct text region in this image (speech bubbles, captions, sound effects).',
    sourceHint,
    `Translate each region into language code "${targetLanguage}".`,
    'Respond with ONLY a JSON array. Each element:',
    '{"original": "<text exactly as written>", "translation": "<translated text>", "box": [ymin, xmin, ymax, xmax]}',
    'Box coordinates are integers normalized to 0-1000 relative to the image.',
    'Order regions in natural reading order. If there is no text, return [].',
  ].join('\n');

  const { text } = await callGeminiWithFallback(apiKey, model, {
    contents: [
      {
        parts: [{ inline_data: { mime_type: mimeType, data: base64Data } }, { text: prompt }],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  });

  const detected = sourceLanguage === 'auto' ? 'auto' : sourceLanguage;
  return parseGeminiBubbles(extractJson(text), naturalWidth, naturalHeight, detected);
}

/** Text-only Gemini provider so the AI key also serves the classic pipeline as a fallback. */
export class GeminiProvider implements TranslationProviderInterface {
  private apiKey: string;
  private model: string;
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, model = DEFAULT_GEMINI_MODEL) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    const startTime = Date.now();
    const sourceHint = from === 'auto' ? 'Detect the source language.' : `Source language: ${from}.`;
    const result = await callGeminiWithFallback(this.apiKey, this.model, {
      contents: [
        {
          parts: [
            {
              text: `Translate the following text into language code "${to}". ${sourceHint}\nRespond with ONLY the translated text, no explanations.\n\n${text}`,
            },
          ],
        },
      ],
      generationConfig: { temperature: 0.1 },
    });

    // Pin the model that answered so later calls skip retired IDs.
    this.model = result.model;

    return {
      id: `gemini_${Date.now()}`,
      originalText: text,
      translatedText: result.text.trim(),
      confidence: 0.9,
      provider: 'gemini',
      detectedLanguage: from,
      processingTime: Date.now() - startTime,
    };
  }

  async detectLanguage(): Promise<Language> {
    return 'auto';
  }

  getSupportedLanguages(): Language[] {
    // Gemini is not list-constrained; expose the common set the UI offers.
    return ['en', 'ja', 'ko', 'zh', 'zh-cn', 'zh-tw', 'es', 'fr', 'de', 'pt', 'it', 'ru', 'ar', 'hi', 'id', 'vi', 'th', 'tr', 'pl', 'nl', 'yo', 'ig', 'ha'];
  }

  async isAvailable(): Promise<boolean> {
    if (!this.apiKey) return false;
    if (process.env.NODE_ENV === 'test') return true;
    if (this.availabilityChecked) return this.cachedAvailability;

    const check = await checkGeminiKey(this.apiKey, this.model);
    this.cachedAvailability = check.ok;
    this.availabilityChecked = true;
    return this.cachedAvailability;
  }

  getRateLimit() {
    return {
      requestsPerMinute: 15,
      charactersPerDay: 1_000_000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
  }
}

/** Deterministic provider for automated tests: translation is `[<lang>] <text>`. */
export class PassthroughProvider implements TranslationProviderInterface {
  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    return {
      id: `test_${Date.now()}`,
      originalText: text,
      translatedText: `[${to}] ${text}`,
      confidence: 1,
      provider: 'test',
      detectedLanguage: from,
      processingTime: 0,
    };
  }

  async detectLanguage(): Promise<Language> {
    return 'en';
  }

  getSupportedLanguages(): Language[] {
    return ['en', 'ja', 'ko', 'zh'];
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  getRateLimit() {
    return {
      requestsPerMinute: 1000,
      charactersPerDay: 1_000_000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
  }
}
