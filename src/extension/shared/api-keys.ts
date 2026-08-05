export type ProviderKey = 'google' | 'deepl' | 'gemini';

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
    return /^AIza[0-9A-Za-z_\-]{20,}$/.test(value);
  }

  if (provider === 'gemini') {
    // AI Studio has shipped more than one key format over time, so a strict
    // AIza check flags perfectly valid keys as unusual. Only reject values
    // that cannot plausibly be a key at all.
    return /^[A-Za-z0-9_.\-]{20,}$/.test(value);
  }

  if (provider === 'deepl') {
    return /^[A-Za-z0-9-]{20,}(?::fx)?$/.test(value);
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
