// ==UserScript==
// @name        YouTube download
// @description Adds a Download button next to Share that saves the whole video, or just a part of it, to your computer as MP4/M4A
// @match       https://www.youtube.com/*
// @world       main
// ==/UserScript==

// Talks only to youtube.com (its own player API) and googlevideo.com (the video files); the part picker shows
// YouTube's own storyboard previews from i.ytimg.com. No third-party sites.

// shortcut: YouTube keeps changing which clients need a PO token; VISIONOS needs none as of 2026-12.
// When downloads start 403-ing after ~1 minute, take a token-free client from yt-dlp's INNERTUBE_CLIENTS.
const CLIENT = { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471' };
const CHUNK = 10 << 20;
const NS = 'http://www.w3.org/2000/svg';
const ICON = 'M12 2a1 1 0 00-1 1v11.586l-4.293-4.293a1 1 0 10-1.414 1.414L12 18.414l6.707-6.707a1 1 0 10-1.414-1.414L13 14.586V3a1 1 0 00-1-1Zm7 18H5a1 1 0 000 2h14a1 1 0 000-2Z';
const CLOSE = 'm12.71 12 8.15 8.15-.71.71L12 12.71l-8.15 8.15-.71-.71L11.29 12 3.15 3.85l.71-.71L12 11.29l8.15-8.15.71.71L12.71 12z';

const css = document.createElement('style');
css.textContent = `/* Hallmark · component: dialog · theme: YouTube's own (locked: the host page's tokens, light and dark) · states: 8 · contrast: pass · v2.0.0 */
/* waive 48 on .da-ring: the ring is kept as the owner asked, untouched */
/* waive 7b on .shot span: YouTube's own time badge is pure white on a dark scrim */
/* critique: one idea, the part picker drawn like YouTube's clip selection; everything else stays quiet YouTube chrome */
.da-dl { position: relative; margin-left: 8px; display: block; }
.da-dl .da-ring { position: absolute; inset: -2px; width: 44px; height: 44px; pointer-events: none; transform: rotate(-90deg); display: none; }
.da-dl.busy .da-ring { display: block; }
.da-dl.short { margin: 0; }
.da-dl.short .da-ring { inset: -2px auto auto calc(50% - 26px); width: 52px; height: 52px; } /* Shorts buttons are 48px */
.da-ring circle { fill: none; stroke: var(--yt-spec-call-to-action, #3ea6ff); stroke-width: 2.5; stroke-linecap: round; transition: stroke-dasharray .3s; }
/* YouTube defines --yt-sys-color-baseline-* on html and swaps them with html[dark]; the fallbacks are its dark values */
:root {
  --da-bg: var(--yt-sys-color-baseline--raised-background, #212121);
  --da-fg: var(--yt-sys-color-baseline--text-primary, #f1f1f1);
  --da-fg2: var(--yt-sys-color-baseline--text-secondary, #aaa);
  --da-inv-bg: var(--yt-sys-color-baseline--inverted-background, #f1f1f1);
  --da-inv-fg: var(--yt-sys-color-baseline--text-primary-inverse, #0f0f0f);
  --da-cta: var(--yt-sys-color-baseline--call-to-action, #3ea6ff);
  --da-cta-hover: var(--yt-sys-color-baseline--call-to-action-hover, #65b8ff);
  --da-chip: var(--yt-sys-color-baseline--additive-background, rgba(255,255,255,.1));
  --da-hover: var(--yt-sys-color-baseline--button-chip-background-hover, rgba(255,255,255,.2));
  --da-line: var(--yt-sys-color-baseline--outline, rgba(255,255,255,.2));
  --da-tint: color-mix(in srgb, var(--da-cta) 16%, transparent);
  --da-menu: var(--yt-sys-color-baseline--menu-background, #282828);
  --da-scrim: rgba(0,0,0,.5);
  --da-dim: rgba(0,0,0,.6);
  --da-on-dim: #fff;
  --da-shadow: rgba(0,0,0,.3);
  --da-font: Roboto, Arial, sans-serif;
}
.da-dlg { width: min(480px, calc(100vw - 32px)); box-sizing: border-box; padding: 16px 24px 24px; border: 0; border-radius: 12px;
  background: var(--da-bg); color: var(--da-fg); font: 400 14px/20px var(--da-font); box-shadow: 0 4px 32px var(--da-shadow); }
.da-dlg[data-view=form] { width: min(720px, calc(100vw - 32px)); }
.da-dlg::backdrop { background: var(--da-scrim); }
.da-dlg .head { display: flex; align-items: center; gap: 8px; margin-right: -8px; }
.da-dlg h2 { flex: 1; margin: 0; font: 500 20px/28px var(--da-font); text-wrap: balance; }
.da-dlg .sub { color: var(--da-fg2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.da-dlg .lbl { margin: 24px 0 12px; font-size: 16px; line-height: 22px; font-weight: 500; }
.da-dlg .quality { display: flex; flex-wrap: wrap; gap: 8px; }
.da-dlg .pick, .da-dlg .pick::picker(select) { appearance: base-select; }
.da-dlg .pick { box-sizing: border-box; display: flex; align-items: center; gap: 8px; height: 32px; min-width: 112px; padding: 0 8px 0 12px; border: 0; border-radius: 8px;
  background: var(--da-inv-bg); color: var(--da-inv-fg); font: 500 14px/20px var(--da-font); cursor: pointer; transition: background-color .1s; }
.da-dlg .quality[data-audio] .pick { background: var(--da-chip); color: var(--da-fg); }
.da-dlg .quality[data-audio] .pick:hover { background: var(--da-hover); }
.da-dlg .pick::picker-icon { content: ''; margin-left: auto; width: 20px; height: 20px; background: currentColor; transition: transform .1s;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M18.707 8.793a1 1 0 00-1.414 0L12 14.086 6.707 8.793a1 1 0 10-1.414 1.414L12 16.914l6.707-6.707a1 1 0 000-1.414Z'/%3E%3C/svg%3E") center / contain no-repeat; }
.da-dlg .pick:open::picker-icon { transform: rotate(180deg); }
.da-dlg .pick:focus-visible { outline: 2px solid var(--da-cta); outline-offset: 2px; }
.da-dlg .pick::picker(select) { margin-top: 4px; padding: 8px 0; border: 0; border-radius: 12px; min-width: 160px;
  background: var(--da-menu); color: var(--da-fg); box-shadow: 0 4px 32px var(--da-shadow); }
.da-dlg .pick option { display: flex; align-items: center; gap: 16px; min-height: 36px; padding: 0 16px; font: 400 14px/20px var(--da-font); cursor: pointer; }
.da-dlg .pick option:hover, .da-dlg .pick option:focus-visible { background: var(--da-chip); outline: 0; }
.da-dlg .pick option:checked { font-weight: 500; }
.da-dlg .pick option::checkmark { order: 1; margin-left: auto; }
.da-dlg .chip { all: unset; box-sizing: border-box; cursor: pointer; height: 32px; padding: 0 12px; border-radius: 8px; font-weight: 500; line-height: 32px;
  background: var(--da-chip); transition: background-color .1s; }
.da-dlg .chip:hover { background: var(--da-hover); }
.da-dlg .chip[aria-pressed=true] { background: var(--da-inv-bg); color: var(--da-inv-fg); }
.da-dlg .pill { all: unset; box-sizing: border-box; cursor: pointer; height: 36px; padding: 0 16px; border-radius: 18px; font-weight: 500; line-height: 36px; white-space: nowrap; transition: background-color .1s; }
.da-dlg .pill.ghost { height: 32px; padding: 0 12px; line-height: 30px; border: 1px solid var(--da-line); }
.da-dlg .pill.ghost:hover, .da-dlg .icon:hover { background: var(--da-chip); }
.da-dlg .pill.main { background: var(--da-cta); color: var(--da-inv-fg); }
.da-dlg .pill.main:hover { background: var(--da-cta-hover); }
.da-dlg .icon { all: unset; cursor: pointer; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; transition: background-color .1s; }
.da-dlg .chip:active, .da-dlg .pill:active, .da-dlg .icon:active { background: var(--da-hover); }
.da-dlg .pill.main:active { background: var(--da-cta); opacity: .8; }
.da-dlg .chip:focus-visible, .da-dlg .pill:focus-visible, .da-dlg .icon:focus-visible { outline: 2px solid var(--da-cta); outline-offset: 2px; }
.da-dlg .range { position: relative; height: 40px; }
.da-dlg .sub + .range { margin-top: 24px; } /* no preview frame */
.da-dlg .range .track { position: absolute; inset: 0; overflow: hidden; border-radius: 8px; background: var(--da-chip); }
.da-dlg .shot { position: relative; margin: 24px auto 12px; border-radius: 8px; background-color: var(--da-chip); background-repeat: no-repeat; }
.da-dlg .shot video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: inherit; opacity: 0; transition: opacity .15s; }
.da-dlg .shot video.on { opacity: 1; }
.da-dlg .shot span { position: absolute; right: 8px; bottom: 8px; padding: 1px 4px; border-radius: 4px; background: var(--da-dim); color: var(--da-on-dim);
  font-size: 12px; line-height: 18px; font-weight: 500; font-variant-numeric: tabular-nums; }
.da-dlg .film { display: flex; height: 100%; }
.da-dlg .film i { flex: none; height: 100%; background-repeat: no-repeat; }
.da-dlg .film + .sel { background: none; box-shadow: 0 0 0 100vmax var(--da-dim); } /* frames outside the part are dimmed */
/* thumb edges sit at value * (width - thumb), so the frame spans from the start thumb's left edge to the end thumb's right edge */
.da-dlg .range .sel { position: absolute; top: 0; bottom: 0; left: calc(var(--a, 0) * (100% - 12px)); right: calc((1 - var(--b, 1)) * (100% - 12px));
  box-sizing: border-box; border: 2px solid var(--da-cta); border-radius: 6px; background: var(--da-tint); }
.da-dlg .range input { all: unset; position: absolute; inset: 0; width: 100%; height: 40px; margin: 0; -webkit-appearance: none; appearance: none; background: none; pointer-events: none; }
.da-dlg .range input::-webkit-slider-runnable-track { height: 40px; background: none; }
.da-dlg .range input::-webkit-slider-thumb { -webkit-appearance: none; pointer-events: auto; cursor: ew-resize; width: 12px; height: 40px; border-radius: 4px;
  background: linear-gradient(var(--da-inv-fg), var(--da-inv-fg)) center / 2px 14px no-repeat, var(--da-cta); }
.da-dlg .range input::-moz-range-thumb { pointer-events: auto; cursor: ew-resize; width: 12px; height: 40px; border: 0; border-radius: 4px;
  background: linear-gradient(var(--da-inv-fg), var(--da-inv-fg)) center / 2px 14px no-repeat, var(--da-cta); }
.da-dlg .range input:hover::-webkit-slider-thumb { background-color: var(--da-cta-hover); }
.da-dlg .range input:hover::-moz-range-thumb { background-color: var(--da-cta-hover); }
.da-dlg .range input:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 2px var(--da-bg), 0 0 0 4px var(--da-fg); }
.da-dlg .range input:focus-visible::-moz-range-thumb { box-shadow: 0 0 0 2px var(--da-bg), 0 0 0 4px var(--da-fg); }
.da-dlg .times { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
.da-dlg .times .t { min-width: 40px; font-weight: 500; font-variant-numeric: tabular-nums; }
.da-dlg .times .t:last-child { text-align: right; }
.da-dlg .times .len { flex: 1; text-align: center; color: var(--da-fg2); }
.da-dlg hr { margin: 24px 0 16px; border: 0; border-top: 1px solid var(--da-line); }
.da-dlg .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 16px; }
.da-dlg .quality + .note { text-align: right; }
.da-dlg .note { flex: 1; color: var(--da-fg2); font-variant-numeric: tabular-nums; }
.da-dlg .bar { height: 4px; margin: 24px 0 16px; border-radius: 2px; background: var(--da-chip); overflow: hidden; }
.da-dlg .bar i { display: block; height: 100%; background: var(--da-cta); transform: scaleX(0); transform-origin: left; transition: transform .3s; }
@media (prefers-reduced-motion: reduce) { .da-dlg *, .da-dlg *::-webkit-slider-thumb { transition: none; } }
.da-toast { position: fixed; z-index: 2300; left: 24px; bottom: 24px; padding: 12px 16px; border-radius: 8px; max-width: 480px;
  background: var(--da-inv-bg); color: var(--da-inv-fg); font: 400 14px/20px var(--da-font); }`;
document.documentElement.append(css);

let wrap, dlg, job; // job: { ctl, pct, title, got, total }

// ---------- small helpers ----------
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svg = (d) => {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  Object.entries({ viewBox: '0 0 24 24', width: 24, height: 24, fill: 'currentColor', 'aria-hidden': 'true' }).forEach(([k, v]) => s.setAttribute(k, v));
  p.setAttribute('d', d);
  s.append(p);
  return s;
};
const mb = (n) => `${Math.max(1, Math.round(n / 1048576))} MB`;
const toast = (msg) => { const t = el('div', 'da-toast', msg); document.body.append(t); setTimeout(() => t.remove(), 5000); };
const clock = (s) => {
  s = Math.round(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
console.assert(clock(3723) === '1:02:03' && clock(75) === '1:15' && clock(0) === '0:00', 'youtube-download: clock');

// ---------- the button ----------
function build(share, short) {
  const w = el('div', short ? 'da-dl short' : 'da-dl');
  w.dataset.kind = short ? 'short' : 'watch';
  const node = (short ? share.closest('button-view-model') : share).cloneNode(true); // Shorts: the button plus its label below
  const b = short ? node.querySelector('button') : node;
  const label = short && node.querySelector('[class*="WithLabelLabel"]');
  if (label) label.textContent = 'Download';
  b.setAttribute('aria-label', 'Download');
  b.title = 'Download';
  node.querySelectorAll('yt-touch-feedback-shape, yt-light-shape').forEach((x) => x.remove()); // custom elements; would re-render empty
  const slot = b.querySelector('[class*="ButtonShapeNextIcon"]') || b; // Share's own svg may not be drawn yet, so draw ours
  slot.replaceChildren(svg(ICON));
  b.addEventListener('click', (e) => { e.stopPropagation(); open(); }, { signal });
  const ring = document.createElementNS(NS, 'svg');
  ring.setAttribute('class', 'da-ring');
  ring.setAttribute('viewBox', '0 0 44 44');
  const c = document.createElementNS(NS, 'circle');
  Object.entries({ cx: 22, cy: 22, r: 20.5, pathLength: 100, 'stroke-dasharray': '0 100' }).forEach(([k, v]) => c.setAttribute(k, v));
  ring.append(c);
  w.append(node, ring);
  return w;
}

function paint() {
  if (wrap) {
    wrap.classList.toggle('busy', !!job);
    wrap.querySelector('circle').setAttribute('stroke-dasharray', `${job ? Math.max(2, job.pct) : 0} 100`);
    wrap.querySelector('button').title = job ? `Downloading ${job.pct}% · ${job.title}` : 'Download';
  }
  if (dlg?.dataset.view === 'busy') {
    if (!job) return dlg.close();
    dlg.querySelector('.bar i').style.transform = `scaleX(${job.pct / 100})`;
    dlg.querySelector('.note').textContent = job.total ? `${job.pct}%, ${mb(job.got)} of ${mb(job.total)}` : 'Starting…';
  }
}

const isShort = () => location.pathname.startsWith('/shorts/');
function ensure() {
  const short = isShort();
  if (!short && location.pathname !== '/watch') return;
  if (wrap?.isConnected && wrap.dataset.kind === (short ? 'short' : 'watch')) return;
  const bar = document.querySelector(short ? 'reel-action-bar-view-model' : 'ytd-watch-metadata #top-level-buttons-computed');
  if (!bar) return;
  const btns = [...bar.querySelectorAll(short ? 'button-view-model button' : 'yt-button-view-model button')];
  const share = btns.find((b) => /share|paylaş/i.test(b.getAttribute('aria-label') || '')) || btns.at(-1);
  if (!share) return;
  wrap?.remove(); // the other page's button (watch and Shorts pages both stay in the DOM)
  wrap = build(share, short);
  share.closest(short ? 'button-view-model' : 'yt-button-view-model').after(wrap);
  paint();
}

// Storyboard sprite sheets: what the scrubber shows on hover. spec is "baseUrl|W#H#count#cols#rows#intervalMs#name#sigh|...",
// one level per |, sharper levels last. Used for the film strip along the part picker and the large frame above it.
const board = (spec) => {
  const [base, ...lv] = spec.split('|');
  return lv.map((x, L) => {
    const [W, H, count, cols, rows, ms, name, sigh] = x.split('#');
    return { W: +W, H: +H, count: +count, cols: +cols, per: cols * rows, ms: +ms, url: (n) => `${base.replace('$L', L).replace('$N', name.replace('$M', n))}&sigh=${sigh}` };
  });
};
const frame = (e, lv, t, len, w) => { // draw the frame at t seconds into e, w px wide
  const k = Math.min(lv.count - 1, Math.floor(lv.ms ? (t * 1000) / lv.ms : (t / len) * lv.count)), i = k % lv.per;
  e.style.backgroundImage = `url("${lv.url(Math.floor(k / lv.per))}")`;
  e.style.backgroundSize = `${lv.cols * w}px auto`; // auto: the last sheet can have fewer rows
  e.style.backgroundPosition = `${-(i % lv.cols) * w}px ${(-Math.floor(i / lv.cols) * w * lv.H) / lv.W}px`;
};
function strip(lvs, len, width) {
  const lv = lvs.find((x) => x.H >= 80) || lvs.at(-1); // 80px tall frames stay sharp at 2x
  const tw = (40 * lv.W) / lv.H, box = el('div', 'film');
  for (let j = 0; j * tw < width; j++) {
    const f = el('i');
    f.style.width = `${tw}px`;
    frame(f, lv, Math.min(len, (((j + 0.5) * tw) / width) * len), len, tw);
    box.append(f);
  }
  return box;
}

// The large frame, sharp: a ~480p picture-only stream fed through MediaSource (as YouTube's own players do) and only ever seeked.
// Just the segment under the handle is fetched, in one request: get() follows googlevideo's redirect once, then asks that node
// directly. Fetched segments stay buffered, so going back is instant. During a fetch only the newest wanted time is kept,
// so a drag never queues requests up.
function preview(vp, f, len, d) {
  const ctl = new AbortController(), sig = AbortSignal.any([signal, ctl.signal]), ms = new MediaSource(), have = new Set();
  const once = (x, type) => new Promise((ok, no) => { x.addEventListener(type, ok, { once: true }); x.addEventListener('error', no, { once: true }); });
  vp.muted = true;
  vp.src = URL.createObjectURL(ms);
  d.addEventListener('close', () => { ctl.abort(); URL.revokeObjectURL(vp.src); });
  let sb, segs, want = null, busy = false, dead = false;
  const ready = once(ms, 'sourceopen').then(async () => {
    const head = await get(f, 0, +f.indexRange.end, sig);
    segs = segments(head, +f.indexRange.start);
    ms.duration = len;
    sb = ms.addSourceBuffer(f.mimeType);
    sb.appendBuffer(head.subarray(0, +f.initRange.end + 1));
    await once(sb, 'updateend');
  });
  const grab = async ({ off, size }) => { // in up to 4 parallel pieces: googlevideo serves each request at a slow, steady rate
    const n = Math.min(4, Math.ceil(size / 65536)), step = Math.ceil(size / n), buf = new Uint8Array(size);
    await Promise.all(Array.from({ length: n }, async (_, k) => buf.set(await get(f, off + k * step, Math.min(off + (k + 1) * step, off + size) - 1, sig), k * step)));
    return buf;
  };
  return async (t) => {
    want = t;
    if (busy || dead) return;
    busy = true;
    try {
      await ready;
      while (want !== null) {
        const x = want;
        want = null;
        let i = segs.findIndex((s) => s.end > x);
        if (i < 0) i = segs.length - 1;
        const s = segs[i], last = i === segs.length - 1;
        for (const j of x > s.end - 0.5 && !last ? [i, i + 1] : [i]) { // a seek only lands with a little data after the target
          if (have.has(j)) continue;
          sb.appendBuffer(await grab(segs[j]));
          await once(sb, 'updateend');
          have.add(j);
        }
        if (want !== null) continue; // a newer time came in meanwhile
        vp.currentTime = Math.min(Math.max(x, s.t + 0.1), last ? s.end - 0.5 : Infinity); // its first frame may start a hair late
        await Promise.race([once(vp, 'seeked'), new Promise((ok) => setTimeout(ok, 3000))]);
        if (want === null) vp.classList.add('on');
      }
    } catch (e) {
      if (!sig.aborted) { dead = true; console.debug('[youtube-download] preview off:', e); } // the storyboard frame stays
    } finally {
      busy = false;
    }
  };
}

// ---------- the dialog ----------
function dialog(title, sub, view) {
  dlg?.remove();
  dlg = el('dialog', 'da-dlg');
  dlg.dataset.view = view;
  dlg.setAttribute('aria-label', title);
  const x = el('button', 'icon x');
  x.setAttribute('aria-label', 'Close');
  x.append(svg(CLOSE));
  x.addEventListener('click', () => dlg.close());
  dlg.closedBy = 'any'; // the browser's light dismiss: closes only when pressed and released outside the box, not on its padding
  dlg.addEventListener('close', () => { dlg?.remove(); dlg = null; });
  const head = el('div', 'head');
  head.append(el('h2', '', title), x);
  dlg.append(head, el('div', 'sub', sub));
  document.body.append(dlg);
  return dlg;
}

function showBusy() {
  const d = dialog('Downloading', job.title, 'busy');
  const bar = el('div', 'bar'), foot = el('div', 'foot'), cancel = el('button', 'pill ghost', 'Cancel download');
  bar.append(el('i'));
  cancel.addEventListener('click', () => { job?.ctl.abort(); d.close(); });
  foot.append(el('div', 'note'), cancel);
  d.append(bar, foot);
  d.showModal();
  paint();
}

async function open() {
  if (job) return showBusy();
  const short = isShort();
  const id = short ? location.pathname.split('/')[2] : new URLSearchParams(location.search).get('v');
  let pr;
  try { pr = await player(id); } catch (e) { return toast(`Download unavailable: ${e.message}`); }
  const fm = pr.streamingData.adaptiveFormats.filter((f) => f.url && f.indexRange && f.initRange);
  const audio = fm.find((f) => f.itag === 140 && !f.isDrc && f.audioTrack?.audioIsDefault !== false) || fm.find((f) => /^audio\/mp4/.test(f.mimeType));
  if (!audio) return toast('Download unavailable: no MP4 audio for this video');
  const best = new Map(); // qualityLabel -> format; H.264 first (plays everywhere), else AV1
  for (const f of fm.filter((f) => /^video\/mp4/.test(f.mimeType))) {
    const o = best.get(f.qualityLabel), avc = (x) => /avc1/.test(x.mimeType);
    if (!o || (avc(f) && !avc(o))) best.set(f.qualityLabel, f);
  }
  const vids = [...best.values()].sort((a, b) => b.height - a.height || (b.fps || 0) - (a.fps || 0));
  const len = +pr.videoDetails.lengthSeconds, title = pr.videoDetails.title;
  const vc = vids.map((v) => ({ label: v.qualityLabel, fmts: [v, audio] })), ac = { label: 'Audio only', fmts: [audio] };
  const def = vc.find((c) => c.fmts[0].height <= 1080) || vc[0];
  let pick = def || ac;

  const d = dialog('Download', title, 'form');
  // The resolution list can run long, so it is a select; Audio only is a toggle beside it. Whichever is in use is drawn filled.
  const quality = el('div', 'quality'), res = el('select', 'pick'), ab = el('button', 'chip', 'Audio only');
  res.setAttribute('aria-label', 'Video quality');
  vc.forEach((c, i) => { const o = el('option', '', c.label); o.value = i; o.selected = c === def; res.append(o); });
  res.hidden = !vc.length;
  const mode = (audioOnly) => {
    pick = audioOnly || !vc.length ? ac : vc[res.value];
    quality.toggleAttribute('data-audio', pick === ac);
    ab.setAttribute('aria-pressed', pick === ac);
    update();
  };
  res.addEventListener('change', () => mode(false));
  ab.addEventListener('click', () => mode(pick !== ac));
  quality.append(res, ab);
  const video = document.querySelector(short ? '#shorts-player video' : '#movie_player video');
  const rng = el('div', 'range'), sel = el('div', 'sel');
  const knob = (label, value) => {
    const i = el('input');
    Object.assign(i, { type: 'range', min: 0, max: len, step: 1, value });
    i.setAttribute('aria-label', label);
    i.addEventListener('input', () => fix(i));
    i.addEventListener('focus', () => { active = i; update(); });
    return i;
  };
  const is = knob('Start', 0), ie = knob('End', len);
  const sb = pr.storyboards?.playerStoryboardSpecRenderer?.spec, lvs = sb && board(sb), wide = innerWidth >= 640, cw = Math.min(wide ? 720 : 480, innerWidth - 32) - 48; // content width
  const track = el('div', 'track'), shot = el('div', 'shot'), stamp = el('span');
  let active = is; // the handle the large frame follows
  if (lvs) track.append(strip(lvs, len, cw));
  const big = lvs?.at(-1), pv = vids.find((v) => Math.min(v.width, v.height) <= 480) || vids.at(-1);
  const ar = pv ? pv.width / pv.height : big && big.W / big.H, vp = el('video');
  if (ar) {
    const h = Math.min(cw / ar, Math.max(180, innerHeight - 340)); // as wide as the dialog, but the dialog must fit the window; Shorts are tall
    shot.style.width = `${h * ar}px`;
    shot.style.height = `${h}px`;
    shot.append(vp, stamp);
  }
  const show = pv && window.MediaSource?.isTypeSupported(pv.mimeType) ? preview(vp, pv, len, d) : null;
  track.append(sel);
  rng.append(track, is, ie);
  const now = (i, what) => {
    const b = el('button', 'pill ghost', 'Now');
    b.setAttribute('aria-label', `Set ${what} to now`);
    b.title = 'Use the current playback time';
    b.addEventListener('click', () => { i.value = Math.round(video?.currentTime || 0); fix(i); });
    return b;
  };
  const ta = el('span', 't'), tb = el('span', 't'), span = el('span', 'len');
  const times = el('div', 'times'), note = el('div', 'note'), go = el('button', 'pill main', 'Download'), foot = el('div', 'foot');
  times.append(ta, now(is, 'start'), span, now(ie, 'end'), tb);
  foot.append(quality, note, go);
  d.append(...(ar ? [shot] : []), rng, times, el('hr'), foot);

  // Keep start < end: the handle being moved pushes the other one along.
  const fix = (moved) => {
    active = moved;
    let a = +is.value, b = +ie.value;
    if (a >= b) moved === is ? ((b = Math.min(len, a + 1)), (a = b - 1)) : ((a = Math.max(0, b - 1)), (b = a + 1));
    is.value = a;
    ie.value = b;
    update();
  };
  function update() {
    const a = +is.value, b = +ie.value;
    rng.style.setProperty('--a', a / len);
    rng.style.setProperty('--b', b / len);
    is.style.zIndex = +(a > len / 2); // when the thumbs meet, the one with room to move sits on top
    is.setAttribute('aria-valuetext', clock(a));
    ie.setAttribute('aria-valuetext', clock(b));
    if (ar) {
      const t = active === is ? a : b;
      if (big) frame(shot, big, t, len, parseFloat(shot.style.width));
      if (show) {
        if (big && Math.abs(vp.currentTime - t) > 0.15) vp.classList.remove('on'); // the storyboard frame stands in until the sharp one lands
        show(t);
      }
      stamp.textContent = `${active === is ? 'Start' : 'End'} ${clock(t)}`;
    }
    ta.textContent = clock(a);
    tb.textContent = clock(b);
    span.textContent = a === 0 && b === len ? 'Whole video' : `${clock(b - a)} selected`;
    note.textContent = `About ${mb((pick.fmts.reduce((s, f) => s + +f.contentLength, 0) * (b - a)) / len)}`;
  }
  go.addEventListener('click', () => {
    const r = [+is.value, +ie.value];
    const whole = r[0] === 0 && r[1] === len;
    const tag = [pick.fmts.length > 1 ? pick.label : 'audio', !whole && `${clock(r[0])}-${clock(r[1])}`.replace(/:/g, '.')].filter(Boolean).join(', ');
    const name = `${title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim()} (${tag}).${pick.fmts.length > 1 ? 'mp4' : 'm4a'}`;
    d.close();
    run(title, pick.fmts, r[0], r[1], name);
  });
  mode(!def);
  d.showModal();
  (def ? res : ab).focus();
}

// ---------- data ----------
async function player(videoId) {
  const visitorData = window.ytcfg?.get('VISITOR_DATA');
  const r = await fetch('/youtubei/v1/player?prettyPrint=false', {
    method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ videoId, contentCheckOk: true, racyCheckOk: true, context: { client: { ...CLIENT, hl: 'en', gl: 'US', visitorData } } }),
  });
  const j = await r.json();
  if (!j.streamingData) throw new Error(j.playabilityStatus?.reason || j.playabilityStatus?.status || `HTTP ${r.status}`);
  return j;
}

// Bytes a..b of a format. alr=yes makes a node that lacks the file answer with the next node's URL as text instead of a 302:
// the browser sends a followed cross-site 302 with Origin: null, which googlevideo refuses (CORS).
async function get(f, a, b, sig) {
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(f.url);
    u.searchParams.set('range', `${a}-${b}`);
    u.searchParams.set('alr', 'yes');
    let r = await fetch(u, { signal: sig });
    if (!r.ok) r = await fetch(u, { signal: sig }); // one retry for a dropped chunk
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (/^text\/plain/.test(r.headers.get('content-type') || '')) {
      const next = (await r.text()).trim();
      if (!/^https:\/\/[\w.-]+\.googlevideo\.com\//.test(next)) throw new Error('unexpected redirect');
      f.url = next; // later chunks go straight to that node
      continue;
    }
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length !== b - a + 1) throw new Error('short read');
    return buf;
  }
  throw new Error('too many redirects');
}

async function run(title, fmts, from, to, filename) {
  const ctl = new AbortController(), sig = ctl.signal;
  const stop = () => ctl.abort();
  signal.addEventListener('abort', stop);
  job = { ctl, pct: 0, title, got: 0, total: 0 };
  paint();
  try {
    // The index (sidx) maps time to byte ranges, so only the segments covering from..to are fetched.
    const plans = await Promise.all(fmts.map(async (f) => {
      const head = await get(f, 0, +f.indexRange.end, sig);
      const segs = segments(head, +f.indexRange.start).filter((s) => s.end > from && s.t < to);
      if (!segs.length) throw new Error('nothing in that range');
      return { f, init: head.subarray(0, +f.initRange.end + 1), a: segs[0].off, e: segs.at(-1).off + segs.at(-1).size };
    }));
    job.total = plans.reduce((s, p) => s + p.e - p.a, 0);
    const bufs = plans.map((p) => { // shortcut: whole part in memory, fine up to ~2 GB per stream
      const buf = new Uint8Array(p.init.length + p.e - p.a);
      buf.set(p.init);
      return buf;
    });
    const todo = plans.flatMap((p, i) => Array.from({ length: Math.ceil((p.e - p.a) / CHUNK) }, (_, n) => [i, p.a + n * CHUNK]));
    // A few chunks at once: one googlevideo connection is often slow, several add up
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let w; (w = todo.shift());) {
        const [i, o] = w, p = plans[i];
        const c = await get(p.f, o, Math.min(o + CHUNK, p.e) - 1, sig);
        bufs[i].set(c, p.init.length + o - p.a);
        job.got += c.length;
        job.pct = Math.floor((job.got / job.total) * 100);
        paint();
      }
    }));
    const files = bufs;
    const blob = new Blob(mux(files, from, to), { type: files.length > 1 ? 'video/mp4' : 'audio/mp4' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) {
    if (e.name !== 'AbortError') { console.error('[youtube-download]', e); toast(`Download failed: ${e.message}`); }
  } finally {
    signal.removeEventListener('abort', stop);
    job = null;
    paint();
  }
}

// ---------- MP4 ----------
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const w32 = (b, o, x) => { b[o] = x >>> 24; b[o + 1] = (x >>> 16) & 255; b[o + 2] = (x >>> 8) & 255; b[o + 3] = x & 255; };
const rN = (b, o, wide) => (wide ? u32(b, o) * 2 ** 32 + u32(b, o + 4) : u32(b, o));
const wN = (b, o, wide, x) => (wide ? (w32(b, o, Math.floor(x / 2 ** 32)), w32(b, o + 4, x % 2 ** 32)) : w32(b, o, x));
const scaleOf = (b, x) => u32(b, x.o + (b[x.o + 8] ? 28 : 20)); // mvhd/mdhd timescale
function boxes(b, s = 0, e = b.length) {
  const out = [];
  for (let o = s; o + 8 <= e;) {
    let n = u32(b, o);
    if (n === 1) n = rN(b, o + 8, true);
    if (n === 0) n = e - o;
    if (n < 8) throw new Error('bad MP4');
    out.push({ t: String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]), o, n });
    o += n;
  }
  return out;
}
const kid = (b, box, t) => boxes(b, box.o + 8, box.o + box.n).find((x) => x.t === t);
const path = (b, box, ...ts) => ts.reduce((x, t) => x && kid(b, x, t), box);
const sub = (b, x) => b.subarray(x.o, x.o + x.n);
const wrapBox = (t, parts) => {
  parts = parts.flat(Infinity);
  const h = new Uint8Array(8);
  w32(h, 0, 8 + parts.reduce((s, p) => s + p.length, 0));
  for (let i = 0; i < 4; i++) h[4 + i] = t.charCodeAt(i);
  return [h, ...parts];
};

function segments(b, s) { // sidx box at offset s -> [{ t, end (seconds), off, size (bytes) }]
  const v = b[s + 8], scale = u32(b, s + 16);
  let p = s + 20;
  const read = () => { const x = rN(b, p, v); p += v ? 8 : 4; return x; };
  let t = read(), off = s + u32(b, s) + read(); // first_offset counts from the end of the sidx box
  const n = (b[p + 2] << 8) | b[p + 3];
  p += 4;
  const out = [];
  for (let i = 0; i < n; i++, p += 12) {
    const size = u32(b, p) & 0x7fffffff, d = u32(b, p + 4);
    out.push({ t: t / scale, end: (t + d) / scale, off, size });
    t += d;
    off += size;
  }
  return out;
}

// Every sample of a fragmented single-track MP4: { dts, dur, size, pos (byte offset in b), sync, cto }.
function samples(b) {
  const top = boxes(b), moov = top.find((x) => x.t === 'moov');
  if (!moov) throw new Error('no moov');
  const trak = kid(b, moov, 'trak'), mdhd = path(b, trak, 'mdia', 'mdhd'), trex = path(b, moov, 'mvex', 'trex');
  const old = path(b, trak, 'edts', 'elst'); // its media_time is the composition offset (B-frame delay)
  let lead = old ? (b[old.o + 8] ? rN(b, old.o + 24, true) : u32(b, old.o + 20) | 0) : 0;
  if (!(lead >= 0 && lead < 2 ** 40)) lead = 0;
  const s = [];
  let o;
  const rd = () => { o += 4; return u32(b, o - 4); };
  for (const m of top.filter((x) => x.t === 'moof')) {
    for (const traf of boxes(b, m.o + 8, m.o + m.n).filter((x) => x.t === 'traf')) {
      const tfhd = kid(b, traf, 'tfhd'), tfdt = kid(b, traf, 'tfdt'), tf = u32(b, tfhd.o + 8) & 0xffffff;
      o = tfhd.o + 16;
      let base = m.o;
      if (tf & 1) { base = rN(b, o, true); o += 8; }
      if (tf & 2) o += 4;
      const dDur = tf & 8 ? rd() : u32(b, trex.o + 20), dSize = tf & 0x10 ? rd() : u32(b, trex.o + 24), dFlags = tf & 0x20 ? rd() : u32(b, trex.o + 28);
      let dts = rN(b, tfdt.o + 12, b[tfdt.o + 8] === 1), pos = base;
      for (const r of boxes(b, traf.o + 8, traf.o + traf.n).filter((x) => x.t === 'trun')) {
        const v = b[r.o + 8], fl = u32(b, r.o + 8) & 0xffffff, n = u32(b, r.o + 12);
        o = r.o + 16;
        if (fl & 1) pos = base + (rd() | 0);
        const first = fl & 4 ? rd() : null;
        for (let i = 0; i < n; i++) {
          const dur = fl & 0x100 ? rd() : dDur, size = fl & 0x200 ? rd() : dSize;
          let flags = fl & 0x400 ? rd() : dFlags;
          if (i === 0 && first !== null) flags = first;
          const cto = fl & 0x800 ? (v ? rd() | 0 : rd()) : 0;
          s.push({ dts, dur, size, pos, sync: !(flags & 0x10000), cto });
          dts += dur;
          pos += size;
        }
      }
    }
  }
  if (!s.length) throw new Error('no samples');
  return { b, moov, trak, mdhd, scale: scaleOf(b, mdhd), lead, s };
}

const fullBox = (t, ver, words) => {
  const b = new Uint8Array(12 + words.length * 4);
  w32(b, 0, b.length);
  for (let i = 0; i < 4; i++) b[4 + i] = t.charCodeAt(i);
  b[8] = ver;
  words.forEach((x, i) => w32(b, 12 + i * 4, x));
  return b;
};
const runs = (xs) => { const r = []; for (const x of xs) r.length && r.at(-1)[1] === x ? r.at(-1)[0]++ : r.push([1, x]); return r; };

// Fragmented tracks -> one plain MP4 (moov first, then one mdat), cut to from..to. A plain file seeks fast everywhere, and
// its edit lists are honored by every player (in fragmented files ffmpeg/VLC drop the audio one and QuickTime the end).
// Video starts on the keyframe before `from`; the edit list hides the lead-in so playback starts exactly at `from`.
function mux(bufs, from, to) {
  const ts = bufs.map(samples), v = ts[0], mvhd = kid(v.b, v.moov, 'mvhd'), M = scaleOf(v.b, mvhd);
  to = Math.min(to, Math.max(...ts.map((t) => (t.s.at(-1).dts + t.s.at(-1).dur) / t.scale))); // lengthSeconds is rounded
  const D = Math.round((to - from) * M);
  const traks = ts.map((t, id) => {
    const a = Math.round(from * t.scale), e = Math.round(to * t.scale);
    let k = t.s.findIndex((x) => x.dts + x.dur > a);
    if (k < 0) throw new Error('nothing in that range');
    while (k > 0 && !t.s[k].sync) k--;
    let j = t.s.findIndex((x) => x.dts >= e);
    if (j < 0) j = t.s.length;
    const s = t.s.slice(k, j), b = t.b;
    t.chunks = []; // runs of samples that sit back to back in the file
    for (const x of s) {
      const c = t.chunks.at(-1);
      if (c && c.end === x.pos) { c.n++; c.end += x.size; } else t.chunks.push({ b, pos: x.pos, end: x.pos + x.size, n: 1, t: x.dts / t.scale });
    }
    const ctts = s.some((x) => x.cto) && runs(s.map((x) => x.cto));
    const stss = s.some((x) => !x.sync) && s.flatMap((x, i) => (x.sync ? [i + 1] : []));
    const stsc = [];
    t.chunks.forEach((c, i) => { if (stsc.at(-1)?.[1] !== c.n) stsc.push([i + 1, c.n, 1]); });
    t.co64 = fullBox('co64', 0, [t.chunks.length, ...t.chunks.flatMap(() => [0, 0])]); // offsets filled in once moov's size is known
    const stbl = wrapBox('stbl', [
      sub(b, path(b, t.trak, 'mdia', 'minf', 'stbl', 'stsd')),
      fullBox('stts', 0, [runs(s.map((x) => x.dur)).length, ...runs(s.map((x) => x.dur)).flat()]),
      ctts ? fullBox('ctts', s.some((x) => x.cto < 0) ? 1 : 0, [ctts.length, ...ctts.flat()]) : [],
      stss ? fullBox('stss', 0, [stss.length, ...stss]) : [],
      fullBox('stsc', 0, [stsc.length, ...stsc.flat()]),
      fullBox('stsz', 0, [0, s.length, ...s.map((x) => x.size)]),
      t.co64,
    ]);
    const mdia = kid(b, t.trak, 'mdia'), minf = kid(b, mdia, 'minf'), tkhd = kid(b, t.trak, 'tkhd');
    const m1 = b[t.mdhd.o + 8] === 1, k1 = b[tkhd.o + 8] === 1;
    wN(b, t.mdhd.o + (m1 ? 32 : 24), m1, s.reduce((n, x) => n + x.dur, 0));
    w32(b, tkhd.o + (k1 ? 28 : 20), id + 1);
    wN(b, tkhd.o + (k1 ? 36 : 28), k1, D);
    const elst = new Uint8Array(36); // version 1, one entry: play D from media_time
    elst.set([0, 0, 0, 36, 101, 108, 115, 116, 1, 0, 0, 0, 0, 0, 0, 1]);
    wN(elst, 16, true, D);
    wN(elst, 24, true, t.lead + Math.max(0, a - s[0].dts));
    w32(elst, 32, 0x10000); // rate 1.0
    const keep = (box, swap) => boxes(b, box.o + 8, box.o + box.n).map((x) => swap[x.t] ?? sub(b, x));
    return wrapBox('trak', [sub(b, tkhd), wrapBox('edts', [elst]), wrapBox('mdia', keep(mdia, { minf: wrapBox('minf', keep(minf, { stbl })) }))]);
  });
  const w = v.b[mvhd.o + 8] === 1;
  wN(v.b, mvhd.o + (w ? 32 : 24), w, D);
  w32(v.b, mvhd.o + mvhd.n - 4, ts.length + 1); // next_track_ID
  const ftyp = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 2, 0, 105, 115, 111, 109, 109, 112, 52, 49]); // isom, compat isom mp41
  const moov = wrapBox('moov', [sub(v.b, mvhd), traks]);
  const all = ts.flatMap((t) => t.chunks).sort((x, y) => x.t - y.t); // interleave tracks by time
  const size = all.reduce((n, c) => n + c.end - c.pos, 0);
  let off = ftyp.length + moov.reduce((n, p) => n + p.length, 0) + 16;
  for (const c of all) { c.off = off; off += c.end - c.pos; }
  for (const t of ts) t.chunks.forEach((c, i) => wN(t.co64, 16 + i * 8, true, c.off));
  const mdat = new Uint8Array(16); // 64-bit size: may pass 4 GB
  mdat.set([0, 0, 0, 1, 109, 100, 97, 116]);
  wN(mdat, 8, true, size + 16);
  return [ftyp, ...moov, mdat, ...all.map((c) => c.b.subarray(c.pos, c.end))];
}

// ---------- mount ----------
ensure();
const mo = new MutationObserver(ensure); // returns at once while the right button is in place
mo.observe(document.querySelector('ytd-app') || document.body, { childList: true, subtree: true });
document.addEventListener('yt-navigate-start', () => dlg?.dataset.view === 'form' && dlg.close(), { signal });
signal.addEventListener('abort', () => { mo.disconnect(); wrap?.remove(); dlg?.remove(); css.remove(); });
