import { useCallback, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '~/assets/tailwind.css';
import { useStatus } from '~/components/api';
import { Button, ErrorBadge, Problems } from '~/components/ui';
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
    <div className="flex h-screen flex-col bg-white text-sm text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
      {(!status.connected || !status.userScriptsAvailable) && (
        <div className="space-y-2 p-3">
          <Problems status={status} />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Scripts" className="flex w-72 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-700">
          <div className="p-3">
            <Button primary className="w-full" disabled={!status.connected} onClick={() => go(NEW)}>
              New script
            </Button>
          </div>
          <ul className="flex-1 overflow-y-auto">
            {status.scripts.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s.id === sel}
                  onClick={() => go(s.id)}
                  className={`block w-full space-y-1 px-3 py-2 text-left hover:bg-zinc-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-600 dark:hover:bg-zinc-800 ${s.id === sel ? 'bg-zinc-100 dark:bg-zinc-800' : ''}`}
                >
                  <span className="flex items-center gap-2">
                    <span aria-hidden className={`size-2 shrink-0 rounded-full ${s.enabled ? 'bg-teal-500' : 'bg-zinc-400'}`} />
                    <span className="truncate font-medium">{s.name}</span>
                    <span className="sr-only">{s.enabled ? '(enabled)' : '(disabled)'}</span>
                  </span>
                  <span className="block truncate pl-4 font-mono text-xs text-zinc-500 dark:text-zinc-400">{s.id}</span>
                  {s.error && <span className="block pl-4"><ErrorBadge error={s.error} /></span>}
                </button>
              </li>
            ))}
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
          <p className="p-6 text-zinc-500 dark:text-zinc-400">Select a script, or create a new one. Agents can also write files straight into the scripts folder.</p>
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
