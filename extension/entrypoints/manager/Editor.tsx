import { useEffect, useRef, useState } from 'react';
import { send } from '~/components/api';
import { Button, ErrorBadge, Toggle } from '~/components/ui';
import type { ScriptInfo } from '../../../shared/sync.ts';
import { isValidId, parseHeader } from '../../../shared/userscript.ts';

export const TEMPLATE = `// ==UserScript==
// @name        My script
// @match       https://example.com/*
// @run-at      document-start
// ==/UserScript==

// \`signal\` aborts when this script is replaced, disabled or removed.
const style = document.createElement('style');
style.textContent = 'body { outline: 2px solid tomato; }';
document.documentElement.append(style);
signal.addEventListener('abort', () => style.remove());
`;

type Props = { script: ScriptInfo | null; existingIds: string[]; connected: boolean; onDirty: (d: boolean) => void; onSaved: (id: string) => void; onDeleted: () => void };

// Remounted (key) per selected script, so draft state never leaks between scripts.
export function Editor({ script, existingIds, connected, onDirty, onSaved, onDeleted }: Props) {
  const isNew = !script;
  const [id, setId] = useState('');
  const [code, setCode] = useState(script?.code ?? TEMPLATE);
  const [base, setBase] = useState(script?.code ?? TEMPLATE); // disk text the draft started from
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = isNew || code !== script.code;
  useEffect(() => onDirty(isNew ? code !== TEMPLATE || id !== '' : dirty), [code, id, dirty, isNew, onDirty]);

  const disk = script?.code;
  // Disk changed (agent edit, or our own save): adopt it unless the draft has other local edits.
  useEffect(() => {
    if (disk === undefined || disk === base) return;
    if (code === base || code === disk) {
      setCode(disk);
      setBase(disk);
    }
  }, [disk, base, code]);
  const stale = disk !== undefined && disk !== base && code !== disk;

  const header = parseHeader(code);
  const taken = isNew && existingIds.includes(id);
  const idError = taken
    ? 'A script with this id exists.'
    : isNew && id !== '' && !isValidId(id)
      ? 'Use a-z, 0-9 and "-"; do not start with "_" or "-".'
      : null;
  const canSave = connected && !busy && header.ok && dirty && (isNew ? isValidId(id) && !taken : true);
  const targetId = script?.id ?? id;

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    const err = await send({ op: 'write', scriptId: targetId, code });
    setBusy(false);
    setError(err);
    if (!err) onSaved(targetId);
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const remove = async () => {
    if (!script || !confirm(`Delete "${script.name}" (${script.id})? This removes the file.`)) return;
    const err = await send({ op: 'remove', scriptId: script.id });
    setError(err);
    if (!err) onDeleted();
  };
  const toggle = async (enabled: boolean) => setError(await send({ op: 'setEnabled', scriptId: script!.id, enabled }));

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 rounded-card p-5 paper" aria-label="Script editor">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {isNew ? (
          <label className="flex min-w-0 items-center gap-3 text-sm text-ink-2">
            Script id
            <input
              value={id}
              onChange={(e) => setId(e.target.value)}
              aria-invalid={!!idError}
              placeholder="my-script"
              className="h-10 w-full max-w-64 min-w-0 rounded-input border border-muted/40 bg-paper px-3 font-mono text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus aria-invalid:border-coral"
            />
          </label>
        ) : (
          <>
            <h2 className="min-w-0 truncate text-2xl">{script.name}</h2>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-2">
              <Toggle checked={script.enabled} label={`Enable ${script.name}`} disabled={!connected} onChange={toggle} />
              <span aria-hidden>{script.enabled ? 'On' : 'Off'}</span>
            </label>
          </>
        )}
        <div className="ml-auto flex gap-2.5">
          {!isNew && (
            <Button danger disabled={!connected} onClick={remove}>
              Delete
            </Button>
          )}
          <Button primary disabled={!canSave} onClick={save} className="min-w-24">
            Save
          </Button>
        </div>
      </div>
      {idError && <p className="-mt-1 text-xs text-coral">{idError}</p>}
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex shrink-0 items-center gap-3 px-1 text-xs text-muted">
          <span className="truncate font-mono">{(script?.id ?? id) || 'untitled'}.user.js</span>
          {dirty && !isNew && <span className="ml-auto shrink-0">unsaved</span>}
        </div>
        <textarea
          aria-label="Script code"
          spellCheck={false}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          className="min-h-[60vh] flex-1 resize-none rounded-stock md:min-h-0 border border-sheet-edge bg-sheet bg-[image:var(--grain)] px-5 py-4 font-mono text-[13px] leading-[1.65] text-sheet-ink caret-accent outline-none selection:bg-sheet-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        />
      </div>
      <div aria-live="polite" className="space-y-1.5 text-sm empty:hidden">
        {!header.ok && <p className="text-coral">Header: {header.error}</p>}
        {script?.error && <ErrorBadge error={script.error} />}
        {error && <p role="alert" className="text-coral">{error}</p>}
        {stale && (
          <p className="flex items-center gap-3 text-ink-2">
            Changed on disk.
            <Button onClick={() => { setCode(disk!); setBase(disk!); }}>Load latest</Button>
          </p>
        )}
        {dirty && !isNew && <p className="text-muted">Unsaved changes (Ctrl/Cmd+S to save)</p>}
      </div>
    </section>
  );
}
