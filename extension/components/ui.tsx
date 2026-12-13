import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { send } from './api.ts';
import type { Status } from '../../shared/sync.ts';

// The mark: the `*` wildcard of a match pattern on a pear sticker. Same drawing as assets/logo.svg and public/icon-*.png.
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" aria-hidden className="shrink-0">
      <g transform="rotate(-8 64 64)">
        <rect x="10" y="16" width="108" height="104" rx="34" className="fill-logo-edge" />
        <rect x="10" y="8" width="108" height="104" rx="34" className="fill-logo" />
        <path d="M64 30V90M38 45 90 75M38 75 90 45" className="stroke-logo-ink" strokeWidth="15" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function Brand({ size }: { size?: number }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Logo size={size} />
      <span className="font-display text-xl font-semibold tracking-[var(--tracking-display)]">DoAnything</span>
    </span>
  );
}

function Icon({ d, className = '' }: { d: string; className?: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`}>
      <path d={d} />
    </svg>
  );
}
const PLUG = 'M6 1.5v3M10 1.5v3M4 4.5h8v3a4 4 0 0 1-8 0zM8 11.5v3';
const ALERT = 'M8 2.2c.5 0 .9.3 1.2.8l5 9c.5.9-.1 2-1.2 2H3c-1 0-1.7-1.1-1.2-2l5-9c.3-.5.7-.8 1.2-.8zM8 6.5v3M8 11.6v.1';

// Host connection as text with one icon.
export function Connection({ connected }: { connected: boolean }) {
  return (
    <span className={`flex shrink-0 items-center gap-1.5 text-xs ${connected ? 'text-muted' : 'text-coral'}`}>
      <Icon d={connected ? PLUG : ALERT} />
      {connected ? 'Host connected' : 'Host not connected'}
    </span>
  );
}

export function Toggle({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 cursor-pointer rounded-pill transition-colors duration-[var(--dur-short)] ease-snap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-45 ${checked ? 'bg-mint-deep' : 'bg-paper-3 shadow-[inset_0_0_0_1px_var(--color-rule)]'}`}
    >
      <span className={`absolute top-1 left-1 size-5 rounded-pill bg-knob shadow-knob transition-transform duration-[var(--dur-short)] ease-snap ${checked ? 'translate-x-5' : ''}`} />
    </button>
  );
}

// On/off as a small pill, readable on paper and on the pear selection alike.
export function StatePill({ on }: { on: boolean }) {
  return <span className={`shrink-0 rounded-pill px-2 py-0.5 text-xs leading-4 ${on ? 'bg-mint text-accent-ink' : 'bg-paper-3 text-muted'}`}>{on ? 'on' : 'off'}</span>;
}

export function ErrorBadge({ error, className = 'text-coral' }: { error: string; className?: string }) {
  return (
    <span title={error} className={`flex max-w-full items-start gap-1.5 text-xs ${className}`}>
      <Icon d={ALERT} className="mt-px" />
      <span className="line-clamp-2 min-w-0 break-words">error: {error}</span>
    </span>
  );
}

export function Button({ primary, danger, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean; danger?: boolean }) {
  return <button type="button" {...p} className={`btn ${primary ? 'btn--primary' : danger ? 'btn--danger' : ''} ${className}`} />;
}

const code = 'rounded-[6px] bg-paper-3 px-1.5 py-0.5 font-mono text-[0.85em] text-ink';

function Alert({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-stock border border-coral-edge bg-coral-wash p-4 text-sm text-ink-2 md:flex-row md:items-center md:gap-5 md:py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex items-center gap-2 font-display text-md font-semibold text-coral">
          <Icon d={ALERT} />
          {title}
        </p>
        {children}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>
    </div>
  );
}

// Connection + "Allow User Scripts" problems with the exact fix. Renders nothing when healthy.
export function Problems({ status }: { status: Status }) {
  return (
    <>
      {!status.connected && (
        <Alert title="Host not connected" actions={<Button onClick={() => send({ op: 'reconnect' })}>Retry</Button>}>
          {status.lastError && <p className="break-words font-mono text-xs text-muted">{status.lastError}</p>}
          <p>
            Run <code className={code}>pnpm run install-host</code> in the DoAnything repo, then retry.
          </p>
        </Alert>
      )}
      {!status.userScriptsAvailable && (
        <Alert
          title="User scripts are turned off"
          actions={
            <>
              <Button onClick={() => chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id })}>Open extension settings</Button>
              <Button onClick={() => send({ op: 'reconnect' })}>Re-check</Button>
            </>
          }
        >
          <p>
            Open chrome://extensions, then DoAnything, then Details, and turn on <b className="font-semibold text-ink">Allow User Scripts</b>.
          </p>
        </Alert>
      )}
    </>
  );
}
