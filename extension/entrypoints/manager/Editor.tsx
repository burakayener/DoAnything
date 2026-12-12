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
    <section className="flex min-h-0 flex-1 flex-col gap-3 p-4" aria-label="Script editor">
      <div className="flex flex-wrap items-center gap-3">
        {isNew ? (
          <label className="flex items-center gap-2 text-sm">
            Script id
            <input
              value={id}
              onChange={(e) => setId(e.target.value)}
              aria-invalid={!!idError}
              placeholder="my-script"
              className="rounded-md border border-zinc-300 bg-transparent px-2 py-1 font-mono dark:border-zinc-600"
            />
          </label>
        ) : (
          <>
            <h2 className="font-semibold">{script.name}</h2>
            <code className="text-xs text-zinc-500 dark:text-zinc-400">{script.id}.user.js</code>
            <Toggle checked={script.enabled} label={`Enable ${script.name}`} disabled={!connected} onChange={toggle} />
          </>
        )}
        <div className="ml-auto flex gap-2">
          {!isNew && (
            <Button danger disabled={!connected} onClick={remove}>
              Delete
            </Button>
          )}
          <Button primary disabled={!canSave} onClick={save}>
            Save
          </Button>
        </div>
      </div>
      {idError && <p className="text-xs text-red-700 dark:text-red-300">{idError}</p>}
      <textarea
        aria-label="Script code"
        spellCheck={false}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="min-h-0 flex-1 resize-none rounded-md border border-zinc-300 bg-white p-3 font-mono text-[13px] leading-5 dark:border-zinc-600 dark:bg-zinc-950"
      />
      <div aria-live="polite" className="space-y-1 text-sm">
        {!header.ok && <p className="text-red-700 dark:text-red-300">Header: {header.error}</p>}
        {script?.error && <ErrorBadge error={script.error} />}
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        {stale && (
          <p className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
            Changed on disk.
            <Button onClick={() => { setCode(disk!); setBase(disk!); }}>Load latest</Button>
          </p>
        )}
        {dirty && !isNew && <p className="text-zinc-500 dark:text-zinc-400">Unsaved changes (Ctrl/Cmd+S to save)</p>}
      </div>
    </section>
  );
}
