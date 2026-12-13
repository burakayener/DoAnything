import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '~/assets/tailwind.css';
import { send, useStatus } from '~/components/api';
import { Brand, Button, Connection, ErrorBadge, Problems, Toggle } from '~/components/ui';
import { matchesAny } from '../../../shared/matchPattern.ts';

function App() {
  const status = useStatus();
  const [tab, setTab] = useState<{ url: string | null; icon: string | null }>({ url: null, icon: null });
  const [actionError, setActionError] = useState<string | null>(null);
  useEffect(() => {
    chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTab({ url: t?.url ?? null, icon: t?.favIconUrl ?? null }));
  }, []);
  if (!status) return null;

  const url = tab.url;
  const here = url ? status.scripts.filter((s) => matchesAny(s.matches, url) && !matchesAny(s.excludeMatches, url)) : [];
  const toggle = async (id: string, enabled: boolean) => setActionError(await send({ op: 'setEnabled', scriptId: id, enabled }));

  let host: string | null = null;
  try {
    const u = url ? new URL(url) : null;
    host = u && /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '') : null;
  } catch {}
  const on = here.filter((s) => s.enabled).length;

  return (
    <main className="w-[360px] space-y-4 p-5 text-md text-ink">
      <header className="flex items-center gap-3">
        <Brand />
        <span className="ml-auto">
          <Connection connected={status.connected} />
        </span>
      </header>
      <Problems status={status} />
      <section aria-label="Scripts on this page" className="paper rounded-card">
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          {tab.icon && host ? (
            <img src={tab.icon} alt="" width={20} height={20} className="size-5 shrink-0 rounded-[5px]" />
          ) : null}
          <h1 className="min-w-0 flex-1 truncate text-lg">{host ?? 'This page'}</h1>
          {here.length > 0 && (
            <span className="shrink-0 text-xs text-muted">
              {on} of {here.length} on
            </span>
          )}
        </div>
        {here.length === 0 ? (
          <div className="space-y-2 border-t border-rule px-5 pt-3 pb-5 text-ink-2">
            <p>Nothing runs here yet.</p>
            <p>Ask your agent:</p>
            <p className="text-lg text-ink">
              <mark>&quot;on this site, I want …&quot;</mark>
            </p>
          </div>
        ) : (
          <ul className="border-t border-rule px-2 py-1.5">
            {here.map((s) => (
              <li key={s.id} className="flex items-center gap-3 rounded-stock px-3 py-2.5">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className={`truncate ${s.enabled ? 'text-ink' : 'text-muted'}`}>{s.name}</p>
                  {s.error && <ErrorBadge error={s.error} />}
                </div>
                <Toggle checked={s.enabled} label={`Enable ${s.name}`} disabled={!status.connected} onChange={(v) => toggle(s.id, v)} />
              </li>
            ))}
          </ul>
        )}
      </section>
      {actionError && <p role="alert" className="text-xs text-coral">{actionError}</p>}
      <Button primary className="w-full" onClick={() => chrome.tabs.create({ url: chrome.runtime.getURL('/manager.html') })}>
        Manage scripts
      </Button>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
