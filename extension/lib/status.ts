import type { Status } from '../../shared/registry.ts';

// The status the background keeps in chrome.storage.session for the UI.
export const STATUS_KEY = 'status';
export const readStatus = async () => (await chrome.storage.session.get(STATUS_KEY))[STATUS_KEY] as Status | undefined;

// Newer versions the background found (never applied without review), by script id: the version and where its code is.
export const UPDATES_KEY = 'updates';
export type Updates = Record<string, { version: string; url: string }>;
export const readUpdates = async () => ((await chrome.storage.local.get(UPDATES_KEY))[UPDATES_KEY] ?? {}) as Updates;
export const writeUpdates = (updates: Updates) => chrome.storage.local.set({ [UPDATES_KEY]: updates });
