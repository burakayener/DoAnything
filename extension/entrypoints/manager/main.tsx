import { useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '~/assets/tailwind.css';
import { useStatus } from '~/components/api';
import { Brand, Button, Connection, ErrorBadge, Logo, Problems, StatePill } from '~/components/ui';
import { Editor } from './Editor';

const NEW = '\0new';

function App() {
  const status = useStatus();
  const [sel, setSel] = useState<string | null>(null);
  const dirty = useRef(false);
  const onDirty = useCallback((d: boolean) => void (dirty.current = d), []);
  if (!status) return null;

  const go = (next: string | null) => {
    if (next === sel) return;
    if (dirty.current && !confirm('Discard unsaved changes?')) return;
    dirty.current = false;
    setSel(next);
  };
  const script = status.scripts.find((s) => s.id === sel) ?? null;
  // Selected script vanished (deleted elsewhere): fall back to the empty state.
  const editing = sel === NEW || script;

  return (
    <div className="flex min-h-screen flex-col text-md text-ink md:h-screen">
      <header className="flex shrink-0 items-center gap-3 px-6 pt-5 pb-4">
        <Brand />
        <span className="ml-auto">
          <Connection connected={status.connected} />
        </span>
      </header>
      {(!status.connected || !status.userScriptsAvailable) && (
        <div className="flex shrink-0 flex-col gap-3 px-6 pb-5">
          <Problems status={status} />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-6 px-6 pb-6 md:flex-row">
        <nav aria-label="Scripts" className="flex shrink-0 flex-col gap-4 md:w-72">
          <Button primary className="w-full" disabled={!status.connected} onClick={() => go(NEW)}>
            New script
          </Button>
          <p className="flex items-baseline justify-between px-1 text-sm text-muted">
            <span>Your scripts</span>
            <span>{status.scripts.length}</span>
          </p>
          <ul className="-mx-1.5 flex-1 space-y-2 overflow-y-auto px-1.5 pt-0.5 pb-2">
            {status.scripts.map((s) => {
              const cur = s.id === sel;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={cur}
                    onClick={() => go(s.id)}
                    className={`block w-full cursor-pointer space-y-1 rounded-stock px-3.5 py-3 text-left transition-[translate,box-shadow,background-color] duration-[var(--dur-micro)] ease-snap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${cur ? 'bg-accent text-accent-ink shadow-[0_3px_0_0_var(--color-accent-deep)]' : 'paper hover:-translate-y-px'}`}
                  >
                    <span className="flex items-center gap-2">
                      <span className={`min-w-0 flex-1 truncate font-semibold ${cur || s.enabled ? '' : 'text-muted'}`}>{s.name}</span>
                      <StatePill on={s.enabled} />
                    </span>
                    <span className={`block truncate font-mono text-xs ${cur ? 'text-accent-ink/70' : 'text-muted'}`}>{s.id}</span>
                    {s.error && <ErrorBadge error={s.error} className={cur ? 'text-coral-on-accent' : 'text-coral'} />}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        {editing ? (
          <Editor
            key={sel}
            script={sel === NEW ? null : script}
            existingIds={status.scripts.map((s) => s.id)}
            connected={status.connected}
            onDirty={onDirty}
            onSaved={(id) => {
              dirty.current = false;
              setSel(id);
            }}
            onDeleted={() => {
              dirty.current = false;
              setSel(null);
            }}
          />
        ) : (
          <div className="paper flex flex-1 items-center justify-center rounded-card p-8">
            <div className="max-w-xs space-y-4 text-center">
              <span className="mx-auto block w-fit">
                <Logo size={56} />
              </span>
              <p className="text-ink-2">Select a script, or create a new one. Agents can also write files straight into the scripts folder.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
