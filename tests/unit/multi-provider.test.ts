import { isLikelyValidApiKey, sanitizeApiKey } from '@extension/shared/api-keys';
import {
  openAIModelCandidates,
  isOpenAIModelMissing,
  OpenAIApiError,
  DEFAULT_OPENAI_MODEL,
} from '@core/translation/openai';
import {
  anthropicModelCandidates,
  isAnthropicModelMissing,
  AnthropicApiError,
  DEFAULT_ANTHROPIC_MODEL,
} from '@core/translation/anthropic';
import { parseVisionBubbles, extractJsonArray, buildVisionPrompt } from '@core/translation/vision';

describe('OpenAI and Claude key validation', () => {
  it('accepts the key formats each vendor issues', () => {
    expect(isLikelyValidApiKey('openai', 'sk-' + 'a'.repeat(40))).toBe(true);
    expect(isLikelyValidApiKey('openai', 'sk-proj-' + 'B3-_x'.repeat(8))).toBe(true);
    expect(isLikelyValidApiKey('anthropic', 'sk-ant-' + 'a'.repeat(40))).toBe(true);
  });

  it('rejects values that cannot be a key for that vendor', () => {
    expect(isLikelyValidApiKey('openai', 'not-a-key')).toBe(false);
    expect(isLikelyValidApiKey('openai', 'sk-short')).toBe(false);
    // A bare sk- key is an OpenAI key, not a Claude one; flagging it early
    // beats a confusing 401 from the wrong endpoint.
    expect(isLikelyValidApiKey('anthropic', 'sk-' + 'a'.repeat(40))).toBe(false);
  });

  it('strips whitespace from pasted keys', () => {
    expect(sanitizeApiKey('openai', '  sk-abc def\n')).toBe('sk-abcdef');
    expect(sanitizeApiKey('anthropic', ' sk-ant-xyz ')).toBe('sk-ant-xyz');
  });
});

describe('model fallback chains', () => {
  it('puts the preferred model first and never repeats one', () => {
    const openai = openAIModelCandidates('gpt-4o');
    expect(openai[0]).toBe('gpt-4o');
    expect(new Set(openai).size).toBe(openai.length);

    const anthropic = anthropicModelCandidates('claude-haiku-4-5');
    expect(anthropic[0]).toBe('claude-haiku-4-5');
    expect(new Set(anthropic).size).toBe(anthropic.length);
  });

  it('falls back to the default chain when nothing is configured', () => {
    expect(openAIModelCandidates()[0]).toBe(DEFAULT_OPENAI_MODEL);
    expect(openAIModelCandidates('  ')[0]).toBe(DEFAULT_OPENAI_MODEL);
    expect(anthropicModelCandidates()[0]).toBe(DEFAULT_ANTHROPIC_MODEL);
  });

  it('treats a missing model as retryable and everything else as fatal', () => {
    expect(isOpenAIModelMissing(new OpenAIApiError('gone', 404))).toBe(true);
    expect(isOpenAIModelMissing(new OpenAIApiError('The model_not_found error', 400))).toBe(true);
    // A quota failure must not silently walk the chain burning calls.
    expect(isOpenAIModelMissing(new OpenAIApiError('You exceeded your quota', 429))).toBe(false);
    expect(isOpenAIModelMissing(new Error('network'))).toBe(false);

    expect(isAnthropicModelMissing(new AnthropicApiError('gone', 404))).toBe(true);
    expect(isAnthropicModelMissing(new AnthropicApiError('not_found_error', 400))).toBe(true);
    expect(isAnthropicModelMissing(new AnthropicApiError('credit balance too low', 400))).toBe(
      false
    );
  });
});

describe('shared vision parsing', () => {
  const W = 800;
  const H = 1000;

  it('stamps each provider onto its own regions and translations', () => {
    const raw = [{ original: 'こんにちは', translation: 'Hello', box: [0, 0, 500, 250] }];

    const openai = parseVisionBubbles(raw, W, H, 'ja', 'openai', 'OpenAI');
    expect(openai.translations[0].provider).toBe('openai');
    expect(openai.regions[0].id).toMatch(/^openai_/);

    const claude = parseVisionBubbles(raw, W, H, 'ja', 'anthropic', 'Claude');
    expect(claude.translations[0].provider).toBe('anthropic');
    expect(claude.regions[0].id).toMatch(/^anthropic_/);
  });

  it('maps 0-1000 boxes onto pixel space', () => {
    const raw = [{ original: 'a', translation: 'b', box: [0, 0, 500, 250] }];
    const { regions } = parseVisionBubbles(raw, W, H, 'ja', 'openai', 'OpenAI');

    expect(regions[0].boundingBox).toEqual({ x: 0, y: 0, width: 200, height: 500 });
  });

  it('salvages JSON the model wrapped in a code fence', () => {
    const fenced = '```json\n[{"original":"a","translation":"b"}]\n```';
    expect(extractJsonArray(fenced, 'OpenAI')).toEqual([{ original: 'a', translation: 'b' }]);
  });

  it('names the provider when there is no array to find', () => {
    expect(() => extractJsonArray('I cannot help with that.', 'Claude')).toThrow(/Claude/);
    expect(() => parseVisionBubbles({ nope: true }, W, H, 'ja', 'openai', 'OpenAI')).toThrow(
      /OpenAI/
    );
  });

  it('gives every provider the same instructions', () => {
    const prompt = buildVisionPrompt('ja', 'en');
    expect(prompt).toContain('"en"');
    expect(prompt).toContain('language code "ja"');
    expect(buildVisionPrompt('auto', 'en')).toContain('Detect the language');
  });
});
