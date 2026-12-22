import { Language, Translation } from '../types';

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1000;

/**
 * Translations of recent texts, so that a repeated text is not sent to the provider again.
 * They are kept in memory only, and only while Cache Translations is on in the settings.
 */
export class TranslationCache {
  private enabled = true;
  private entries = new Map<string, { translation: Translation; savedAt: number }>();

  get(text: string, from: Language, to: Language): Translation | null {
    const entry = this.entries.get(this.key(text, from, to));
    return entry && Date.now() - entry.savedAt <= MAX_AGE_MS ? entry.translation : null;
  }

  set(text: string, from: Language, to: Language, translation: Translation): void {
    if (!this.enabled) return;

    this.entries.set(this.key(text, from, to), { translation, savedAt: Date.now() });
    if (this.entries.size > MAX_ENTRIES) {
      const [oldest] = this.entries.keys();
      this.entries.delete(oldest);
    }
  }

  /** Follow the Cache Translations setting. Turning it off forgets what is held. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  clear(): void {
    this.entries.clear();
  }

  /**
   * The language pair is part of the key: without it, translating a line to English and then to
   * Spanish returned the English text. The text is in the key whole: when it was cut short, two
   * lines with the same opening were given each other's translation.
   */
  private key(text: string, from: Language, to: Language): string {
    return `${from}->${to}|${text.toLowerCase().trim().replace(/\s+/g, ' ')}`;
  }
}
