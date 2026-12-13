// ==UserScript==
// @name        YouTube download (SABR)
// @description Adds a Download button next to Share that saves the whole video, or just a part of it, as MP4/M4A, fetched through YouTube's own SABR streaming protocol from inside the page
// @match       https://www.youtube.com/*
// @run-at      document-start
// @world       main
// ==/UserScript==

// Talks only to youtube.com and googlevideo.com (YouTube's own SABR requests, the same ones its player makes); the part picker shows
// YouTube's own storyboard previews from i.ytimg.com. No third-party sites.

// shortcut: SABR needs the page's own first fetch (see data section; an XHR one would be missed) and sends the player's PO token,
// if it had one; when YouTube changes the protocol, compare with the googlevideo package's SabrStream.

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
.da-dlg .range .track { position: absolute; inset: 0; overflow: hidden; border-radius: 8px; background: var(--da-chip); }
.da-dlg .shot { position: relative; margin: 0 auto 12px; border-radius: 8px; background-color: var(--da-chip); background-repeat: no-repeat; }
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
.da-dlg .foot { display: flex; align-items: center; gap: 16px; }
.da-dlg .note { flex: 1; color: var(--da-fg2); font-variant-numeric: tabular-nums; }
.da-dlg .bar { height: 4px; margin: 24px 0 16px; border-radius: 2px; background: var(--da-chip); overflow: hidden; }
.da-dlg .bar i { display: block; height: 100%; background: var(--da-cta); transform: scaleX(0); transform-origin: left; transition: transform .3s; }
@media (prefers-reduced-motion: reduce) { .da-dlg *, .da-dlg *::-webkit-slider-thumb { transition: none; } }
.da-toast { position: fixed; z-index: 2300; left: 24px; bottom: 24px; padding: 12px 16px; border-radius: 8px; max-width: 480px;
  background: var(--da-inv-bg); color: var(--da-inv-fg); font: 400 14px/20px var(--da-font); }`;
document.documentElement.append(css);

let wrap, dlg, job, opening; // job: { ctl, pct, title, got, total }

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
console.assert(clock(3723) === '1:02:03' && clock(75) === '1:15' && clock(0) === '0:00', 'youtube-sabr: clock');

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
// Just the segment under the handle is fetched, through SABR (the segments come as ready-made fragments, so they are appended as
// they are). Fetched segments stay buffered, so going back is instant. During a fetch only the newest wanted time is kept,
// so a drag never queues requests up.
function preview(vp, pr, f, len, d) {
  const ctl = new AbortController(), sig = AbortSignal.any([signal, ctl.signal]), ms = new MediaSource(), have = new Map();
  const once = (x, type) => new Promise((ok, no) => { x.addEventListener(type, ok, { once: true }); x.addEventListener('error', no, { once: true }); });
  vp.muted = true;
  vp.src = URL.createObjectURL(ms);
  d.addEventListener('close', () => { ctl.abort(); URL.revokeObjectURL(vp.src); });
  let sb, want = null, busy = false, dead = false;
  const opened = once(ms, 'sourceopen');
  const at = (t) => [...have.values()].find((s) => s.startMs <= t && t < s.startMs + s.durMs);
  const miss = (t) => t < len * 1000 - 1000 && !at(t);
  return async (t) => {
    want = t;
    if (busy || dead) return;
    busy = true;
    try {
      await opened;
      while (want !== null) {
        const x = want;
        want = null;
        if (miss(x * 1000) || miss(x * 1000 + 500)) { // a seek only lands with a little data after the target
          const got = (await sabr({ pr, fmts: [f], from: x, to: x + 0.5, sig })).get(f.itag);
          if (!sb) {
            ms.duration = len;
            sb = ms.addSourceBuffer(f.mimeType);
            sb.appendBuffer(got.init);
            await once(sb, 'updateend');
          }
          for (const s of got.segs) {
            if (have.has(s.n)) continue;
            sb.appendBuffer(s.data);
            await once(sb, 'updateend');
            have.set(s.n, { startMs: s.startMs, durMs: s.durMs }); // the bytes live in the SourceBuffer now
          }
        }
        if (want !== null) continue; // a newer time came in meanwhile
        const s = at(x * 1000), last = !s || s.startMs + s.durMs >= len * 1000 - 1000;
        vp.currentTime = s ? Math.min(Math.max(x, s.startMs / 1000 + 0.1), last ? (s.startMs + s.durMs) / 1000 - 0.5 : Infinity) : x; // its first frame may start a hair late
        await Promise.race([once(vp, 'seeked'), new Promise((ok) => setTimeout(ok, 3000))]);
        if (want === null) vp.classList.add('on');
      }
    } catch (e) {
      if (!sig.aborted) { dead = true; console.debug('[youtube-sabr] preview off:', e); } // the storyboard frame stays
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
  if (opening) return;
  const short = isShort();
  const id = short ? location.pathname.split('/')[2] : new URLSearchParams(location.search).get('v');
  let pr;
  opening = true;
  try { const [p, r] = player(short, id); pr = r; await ready(p, pr); } catch (e) { return toast(`Download unavailable: ${e.message}`); } finally { opening = false; }
  const fm = pr.streamingData.adaptiveFormats.filter((f) => f.lastModified && /^(video|audio)\/mp4/.test(f.mimeType));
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
  const sb = pr.storyboards?.playerStoryboardSpecRenderer?.spec, lvs = sb && board(sb), cw = Math.min(480, innerWidth - 32) - 48; // content width
  const track = el('div', 'track'), shot = el('div', 'shot'), stamp = el('span');
  let active = is; // the handle the large frame follows
  if (lvs) track.append(strip(lvs, len, cw));
  const big = lvs?.at(-1), pv = vids.find((v) => Math.min(v.width, v.height) <= 480) || vids.at(-1);
  const ar = pv ? pv.width / pv.height : big && big.W / big.H, vp = el('video');
  if (ar) {
    const h = Math.min(260, cw / ar); // landscape fills the width; Shorts are tall, so cap the height
    shot.style.width = `${h * ar}px`;
    shot.style.height = `${h}px`;
    shot.append(vp, stamp);
  }
  const show = pv && window.MediaSource?.isTypeSupported(pv.mimeType) ? preview(vp, pr, pv, len, d) : null;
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
  foot.append(note, go);
  d.append(el('div', 'lbl', 'Quality'), quality, el('div', 'lbl', 'Part'), ...(ar ? [shot] : []), rng, times, el('hr'), foot);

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
    run(title, pr, pick.fmts, r[0], r[1], name, pick.fmts.reduce((s, f) => s + +f.contentLength, 0) * ((r[1] - r[0]) / len));
  });
  mode(!def);
  d.showModal();
  (def ? res : ab).focus();
}

// ---------- data: SABR, YouTube's own streaming protocol ----------
// The googlevideo URL in the player response is useless on its own (403): the player rewrites its `n` parameter. So the page's own
// first SABR request is recorded and its URL reused. Protobuf and UMP are hand-rolled, only the fields SABR needs.
const vi = (n) => { const o = []; while (n >= 128) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); return o; };
const cat = (...a) => { const r = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of a) { r.set(x, o); o += x.length; } return r; };
const F = {
  v: (f, n) => Uint8Array.from([...vi(f * 8), ...vi(n)]),
  b: (f, b) => cat(Uint8Array.from([...vi(f * 8 + 2), ...vi(b.length)]), b),
  s: (f, s) => F.b(f, new TextEncoder().encode(s)),
};
const fmtId = (f) => cat(F.v(1, f.itag), F.v(2, +f.lastModified), ...(f.xtags ? [F.s(3, f.xtags)] : []));
function pb(u) { // -> { field: [value...] }; varint -> Number, everything else -> Uint8Array
  const m = {};
  let i = 0;
  const rv = () => { let r = 0, s = 1; for (;;) { const c = u[i++]; if (c === undefined) throw new Error('bad protobuf'); r += (c & 127) * s; s *= 128; if (c < 128) return r; } };
  while (i < u.length) {
    const k = rv(), f = Math.floor(k / 8), w = k & 7;
    let v;
    if (w === 0) v = rv(); else if (w === 2) { const n = rv(); v = u.subarray(i, (i += n)); } else if (w === 5) v = u.subarray(i, (i += 4)); else if (w === 1) v = u.subarray(i, (i += 8)); else throw new Error('bad protobuf');
    (m[f] ||= []).push(v);
  }
  return m;
}
const pbPacked = (u) => { const r = []; for (let i = 0, v = 0, s = 1; i < u.length; i++) { v += (u[i] & 127) * s; s *= 128; if (u[i] < 128) { r.push(v); v = 0; s = 1; } } return r; };
const ints = (xs = []) => xs.flatMap((x) => (typeof x === 'number' ? [x] : pbPacked(x))); // repeated int32: packed or not
console.assert(pb(cat(F.v(1, 300), F.s(2, 'hi')))[1][0] === 300 && pb(F.s(2, 'hi'))[2][0].length === 2, 'youtube-sabr: pb');

// UMP varint at u[i] -> [value, index after it], or null past the end. It is 1..5 bytes, its length is the number of leading 1 bits of the first byte.
const uv = (u, i) => {
  const c = u[i], n = c < 128 ? 1 : c < 192 ? 2 : c < 224 ? 3 : c < 240 ? 4 : 5;
  if (c === undefined || i + n > u.length) return null;
  const b = u.subarray(i, i + n);
  const v = n === 1 ? b[0] : n === 2 ? (b[0] & 63) | (b[1] << 6) : n === 3 ? (b[0] & 31) | (b[1] << 5) | (b[2] << 13)
    : n === 4 ? (b[0] & 15) | (b[1] << 4) | (b[2] << 12) | (b[3] << 20) : (b[1] | (b[2] << 8) | (b[3] << 16) | (b[4] << 24)) >>> 0;
  return [v, i + n];
};
console.assert(uv(Uint8Array.of(5), 0)[0] === 5 && uv(Uint8Array.of(0x88, 3, 9), 0).join() === '200,2' && !uv(Uint8Array.of(0x88), 0), 'youtube-sabr: uv');
function* ump(u) { // UMP parts: varint type, varint size, payload
  for (let i = 0; ;) {
    const t = uv(u, i), n = t && uv(u, t[1]);
    if (!n || n[1] + n[0] > u.length) return;
    i = n[1] + n[0];
    yield [t[0], u.subarray(n[1], i)];
  }
}
async function* umpStream(body) { // ump() over a response as it arrives; leaving the loop early cancels the download
  const rd = body.getReader();
  let q = [], have = 0, need = 1;
  try {
    for (;;) {
      const { done, value } = await rd.read();
      if (done) return;
      q.push(value);
      if ((have += value.length) < need) continue;
      const u = cat(...q);
      let end = 0;
      for (const x of ump(u)) { end = x[1].byteOffset + x[1].length - u.byteOffset; yield x; }
      const left = u.subarray(end), t = uv(left, 0), n = t && uv(left, t[1]);
      q = [left];
      have = left.length;
      need = n ? n[1] + n[0] : have + 1; // bytes the part at the front needs before it can be read
    }
  } finally { rd.cancel().catch(() => {}); }
}
(async () => { // one byte per chunk
  const m = cat(Uint8Array.of(1, 2, 7, 8), Uint8Array.of(3, 1, 9)), got = [];
  for await (const [t, p] of umpStream(new Response(new ReadableStream({ start(c) { for (let i = 0; i < m.length; i++) c.enqueue(m.subarray(i, i + 1)); c.close(); } })).body)) got.push(`${t}:${p.join()}`);
  console.assert(got.join(' ') === '1:7,8 3:9', 'youtube-sabr: umpStream');
})();
const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[x & 63]).join('');
const key = (u) => String.fromCharCode(...u);
const sleep = (ms, sig) => new Promise((ok, no) => { const t = setTimeout(ok, ms); sig?.addEventListener('abort', () => { clearTimeout(t); no(sig.reason); }, { once: true }); });

// Capture: the player's own SABR requests (hover previews on other pages send them too), keyed by the video's ustreamer config
// (body field 5), which the player response carries as well. Bounded, newest last.
const caps = new Map(), mine = new WeakSet(), nativeFetch = window.fetch;
const hook = function (input, init) { // fetch(Request) or fetch(url, { method, body })
  try {
    const rq = input instanceof Request, href = rq ? input.url : String(input);
    // read the body only for SABR posts; a stream body can be read only once, so it stays the page's
    const src = /^post$/i.test(init?.method || (rq ? input.method : '')) && href.includes('sabr=1') && !mine.has(input)
      && (init && 'body' in init ? init.body : rq ? input.clone() : null);
    if (src && !(src instanceof ReadableStream)) {
      const url = new URL(href, location.href), t = Date.now();
      ['cpn', 'cver', 'rn', 'alr'].forEach((k) => url.searchParams.delete(k));
      (src instanceof Request ? src : new Response(src)).arrayBuffer().then((buf) => {
        const m = pb(new Uint8Array(buf)), k = m[5] && key(m[5][0]);
        if (!k) return;
        caps.delete(k);
        caps.set(k, { url: url.href, po: m[19] && pb(m[19][0])[2]?.[0], t });
        if (caps.size > 8) caps.delete(caps.keys().next().value);
      }).catch(() => {});
    }
  } catch { /* the page's own request must never fail because of us */ }
  return nativeFetch.apply(this, arguments);
};
window.fetch = hook;
signal.addEventListener('abort', () => { if (window.fetch === hook) window.fetch = nativeFetch; });

const ustOf = (pr) => b64u(pr.playerConfig.mediaCommonConfig.mediaUstreamerRequestConfig.videoPlaybackUstreamerConfig);
// A captured URL stops working at its `expire` (unix seconds); an old one is passed over, so ready() makes the player send a fresh one.
const live = (c) => { const x = c && +new URL(c.url).searchParams.get('expire'); return c && (!x || x * 1000 > Date.now() + 60000) ? c : undefined; };
console.assert(!live({ url: 'https://x/?expire=1' }) && live({ url: `https://x/?expire=${Date.now() / 1000 + 3600}` }) && live({ url: 'https://x/' }), 'youtube-sabr: live');
const capOf = (pr) => live(caps.get(key(ustOf(pr))));

// The page's player response of the video being watched (its formats carry no url).
function player(short, id) {
  const p = document.querySelector(short ? '#shorts-player' : '#movie_player'), pr = p?.getPlayerResponse?.();
  if (!pr?.streamingData?.adaptiveFormats || pr.videoDetails?.videoId !== id) throw new Error('the player is still loading, try again in a moment');
  return [p, pr];
}

// Wait for the player's own SABR request for this video; if it has not made one, make it start.
async function ready(p, pr) {
  const until = async (ms) => { for (let t = 0; t < ms && !capOf(pr); t += 250) await sleep(250, signal); return !!capOf(pr); };
  if (await until(1500)) return;
  const st = p.getPlayerState?.();
  p.playVideo?.();
  const ok = await until(6000);
  if (st !== 1) p.pauseVideo?.();
  if (!ok) throw new Error('the player has not requested the video yet, press play once and try again');
}

function body(c) {
  const abr = cat(F.v(21, c.height), F.v(28, c.timeMs), F.v(34, 2), F.v(29, 0), F.v(36, 0), F.v(40, c.audioOnly ? 1 : 0), F.v(18, c.width), F.v(19, c.height));
  const ci = cat(F.s(1, c.hl), F.v(16, 1), F.s(17, c.client), F.s(18, 'Macintosh'), F.s(19, '10_15_7'));
  const sc = cat(F.b(1, ci), ...(c.po ? [F.b(2, c.po)] : []), ...(c.cookie ? [F.b(3, c.cookie)] : []),
    ...c.sent.map((x) => F.b(5, cat(F.v(1, x.type), F.b(2, x.value)))), ...c.unsent.map((t) => F.v(6, t)));
  return cat(F.b(1, abr), ...c.buffered.map((r) => F.b(3, r)), F.b(5, c.ustreamer), ...c.fmts.map((f) => F.b(/^video/.test(f.mimeType) ? 17 : 16, fmtId(f))), F.b(19, sc));
}

const PROT = 'YouTube would not give out this video without a proof-of-origin token';
// Download from..to seconds of fmts (a video and/or an audio format) -> Map itag -> { init, segs: [{ n, startMs, durMs, data }] }.
// Like a player that drains its buffer: the play head sits at the end of what is held, and the held ranges are reported back.
async function sabr({ pr, fmts, from, to, sig, tick }) {
  const cap = capOf(pr);
  if (!cap) throw new Error('the player has not requested this video yet');
  const ci = window.ytcfg.get('INNERTUBE_CONTEXT').client, ust = ustOf(pr), vid = fmts.find((f) => /^video/.test(f.mimeType));
  const fromMs = Math.round(from * 1000), toMs = Math.round(to * 1000), cpn = rnd(16);
  const out = new Map(fmts.map((f) => [f.itag, { init: null, segs: [] }]));
  const ctx = new Map(), active = new Set(); // SABR_CONTEXT_UPDATE values, and which of them the server wants echoed
  const end = (f) => { const s = out.get(f.itag).segs.at(-1); return s ? s.startMs + s.durMs : 0; };
  let url = new URL(cap.url), cookie = null, rn = 1, head = fromMs, seek = null, stall = 0, bytes = 0, fail = 0;
  for (;;) {
    const buffered = fmts.flatMap((f) => {
      const s = out.get(f.itag).segs;
      if (!s.length) return [];
      const st = s[0].startMs, du = end(f) - st;
      return [cat(F.b(1, fmtId(f)), F.v(2, st), F.v(3, du), F.v(4, s[0].n), F.v(5, s.at(-1).n), F.b(6, cat(F.v(1, st), F.v(2, du), F.v(3, 1000))))];
    });
    const sent = [], unsent = [];
    for (const [t, x] of ctx) (active.has(t) ? sent : unsent).push(x);
    const u = new URL(url);
    u.searchParams.set('cpn', cpn);
    u.searchParams.set('cver', ci.clientVersion);
    u.searchParams.set('rn', rn++);
    u.searchParams.set('alr', 'yes');
    const req = new Request(u, { method: 'POST', credentials: 'include', cache: 'no-store', signal: sig,
      body: body({ ustreamer: ust, fmts, timeMs: head - (buffered.length ? 1 : 0), buffered, cookie, po: cap.po, sent, unsent, audioOnly: !vid,
        client: ci.clientVersion, hl: ci.hl || 'en', width: vid?.width || 256, height: vid?.height || 144 }) });
    mine.add(req);
    let r;
    try { r = await window.fetch(req); } catch (e) { if (sig?.aborted || ++fail > 2) throw e; await sleep(500 * fail, sig); continue; } // a network blip: ask again
    if (r.status >= 500 && ++fail <= 2) { r.body?.cancel(); await sleep(500 * fail, sig); continue; }
    if (!r.ok) throw new Error(r.status === 403 ? 'YouTube refused the request (403), reload the page and try again' : `YouTube answered HTTP ${r.status}`);
    const hd = new Map();
    let fresh = 0, backoff = 0, prot = 0, redirected = false, sought = false;
    try {
      for await (const [t, p] of umpStream(r.body)) {
        if (t === 20) { // MEDIA_HEADER; protobuf leaves out a header id of 0
          const m = pb(p), fid = m[13] ? pb(m[13][0]) : {};
          hd.set(m[1]?.[0] ?? 0, { itag: m[3]?.[0] ?? fid[1]?.[0], init: !!m[8]?.[0], n: m[9]?.[0] ?? 0, startMs: m[11]?.[0] ?? 0, durMs: m[12]?.[0] ?? 0, chunks: [] });
        } else if (t === 21) { const [id, i] = uv(p, 0) || []; hd.get(id)?.chunks.push(p.subarray(i)); } // MEDIA: header id (UMP varint) + data
        else if (t === 22) { // MEDIA_END
          const h = hd.get(uv(p, 0)?.[0]), o = h && out.get(h.itag);
          if (!o) continue;
          const data = cat(...h.chunks);
          bytes += data.length;
          if (h.init) { if (!o.init) fresh++; o.init = data; } else if (!o.segs.some((s) => s.n === h.n)) { o.segs.push({ n: h.n, startMs: h.startMs, durMs: h.durMs, data }); o.segs.sort((a, b) => a.n - b.n); fresh++; }
          if (fmts.every((f) => out.get(f.itag).init && end(f) >= toMs)) break; // the rest of the answer is not needed
        } else if (t === 35) { const m = pb(p); if (m[7]) cookie = m[7][0]; backoff = m[4]?.[0] || 0; } // NEXT_REQUEST_POLICY
        else if (t === 43) { const m = pb(p); if (m[1]) { url = new URL(new TextDecoder().decode(m[1][0])); ['cpn', 'cver', 'rn', 'alr'].forEach((k) => url.searchParams.delete(k)); redirected = true; } } // SABR_REDIRECT
        else if (t === 44) { const m = pb(p); throw new Error(`YouTube refused the download (${m[1] ? new TextDecoder().decode(m[1][0]) : 'error'} ${m[2]?.[0] ?? ''})`); }
        else if (t === 46) throw new Error('YouTube asked for a fresh player response, reload the page and try again');
        else if (t === 45) { const m = pb(p); if (m[3]?.[0] === 10) { seek = Math.floor(((m[1]?.[0] || 0) * 1000) / (m[2]?.[0] || 1000)); sought = true; } } // SABR_SEEK to head
        else if (t === 57) { // SABR_CONTEXT_UPDATE: type, scope, value, send by default, write policy (2 = keep the existing one)
          const m = pb(p), type = m[1]?.[0], value = m[3]?.[0];
          if (type === undefined || !value?.length || (m[5]?.[0] === 2 && ctx.has(type))) continue;
          ctx.set(type, { type, value });
          if (m[4]?.[0]) active.add(type);
        } else if (t === 59) { // SABR_CONTEXT_SENDING_POLICY: start, stop, discard
          const m = pb(p);
          ints(m[1]).forEach((x) => active.add(x));
          ints(m[2]).forEach((x) => active.delete(x));
          ints(m[3]).forEach((x) => ctx.delete(x));
        } else if (t === 58) prot = pb(p)[1]?.[0] || 0; // STREAM_PROTECTION: 1 ok, 2 pending, 3 rejected
      }
    } catch (e) { if (sig?.aborted || e.name !== 'TypeError' || ++fail > 2) throw e; } // the connection dropped mid-answer: what arrived is kept, the next request asks for the rest
    if (prot === 3) throw new Error(cap.po ? `${PROT}, and refused the page's own` : `${PROT}, which this page did not give`);
    head = sought ? seek : Math.max(fromMs, Math.min(...fmts.map(end)));
    const have = fmts.every((f) => out.get(f.itag).init);
    tick?.(Math.min(1, ...fmts.map((f) => Math.max(0, end(f) - fromMs) / Math.max(1, toMs - fromMs))), bytes);
    if (have && fmts.every((f) => end(f) >= toMs)) return out;
    if (fresh || sought || redirected) stall = 0;
    else {
      if (have && fmts.every((f) => end(f) >= toMs - 1500)) return out; // lengthSeconds is rounded up: the stream ended a little earlier
      if (++stall < 3) { await sleep(Math.min(backoff || 500, 5000), sig); continue; }
      throw new Error(prot > 1 ? `${PROT}` : `YouTube stopped sending data at ${clock(Math.min(...fmts.map(end)) / 1000)}`);
    }
    if (backoff || stall) await sleep(Math.min(backoff || 500, 5000), sig);
  }
}

// One format's segments from several windows, in order and each once (a window's last answer runs on into the next window).
const joined = (os) => [...new Map(os.flatMap((o) => o.segs).map((s) => [s.n, s])).values()].sort((a, b) => a.n - b.n);
console.assert(joined([{ segs: [{ n: 1 }, { n: 2 }] }, { segs: [{ n: 3 }, { n: 2 }] }]).map((s) => s.n).join() === '1,2,3', 'youtube-sabr: joined');

async function run(title, pr, fmts, from, to, filename, size) {
  const ctl = new AbortController(), sig = ctl.signal;
  const stop = () => ctl.abort();
  signal.addEventListener('abort', stop);
  job = { ctl, pct: 0, title, got: 0, total: size };
  paint();
  try {
    // SABR is one round trip after another, so a long part goes as up to 4 sessions side by side, one per window of at least 60 s.
    // Windows meet with at most one segment fetched twice: each stops reading as soon as it has reached its end.
    const n = Math.min(4, Math.ceil((to - from) / 60)), w = (to - from) / n, fr = Array(n).fill(0), by = Array(n).fill(0);
    const got = await Promise.all(fr.map((_, k) => sabr({ pr, fmts, from: from + k * w, to: k === n - 1 ? to : from + (k + 1) * w, sig,
      tick: (frac, bytes) => {
        fr[k] = frac;
        by[k] = bytes;
        job.pct = Math.floor((fr.reduce((s, x) => s + x) / n) * 100);
        job.got = by.reduce((s, x) => s + x);
        job.total = Math.max(size, job.got);
        paint();
      } })));
    const files = fmts.map((f) => { const os = got.map((g) => g.get(f.itag)); return cat(os[0].init, ...joined(os).map((s) => s.data)); });
    const blob = new Blob(mux(files, from, to), { type: files.length > 1 ? 'video/mp4' : 'audio/mp4' });
    const a = el('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) {
    if (e.name !== 'AbortError') { console.error('[youtube-sabr]', e); toast(`Download failed: ${e.message}`); }
  } finally {
    ctl.abort(); // a failed window stops the others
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
// The fetch hook above is live from document-start; the page's elements only exist later.
const mo = new MutationObserver(ensure); // returns at once while the right button is in place
const mount = () => {
  ensure();
  mo.observe(document.querySelector('ytd-app') || document.body, { childList: true, subtree: true });
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true, signal });
else mount();
document.addEventListener('yt-navigate-start', () => dlg?.dataset.view === 'form' && dlg.close(), { signal });
signal.addEventListener('abort', () => { mo.disconnect(); wrap?.remove(); dlg?.remove(); css.remove(); });
