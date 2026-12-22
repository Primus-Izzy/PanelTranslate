import { Language, Translation } from '../types';
import { fetchWithRetry } from './index';
import type { TranslationProviderInterface } from './index';
import {
  buildVisionPrompt,
  extractJsonArray,
  parseVisionBubbles,
  type VisionResult,
} from './vision';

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

export type GeminiVisionResult = VisionResult;

/** Parse the model's bubble list into pixel-space regions + translations. Exported for unit tests. */
export function parseGeminiBubbles(
  raw: unknown,
  naturalWidth: number,
  naturalHeight: number,
  sourceLanguage: string
): GeminiVisionResult {
  return parseVisionBubbles(raw, naturalWidth, naturalHeight, sourceLanguage, 'gemini', 'Gemini');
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

  const prompt = buildVisionPrompt(sourceLanguage, targetLanguage);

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
  return parseGeminiBubbles(
    extractJsonArray(text, 'Gemini'),
    naturalWidth,
    naturalHeight,
    detected
  );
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
    const sourceHint =
      from === 'auto' ? 'Detect the source language.' : `Source language: ${from}.`;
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
    return [
      'en',
      'ja',
      'ko',
      'zh',
      'zh-cn',
      'zh-tw',
      'es',
      'fr',
      'de',
      'pt',
      'it',
      'ru',
      'ar',
      'hi',
      'id',
      'vi',
      'th',
      'tr',
      'pl',
      'nl',
      'yo',
      'ig',
      'ha',
    ];
  }

  async isAvailable(): Promise<boolean> {
    if (!this.apiKey) return false;
    if (process.env.NODE_ENV === 'test') return true;
    if (this.availabilityChecked) return this.cachedAvailability;

    const check = await checkGeminiKey(this.apiKey, this.model);
    this.cachedAvailability = check.ok;
    // Only a yes is kept: after a network failure the next try must ask again.
    this.availabilityChecked = check.ok;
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
