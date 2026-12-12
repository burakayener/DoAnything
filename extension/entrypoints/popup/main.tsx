import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '~/assets/tailwind.css';
import { send, useStatus } from '~/components/api';
import { ErrorBadge, Problems, Toggle, Button } from '~/components/ui';
import { matchesAny } from '../../../shared/matchPattern.ts';

function App() {
  const status = useStatus();
  const [url, setUrl] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setUrl(t?.url ?? null));
  }, []);
  if (!status) return null;

  const here = url ? status.scripts.filter((s) => matchesAny(s.matches, url) && !matchesAny(s.excludeMatches, url)) : [];
  const toggle = async (id: string, enabled: boolean) => setActionError(await send({ op: 'setEnabled', scriptId: id, enabled }));

  return (
    <main className="w-[360px] space-y-3 bg-white p-4 text-sm text-zinc-900 dark:bg-zinc-900 dark:text-zinc-100">
      <header className="flex items-center gap-2">
        <span aria-hidden className={`size-2 rounded-full ${status.connected ? 'bg-teal-500' : 'bg-amber-500'}`} />
        <h1 className="font-semibold">DoAnything</h1>
        <span className="ml-auto text-xs text-zinc-500 dark:text-zinc-400">{status.connected ? 'Host connected' : 'Host not connected'}</span>
      </header>
      <Problems status={status} />
      <section aria-label="Scripts on this page">
        {here.length === 0 ? (
          <p className="rounded-md bg-zinc-100 p-3 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
            No scripts on this page. Ask your agent: &quot;on this site, I want …&quot;
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-700">
            {here.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate font-medium">{s.name}</p>
                  {s.error && <ErrorBadge error={s.error} />}
                </div>
                <Toggle checked={s.enabled} label={`Enable ${s.name}`} disabled={!status.connected} onChange={(v) => toggle(s.id, v)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {actionError && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{actionError}</p>}
      <Button className="w-full" onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/manager.html') })}>
        Manage scripts
      </Button>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
