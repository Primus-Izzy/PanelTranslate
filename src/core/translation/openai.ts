import { Language, Translation } from '../types';
import { fetchWithRetry } from './index';
import type { TranslationProviderInterface } from './index';
import {
  buildVisionPrompt,
  extractJsonArray,
  parseVisionBubbles,
  type VisionResult,
} from './vision';

export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const OPENAI_BASE = 'https://api.openai.com/v1';

/**
 * Tried in order when the configured model is not available to a key. Not
 * every account has every model, and OpenAI retires IDs on its own schedule,
 * so a hard-pinned model strands a perfectly good key.
 */
export const OPENAI_MODEL_FALLBACKS = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4-turbo'];

/** Preferred model first, then the fallback chain, deduplicated. */
export function openAIModelCandidates(preferred?: string): string[] {
  const head = preferred && preferred.trim() ? [preferred.trim()] : [];
  return [...new Set([...head, ...OPENAI_MODEL_FALLBACKS])];
}

export class OpenAIApiError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'OpenAIApiError';
    this.status = status;
  }
}

/** 404 or a model_not_found code means "try the next model", anything else is fatal. */
export function isOpenAIModelMissing(error: unknown): boolean {
  if (!(error instanceof OpenAIApiError)) return false;
  if (error.status === 404) return true;
  return /model_not_found|does not exist|do not have access/i.test(error.message);
}

async function callOpenAI(apiKey: string, model: string, messages: unknown[]): Promise<string> {
  const response = await fetchWithRetry(`${OPENAI_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.1,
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
    throw new OpenAIApiError(`OpenAI API error: ${detail}`, response.status);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('OpenAI returned an empty response');
  }
  return text;
}

/**
 * Call OpenAI, walking the model fallback chain when the preferred model is
 * unavailable to this key. Returns the model that answered so callers can pin
 * it and stop paying the retry cost on later calls.
 */
export async function callOpenAIWithFallback(
  apiKey: string,
  preferredModel: string | undefined,
  messages: unknown[]
): Promise<{ text: string; model: string }> {
  const candidates = openAIModelCandidates(preferredModel);
  let lastError: unknown = null;

  for (const model of candidates) {
    try {
      const text = await callOpenAI(apiKey, model, messages);
      return { text, model };
    } catch (error) {
      if (isOpenAIModelMissing(error)) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }

  const lastDetail = lastError instanceof Error ? ` Last error: ${lastError.message}` : '';
  throw new Error(
    `No OpenAI model in [${candidates.join(', ')}] is available for this key.${lastDetail}`
  );
}

export interface OpenAIKeyCheck {
  ok: boolean;
  /** OpenAI's actual error text (invalid key, no quota, wrong org), not a guess. */
  error?: string;
  modelCount?: number;
  /** First model from the candidate chain this key can actually use. */
  resolvedModel?: string;
}

/**
 * Validate a key against the models list endpoint: the cheapest call that
 * authenticates, and it surfaces OpenAI's real error text so the settings page
 * can say why a key failed rather than guessing.
 */
export async function checkOpenAIKey(
  apiKey: string,
  preferredModel?: string
): Promise<OpenAIKeyCheck> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, error: 'No key provided' };
  }

  let response: Response;
  try {
    response = await fetchWithRetry(`${OPENAI_BASE}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'network error';
    return { ok: false, error: `Could not reach the OpenAI API (${detail})` };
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
    const resolvedModel = openAIModelCandidates(preferredModel).find((c) => names.includes(c));
    return { ok: true, modelCount: names.length, resolvedModel };
  } catch {
    return { ok: true };
  }
}

/** One call does OCR + translation: image in, positioned translations out. */
export async function translateImageWithOpenAI(params: {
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
    model = DEFAULT_OPENAI_MODEL,
    base64Data,
    mimeType,
    sourceLanguage,
    targetLanguage,
    naturalWidth,
    naturalHeight,
  } = params;

  const prompt = buildVisionPrompt(sourceLanguage, targetLanguage);

  const { text } = await callOpenAIWithFallback(apiKey, model, [
    {
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        {
          type: 'image_url',
          image_url: { url: `data:${mimeType};base64,${base64Data}` },
        },
      ],
    },
  ]);

  const detected = sourceLanguage === 'auto' ? 'auto' : sourceLanguage;
  return parseVisionBubbles(
    extractJsonArray(text, 'OpenAI'),
    naturalWidth,
    naturalHeight,
    detected,
    'openai',
    'OpenAI'
  );
}

/** Text-only OpenAI provider, so the same key also serves the classic pipeline. */
export class OpenAIProvider implements TranslationProviderInterface {
  private apiKey: string;
  private model: string;
  private availabilityChecked = false;
  private cachedAvailability = true;

  constructor(apiKey: string, model = DEFAULT_OPENAI_MODEL) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async translate(text: string, from: Language, to: Language): Promise<Translation> {
    const startTime = Date.now();
    const sourceHint =
      from === 'auto' ? 'Detect the source language.' : `Source language: ${from}.`;

    const result = await callOpenAIWithFallback(this.apiKey, this.model, [
      {
        role: 'user',
        content: `Translate the following text into language code "${to}". ${sourceHint}\nRespond with ONLY the translated text, no explanations.\n\n${text}`,
      },
    ]);

    // Pin the model that answered so later calls skip unavailable IDs.
    this.model = result.model;

    return {
      id: `openai_${Date.now()}`,
      originalText: text,
      translatedText: result.text.trim(),
      confidence: 0.9,
      provider: 'openai',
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

    const check = await checkOpenAIKey(this.apiKey, this.model);
    this.cachedAvailability = check.ok;
    // Only a yes is kept: after a network failure the next try must ask again.
    this.availabilityChecked = check.ok;
    return this.cachedAvailability;
  }

  getRateLimit() {
    return {
      requestsPerMinute: 60,
      charactersPerDay: 1_000_000,
      currentUsage: { requests: 0, characters: 0 },
      resetTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
    };
  }
}
