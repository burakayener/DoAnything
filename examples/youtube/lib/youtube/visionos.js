// The media through the VISIONOS client: the player API's plain googlevideo URLs, fetched by byte range.
// load() asks YouTube's player API for the video as the Apple Vision Pro app, which still gets plain file URLs and needs no
// PO token. Each format is one fragmented MP4 file: the init segment (codec setup, bytes 0..initRange.end), the sidx index
// (indexRange: which byte range holds which seconds), then the media segments. run() reads the index, fetches only the
// segments covering from..to (10 MB pieces, 4 at a time) and hands them to mux() (mp4.js). preview() does the same for the
// one segment under the part picker's handle.

// shortcut: YouTube keeps changing which clients need a PO token; VISIONOS needs none as of 2026-12.
// When downloads start 403-ing after ~1 minute, take a token-free client from yt-dlp's INNERTUBE_CLIENTS.
const CLIENT = { clientName: 'VISIONOS', clientVersion: '1.02', deviceMake: 'Apple', deviceModel: 'RealityDevice17,1', osName: 'visionOS', osVersion: '26.5.23O471' };
const CHUNK = 10 << 20;

// SABR's formats have no url; these must have one, and the init and index ranges
const usable = (f) => f.url && f.indexRange && f.initRange;

// The large frame, sharp: a ~480p picture-only stream fed through MediaSource (as YouTube's own players do) and only ever seeked.
// Just the segment under the handle is fetched, in one request: get() follows googlevideo's redirect once, then asks that node
// directly. Fetched segments stay buffered, so going back is instant. During a fetch only the newest wanted time is kept,
// so a drag never queues requests up.
function preview(vp, pr, f, len, d) { // pr: unused here, sabr.js needs it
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
  // want: the newest time asked for; busy: a fetch is running (it picks `want` up when done); have: segments already appended
  return async (t) => {
    want = t;
    if (busy || dead) return;
    busy = true;
    try {
      await ready;
      while (want !== null) {
        const x = want;
        want = null;
        // the segment holding x, or the last one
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

// The video as the VISIONOS client sees it: its formats carry plain googlevideo URLs.
async function load(short, videoId) {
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

async function run(title, pr, fmts, from, to, filename) { // pr and the size estimate: unused, the index gives the exact size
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
