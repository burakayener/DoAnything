import type { ButtonHTMLAttributes } from 'react';
import { send } from './api.ts';
import type { Status } from '../../shared/sync.ts';

export function Toggle({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:opacity-40 ${checked ? 'bg-teal-600' : 'bg-zinc-300 dark:bg-zinc-600'}`}
    >
      <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
  );
}

export function ErrorBadge({ error }: { error: string }) {
  return (
    <span title={error} className="inline-block max-w-full truncate rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-950 dark:text-red-300">
      error: {error}
    </span>
  );
}

export function Button({ primary, danger, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; danger?: boolean }) {
  const tone = primary
    ? 'bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500'
    : danger
      ? 'border border-red-300 text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950'
      : 'border border-zinc-300 hover:bg-zinc-100 dark:border-zinc-600 dark:hover:bg-zinc-800';
  return (
    <button
      type="button"
      {...p}
      className={`rounded-md px-3 py-1.5 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:opacity-40 ${tone} ${className}`}
    />
  );
}

const code = 'rounded bg-zinc-200 px-1 font-mono text-[0.85em] dark:bg-zinc-800';

// Connection + "Allow User Scripts" problems with the exact fix. Renders nothing when healthy.
export function Problems({ status }: { status: Status }) {
  return (
    <>
      {!status.connected && (
        <div role="alert" className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-medium">Host not connected</p>
          {status.lastError && <p className="break-words font-mono text-xs">{status.lastError}</p>}
          <p>
            Run <code className={code}>pnpm run install-host</code> in the DoAnything repo, then retry.
          </p>
          <Button onClick={() => send({ op: 'reconnect' })}>Retry</Button>
        </div>
      )}
      {!status.userScriptsAvailable && (
        <div role="alert" className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-medium">User scripts are turned off</p>
          <p>
            Open chrome://extensions, then DoAnything, then Details, and turn on <b>Allow User Scripts</b>.
          </p>
          <div className="flex gap-2">
            <Button onClick={() => chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id })}>Open extension settings</Button>
            <Button onClick={() => send({ op: 'reconnect' })}>Re-check</Button>
          </div>
        </div>
      )}
    </>
  );
}
