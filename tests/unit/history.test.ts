import { HISTORY_LIMIT, addHistoryEntry, getHistory } from '@core/history';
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
  beforeEach(() => {
    const stored: Record<string, unknown> = {};
    (chrome.storage.local.get as jest.Mock).mockImplementation((key: string) =>
      Promise.resolve({ [key]: stored[key] })
    );
    (chrome.storage.local.set as jest.Mock).mockImplementation((obj: Record<string, unknown>) => {
      Object.assign(stored, obj);
      return Promise.resolve();
    });
  });

  it('keeps the newest entry first', async () => {
    await addHistoryEntry(entry('first'));
    await addHistoryEntry(entry('second'));

    const history = await getHistory();
    expect(history.map((e) => e.id)).toEqual(['second', 'first']);
  });

  it('drops the oldest entry once the limit is reached', async () => {
    for (let i = 0; i <= HISTORY_LIMIT; i++) {
      await addHistoryEntry(entry(`e${i}`));
    }

    const history = await getHistory();
    expect(history).toHaveLength(HISTORY_LIMIT);
    expect(history[0].id).toBe(`e${HISTORY_LIMIT}`);
    expect(history.at(-1)!.id).toBe('e1');
  });
});
