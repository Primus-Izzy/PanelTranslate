import { Language, Translation } from '../types';
import { fetchWithRetry } from './index';
import type { TranslationProviderInterface } from './index';
import {
  buildVisionPrompt,
  extractJsonArray,
  parseVisionBubbles,
  type VisionResult,
} from './vision';

export const DEFAULT_ANTHROPIC_MODEL = 'claude-sonnet-5-5';
const ANTHROPIC_BASE = 'https://api.anthropic.com/v1';
const ANTHROPIC_VERSION = '2023-06-01';

/**
 * Room for the reply plus any thinking: Claude 5 models think adaptively, and
 * thinking counts toward max_tokens even though its text is not returned.
 */
const ANTHROPIC_MAX_TOKENS = 8192;

/**
 * Tried in order when the configured model is not available to a key. Model
 * IDs are retired on Anthropic's schedule, so a hard-pinned default would
 * eventually strand a working key.
 */
export const ANTHROPIC_MODEL_FALLBACKS = [
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  'claude-haiku-4-5',
];

/**
 * Models the Claude API has retired: requests for them return 404. Matched as
 * prefixes so dated snapshots count too. Saved settings can still hold one,
 * including this extension's own earlier default, claude-sonnet-4-5 (retired
 * on 30 November 2026).
 */
const RETIRED_ANTHROPIC_MODELS = [
  'claude-instant',
  'claude-2',
  'claude-3',
  'claude-sonnet-4-0',
  'claude-sonnet-4-20250514',
  'claude-sonnet-4-5',
  'claude-opus-4-0',
  'claude-opus-4-20250514',
  'claude-opus-4-1',
];

export function isRetiredAnthropicModel(model: string): boolean {
  const id = model.trim().toLowerCase();
  return RETIRED_ANTHROPIC_MODELS.some(
    (retired) => id === retired || id.startsWith(`${retired}-`) || id.startsWith(`${retired}.`)
  );
}

/**
 * Claude 5 generation models take output_config.effort; earlier ones such as
 * claude-haiku-4-5 reject it.
 */
function supportsEffort(model: string): boolean {
  return /^claude-(?:sonnet|haiku|opus|fable|mythos)-5(?:[.-]|$)/.test(model);
}

/**
 * Preferred model first, then the fallback chain, deduplicated. A retired
 * preferred model is skipped rather than spending a 404 on every request.
 */
export function anthropicModelCandidates(preferred?: string): string[] {
  const id = preferred?.trim() ?? '';
  const head = id && !isRetiredAnthropicModel(id) ? [id] : [];
  return [...new Set([...head, ...ANTHROPIC_MODEL_FALLBACKS])];
}

export class AnthropicApiError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AnthropicApiError';
    this.status = status;
  }
}

/** 404 or a not_found_error means "try the next model", anything else is fatal. */
export function isAnthropicModelMissing(error: unknown): boolean {
  if (!(error instanceof AnthropicApiError)) return false;
  if (error.status === 404) return true;
  return /not_found_error|model:|does not exist/i.test(error.message);
}

async function callAnthropic(apiKey: string, model: string, content: unknown[]): Promise<string> {
  const response = await fetchWithRetry(`${ANTHROPIC_BASE}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      // Without this the API rejects browser-origin requests outright. An
      // extension service worker is a browser context as far as CORS is
      // concerned, and the key is the user's own.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    // No temperature: Claude 5 models reject non-default sampling settings.
    // Translation is a simple job, so low effort keeps their adaptive
    // thinking short, or skips it on most requests.
    body: JSON.stringify({
      model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      messages: [{ role: 'user', content }],
      ...(supportsEffort(model) ? { output_config: { effort: 'low' } } : {}),
    }),
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      detail = err?.error?.message ?? detail;
    } catch {
      // keep status
    }
    throw new AnthropicApiError(`Claude API error: ${detail}`, response.status);
  }

  const data = await response.json();
  // A decline is an HTTP 200 with stop_reason "refusal". Say so plainly
  // rather than failing later with "empty response" or "no JSON array".
  if (data?.stop_reason === 'refusal') {
    const category = data?.stop_details?.category;
    throw new Error(
      `Claude declined to translate this content${category ? ` (${category})` : ''}.`
    );
  }
  const text = Array.isArray(data?.content)
    ? data.content
        .map((part: { type?: string; text?: string }) =>
          part?.type === 'text' ? (part.text ?? '') : ''
        )
        .join('')
    : '';
  if (!text.trim()) {
    throw new Error('Claude returned an empty response');
  }
  return text;
}

/**
 * Call Claude, walking the model fallback chain when the preferred model is
 * unavailable. Returns the model that answered so callers can pin it.
 */
export async function callAnthropicWithFallback(
  apiKey: string,
  preferredModel: string | undefined,
  content: unknown[]
): Promise<{ text: string; model: string }> {
  const candidates = anthropicModelCandidates(preferredModel);
  let lastError: unknown = null;

  for (const model of candidates) {
    try {
      const text = await callAnthropic(apiKey, model, content);
      return { text, model };
    } catch (error) {
      if (isAnthropicModelMissing(error)) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  const lastDetail = lastError instanceof Error ? ` Last error: ${lastError.message}` : '';
  throw new Error(
    `No Claude model in [${candidates.join(', ')}] is available for this key.${lastDetail}`
  );
}

export interface AnthropicKeyCheck {
  ok: boolean;
  /** Anthropic's actual error text (invalid key, no credit), not a guess. */
  error?: string;
  modelCount?: number;
  /** First model from the candidate chain this key can actually use. */
  resolvedModel?: string;
}

/**
 * Validate a key against the models list endpoint. Cheapest call that
 * authenticates, and it surfaces Anthropic's real error text so the settings
 * page can say why a key failed instead of guessing.
 */
export async function checkAnthropicKey(
  apiKey: string,
  preferredModel?: string
): Promise<AnthropicKeyCheck> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, error: 'No key provided' };
  }

  let response: Response;
  try {
    response = await fetchWithRetry(`${ANTHROPIC_BASE}/models?limit=1000`, {
      method: 'GET',
      headers: {
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'network error';
    return { ok: false, error: `Could not reach the Claude API (${detail})` };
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
    const names: string[] = Array.isArray(data?.data)
      ? data.data.map((m: { id?: string }) => String(m?.id ?? ''))
      : [];
    const resolvedModel = anthropicModelCandidates(preferredModel).find((c) => names.includes(c));
    return { ok: true, modelCount: names.length, resolvedModel };
  } catch {
    return { ok: true };
  }
}

/** One call does OCR + translation: image in, positioned translations out. */
export async function translateImageWithAnthropic(params: {
  apiKey: string;
  model?: string;
  base64Data: string;
  mimeType: string;
  sourceLanguage: Language;
  targetLanguage: Language;
  naturalWidth: number;
  naturalHeight: number;
}): Promise<VisionResult> {
  const {
    apiKey,
    model = DEFAULT_ANTHROPIC_MODEL,
    base64Data,
    mimeType,
    sourceLanguage,
    targetLanguage,
    naturalWidth,
    naturalHeight,
  } = params;

  const prompt = buildVisionPrompt(sourceLanguage, targetLanguage);

  const { text } = await callAnthropicWithFallback(apiKey, model, [
    {
      type: 'image',
      source: { type: 'base64', media_type: mimeType, data: base64Data },
    },
    { type: 'text', text: prompt },
  ]);

  const detected = sourceLanguage === 'auto' ? 'auto' : sourceLanguage;
  return parseVisionBubbles(
    extractJsonArray(text, 'Claude'),
    naturalWidth,
    naturalHeight,
    detected,
    'anthropic',
    'Claude'
  );
}

/** Text-only Claude provider, so the same key also serves the classic pipeline. */
export class AnthropicProvider implements TranslationProviderInterface {
  private apiKey: string;
  private model: string;
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, model = DEFAULT_ANTHROPIC_MODEL) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    const startTime = Date.now();
    const sourceHint =
      from === 'auto' ? 'Detect the source language.' : `Source language: ${from}.`;

    const result = await callAnthropicWithFallback(this.apiKey, this.model, [
      {
        type: 'text',
        text: `Translate the following text into language code "${to}". ${sourceHint}\nRespond with ONLY the translated text, no explanations.\n\n${text}`,
      },
    ]);

    // Pin the model that answered so later calls skip unavailable IDs.
    this.model = result.model;

    return {
      id: `anthropic_${Date.now()}`,
      originalText: text,
      translatedText: result.text.trim(),
      confidence: 0.9,
      provider: 'anthropic',
      detectedLanguage: from,
      processingTime: Date.now() - startTime,
    };
  }

  async detectLanguage(): Promise<Language> {
    return 'auto';
  }

  getSupportedLanguages(): Language[] {
    // Not list-constrained; expose the common set the UI offers.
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

    const check = await checkAnthropicKey(this.apiKey, this.model);
    this.cachedAvailability = check.ok;
    // Only a yes is kept: after a network failure the next try must ask again.
    this.availabilityChecked = check.ok;
    return this.cachedAvailability;
  }

  getRateLimit() {
    return {
      requestsPerMinute: 50,
      charactersPerDay: 1_000_000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
  }
}
