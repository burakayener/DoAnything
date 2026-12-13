// Profiler.takePreciseCoverage result item.
export type ScriptCoverage = {
  scriptId: string;
  url?: string;
  functions: { functionName: string; ranges: { startOffset: number; endOffset: number; count: number }[] }[];
};

export function formatCoverage(
  result: ScriptCoverage[],
  urls: Record<string, string> = {},
  opts: { offsetToLine?: (scriptId: string, offset: number) => number | undefined; maxLines?: number } = {},
): string {
  const max = opts.maxLines ?? 200;
  const lines: string[] = [];
  let more = 0;
  for (const s of result) {
    const url = s.url || urls[s.scriptId] || `(script ${s.scriptId})`;
    for (const f of s.functions) {
      const r = f.ranges[0];
      // shortcut: the unnamed whole-script wrapper is noise, not a function that "ran"
      if (!r || r.count <= 0 || (!f.functionName && r.startOffset === 0)) continue;
      if (lines.length >= max) {
        more++;
        continue;
      }
      const line = opts.offsetToLine?.(s.scriptId, r.startOffset);
      lines.push(`${f.functionName || '(anonymous)'} ${url}${line !== undefined ? `:${line}` : `@${r.startOffset}`} ${r.count}`);
    }
  }
  if (more) lines.push(`… ${more} more`);
  return lines.join('\n');
}
