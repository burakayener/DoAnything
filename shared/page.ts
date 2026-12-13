export const PAGE_INFO = `(async () => {
  const keys = (st) => { try { return Object.keys(st); } catch { return null; } };
  const res = {};
  for (const e of performance.getEntriesByType('resource')) res[e.initiatorType || 'other'] = (res[e.initiatorType || 'other'] || 0) + 1;
  let sw = [];
  try { sw = (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope); } catch {}
  let mcp = null;
  try {
    const mc = navigator.modelContext;
    if (mc) {
      const t = typeof mc.listTools === 'function' ? await mc.listTools() : mc.tools;
      mcp = Array.from(t || []).map((x) => (x && x.name) || String(x));
    }
  } catch {}
  return { url: location.href, title: document.title, local: keys(localStorage), session: keys(sessionStorage), res, sw, mcp };
})()`;

export function frameUrls(t: any): string[] {
  return [t.frame.url, ...(t.childFrames ?? []).flatMap(frameUrls)];
}
export const keyList = (name: string, k: string[] | null) => `${name}: ${k === null ? '(blocked)' : `${k.length}${k.length ? ` ${k.slice(0, 100).join(', ')}${k.length > 100 ? ', …' : ''}` : ''}`}`;

type Script = { id: string; url: string; length?: number; endLine: number; sourceMapURL?: string };
export const sourceLine = (sc: Script) => `${sc.id}  ${sc.url || '(inline)'}  ${sc.length ?? (sc.url ? '?' : `${sc.endLine + 1} lines`)}${sc.sourceMapURL ? `  map ${sc.sourceMapURL}` : ''}`;

export function grepSource(src: string, re: RegExp): string {
  const lines = src.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < 50; i++) {
    const l = lines[i]!;
    if (l.length <= 400) {
      if (re.test(l)) out.push(`${i + 1}: ${l}`);
    } else {
      // minified: a window around each hit, not the whole line
      for (const m of l.matchAll(new RegExp(re.source, re.flags.replace('g', '') + 'g'))) {
        out.push(`${i + 1}:${m.index! + 1}: ${l.slice(Math.max(0, m.index! - 150), m.index! + m[0].length + 150)}`);
        if (out.length >= 50) break;
      }
    }
  }
  return out.join('\n') || '(no matches)';
}

// Returns '' when the point hits the element (or a descendant, through shadow roots too), else a description of what covers it.
export const HIT = `function(x,y){const e=document.elementFromPoint(x,y);if(!e)return 'nothing (point is outside the viewport)';
for(let n=e;n;n=n.parentNode||n.host)if(n===this)return '';
return e.nodeName.toLowerCase()+(e.id?'#'+e.id:'')+(typeof e.className==='string'&&e.className?'.'+e.className.trim().split(/\\s+/).join('.'):'')}`;

export function waitExpression(selector: string, ms: number): string {
  const sel = JSON.stringify(selector);
  return `new Promise((resolve, reject) => {
    const t0 = performance.now();
    let obs, timer;
    const done = (found) => { clearTimeout(timer); obs && obs.disconnect(); resolve({ found, ms: Math.round(performance.now() - t0) }); };
    try {
      if (document.querySelector(${sel})) return done(true);
      obs = new MutationObserver(() => { try { if (document.querySelector(${sel})) done(true); } catch (e) { obs.disconnect(); clearTimeout(timer); reject(e); } });
      obs.observe(document, { childList: true, subtree: true, attributes: true });
      timer = setTimeout(() => done(false), ${ms});
    } catch (e) { reject(e); }
  })`;
}
