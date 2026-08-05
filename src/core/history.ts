import { HistoryEntry } from './types';

const STORAGE_KEY = 'pt_history';
export const HISTORY_LIMIT = 100;

/** Newest-first ring buffer persisted in chrome.storage.local. */
export async function addHistoryEntry(entry: HistoryEntry): Promise<void> {
  const existing = await getHistory();
  const next = [entry, ...existing].slice(0, HISTORY_LIMIT);
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
}

export async function getHistory(): Promise<HistoryEntry[]> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const value = result[STORAGE_KEY];
  return Array.isArray(value) ? (value as HistoryEntry[]) : [];
}

export async function clearHistory(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEY);
}

/** Pure helper for tests and callers: prepend + cap without touching storage. */
export function pushCapped(
  entries: HistoryEntry[],
  entry: HistoryEntry,
  limit = HISTORY_LIMIT
): HistoryEntry[] {
  return [entry, ...entries].slice(0, limit);
}
