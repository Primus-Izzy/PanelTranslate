export type ProviderKey = 'google' | 'deepl' | 'gemini' | 'openai' | 'anthropic';

export function sanitizeApiKey(provider: ProviderKey, value: string | null | undefined): string {
  if (typeof value !== 'string') {
    return '';
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return '';
  }

  const normalized = trimmed.replace(/\s+/g, '');
  return normalized.trim();
}

export function isLikelyValidApiKey(provider: ProviderKey, value: string): boolean {
  if (!value || value.length < 10) {
    return false;
  }

  if (/\s/.test(value)) {
    return false;
  }

  if (provider === 'google') {
    // Cloud Translation keys have kept the AIza prefix for years.
    return /^AIza[0-9A-Za-z_-]{20,}$/.test(value);
  }

  if (provider === 'gemini') {
    // AI Studio has shipped more than one key format over time, so a strict
    // AIza check flags perfectly valid keys as unusual. Only reject values
    // that cannot plausibly be a key at all.
    return /^[A-Za-z0-9_.-]{20,}$/.test(value);
  }

  if (provider === 'deepl') {
    return /^[A-Za-z0-9-]{20,}(?::fx)?$/.test(value);
  }

  if (provider === 'openai') {
    // Covers sk-..., sk-proj-... and the other sk- prefixes OpenAI has shipped.
    // Deliberately loose past the prefix: project and service-account keys
    // vary in length and alphabet, and rejecting a working key is worse than
    // letting Test catch a bad one.
    return /^sk-[A-Za-z0-9_-]{20,}$/.test(value);
  }

  if (provider === 'anthropic') {
    return /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(value);
  }

  return true;
}

export function maskApiKey(value: string, visibleCharacters = 4): string {
  if (!value) {
    return '';
  }

  const tail = value.slice(-visibleCharacters);
  return `****${tail}`;
}

// Records keyed by ProviderKey make TypeScript demand an entry for every
// provider. The options page used to fall through to "DeepL" for anything it
// did not list, so testing an OpenAI key reported "DeepL key verified".
const PROVIDER_LABELS: Record<ProviderKey, string> = {
  google: 'Google Translate',
  deepl: 'DeepL',
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Claude',
};

const API_KEY_FORMAT_HINTS: Record<ProviderKey, string> = {
  google: 'Google Translate API keys should start with "AIza" and contain at least 24 characters.',
  deepl:
    'DeepL API keys use letters, numbers, and dashes and may end with ":fx" for free accounts.',
  gemini:
    'Gemini API keys are long tokens without spaces. Get one at aistudio.google.com under "Get API key", then use Test to verify it.',
  openai:
    'OpenAI API keys start with "sk-" (project keys with "sk-proj-"). Create one at platform.openai.com under API keys, then use Test to verify it.',
  anthropic:
    'Claude API keys start with "sk-ant-". Create one in the Claude Console under API keys, then use Test to verify it.',
};

/** The name to show for a provider in key statuses and messages. */
export function providerLabel(provider: ProviderKey): string {
  return PROVIDER_LABELS[provider];
}

/** What a key for this provider should look like, for the validation hint. */
export function apiKeyFormatHint(provider: ProviderKey): string {
  return API_KEY_FORMAT_HINTS[provider];
}
