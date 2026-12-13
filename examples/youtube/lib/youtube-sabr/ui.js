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
    run(title, pr, pick.fmts, r[0], r[1], name, pick.fmts.reduce((s, f) => s + +f.contentLength, 0) * ((r[1] - r[0]) / len));
  });
  mode(!def);
  d.showModal();
  (def ? res : ab).focus();
}
