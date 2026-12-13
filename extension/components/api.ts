import { useEffect, useState } from 'react';
import type { Status } from '../../shared/sync.ts';

export type Action =
  | { op: 'write'; scriptId: string; code: string; startOff?: boolean }
  | { op: 'setEnabled'; scriptId: string; enabled: boolean }
  | { op: 'remove'; scriptId: string }
  | { op: 'reconnect' };

// Resolves with the error text (or null on success); never throws.
export async function send(action: Action): Promise<string | null> {
  try {
    const r = await chrome.runtime.sendMessage(action);
    return r?.ok ? null : (r?.error ?? 'no response from background');
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// Newer versions the background found (never applied without review): script id -> version and source.
export function useUpdates(): Record<string, { version: string; url: string }> {
  const [u, setU] = useState({});
  useEffect(() => {
    const read = () => chrome.storage.local.get('updates').then((v) => setU(v.updates ?? {}));
    void read();
    const on = (c: Record<string, unknown>, area: string) => area === 'local' && 'updates' in c && void read();
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, []);
  return u;
}

const EMPTY: Status = { connected: false, lastError: null, userScriptsAvailable: true, scripts: [] };

// Live view of the status the background keeps in chrome.storage.session.
export function useStatus(): Status | null {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    let alive = true;
    chrome.storage.session.get('status').then((v) => alive && setStatus((v.status as Status) ?? EMPTY));
    const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && c.status) setStatus((c.status.newValue as Status) ?? EMPTY);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return status;
}
