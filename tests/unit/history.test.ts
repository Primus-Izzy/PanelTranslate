import { pushCapped, HISTORY_LIMIT, addHistoryEntry, getHistory } from '@core/history';
import { HistoryEntry } from '@core/types';

function entry(id: string): HistoryEntry {
  return {
    id,
    time: Date.now(),
    pageUrl: 'https://example.com',
    imageUrl: 'https://example.com/panel.jpg',
    sourceLanguage: 'ja',
    targetLanguage: 'en',
    provider: 'google',
    engineMode: 'classic',
    pairs: [{ original: 'こんにちは', translated: 'Hello' }],
  };
}

describe('history', () => {
  it('prepends new entries', () => {
    const result = pushCapped([entry('old')], entry('new'));
    expect(result[0].id).toBe('new');
    expect(result[1].id).toBe('old');
  });

  it('caps the buffer at the limit', () => {
    const many = Array.from({ length: HISTORY_LIMIT }, (_, i) => entry(`e${i}`));
    const result = pushCapped(many, entry('newest'));
    expect(result).toHaveLength(HISTORY_LIMIT);
    expect(result[0].id).toBe('newest');
    expect(result.find((e) => e.id === `e${HISTORY_LIMIT - 1}`)).toBeUndefined();
  });

  it('persists through chrome.storage.local', async () => {
    const stored: Record<string, unknown> = {};
    (chrome.storage.local.get as jest.Mock).mockImplementation((key: string) =>
      Promise.resolve({ [key]: stored[key] })
    );
    (chrome.storage.local.set as jest.Mock).mockImplementation((obj: Record<string, unknown>) => {
      Object.assign(stored, obj);
      return Promise.resolve();
    });

    await addHistoryEntry(entry('first'));
    await addHistoryEntry(entry('second'));

    const history = await getHistory();
    expect(history.map((e) => e.id)).toEqual(['second', 'first']);
  });
});
