import { useEffect, useState } from 'react';
import type { Status } from '../../shared/registry.ts';
import { errMsg } from '../../shared/error.ts';
import { readStatus, readUpdates, STATUS_KEY, UPDATES_KEY } from '../lib/status.ts';
import type { Updates } from '../lib/status.ts';

export type Action =
  | { op: 'write'; scriptId: string; code: string; startOff?: boolean }
  | { op: 'setEnabled'; scriptId: string; enabled: boolean }
  | { op: 'remove'; scriptId: string }
  | { op: 'useVersion'; scriptId: string; version: number }
  | { op: 'writeLib'; name: string; code: string }
  | { op: 'reconnect' };

// Resolves with the error text (or null on success); never throws.
export async function send(action: Action): Promise<string | null> {
  try {
    const r = await chrome.runtime.sendMessage(action);
    return r?.ok ? null : (r?.error ?? 'no response from background');
  } catch (e) {
    return errMsg(e);
  }
}

export function useUpdates(): Updates {
  const [u, setU] = useState<Updates>({});
  useEffect(() => {
    const read = () => readUpdates().then(setU);
    void read();
    const on = (c: Record<string, unknown>, area: string) => area === 'local' && UPDATES_KEY in c && void read();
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
    readStatus().then((v) => alive && setStatus(v ?? EMPTY));
    const onChange = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && c[STATUS_KEY]) setStatus((c[STATUS_KEY].newValue as Status) ?? EMPTY);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  return status;
}
