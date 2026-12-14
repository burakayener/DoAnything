// ---------- MP4 ----------
// An MP4 file is a row of boxes: a 4-byte size, a 4-letter type, then the contents, which for some types are more boxes.
// YouTube sends fragmented MP4: an init part (ftyp + moov: the track and codec setup, but no sample list), then moof + mdat
// pairs, each moof listing the samples (video frames or audio packets) in the mdat after it. mux() turns one such stream per
// track (as a list of byte parts: the init first, the fragments after it, in order) into one plain MP4: ftyp, a moov listing every sample of every track, then a single mdat with all the bytes.
// Boxes used: mvhd / tkhd / mdhd the movie / track / media headers (duration, timescale, track id); trak a track; mdia, minf,
// stbl media info and sample tables: stsd codec setup, stts durations, ctts display offsets (B-frames), stss keyframes, stsc
// samples per chunk, stsz sizes, co64 chunk offsets; edts / elst the edit list (which stretch of the media plays); sidx the
// segment index; moof / traf / tfhd / tfdt / trun one fragment's samples. Times are in timescale ticks per second (e.g. 48000
// for 48 kHz audio). "Full" boxes start with a version byte and 3 flag bytes; version 1 has 64-bit times, which moves the
// fields after them, hence the `? 28 : 20` style offsets below.
// u32 / w32: read / write a big-endian 32-bit number; rN / wN: 32 or 64 bits (wide); scaleOf: a header's timescale.
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const w32 = (b, o, x) => { b[o] = x >>> 24; b[o + 1] = (x >>> 16) & 255; b[o + 2] = (x >>> 8) & 255; b[o + 3] = x & 255; };
const rN = (b, o, wide) => (wide ? u32(b, o) * 2 ** 32 + u32(b, o + 4) : u32(b, o));
const wN = (b, o, wide, x) => (wide ? (w32(b, o, Math.floor(x / 2 ** 32)), w32(b, o + 4, x % 2 ** 32)) : w32(b, o, x));
const scaleOf = (b, x) => u32(b, x.o + (b[x.o + 8] ? 28 : 20)); // mvhd/mdhd timescale
// The boxes in b from s to e: [{ t: type, o: offset, n: size }]. A size of 1 means a 64-bit size follows; 0 means up to e.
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
// kid: the first child box of a type; path: kid after kid (moov > trak > mdia ...); sub: a box's bytes; wrapBox: a new box around parts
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

// sidx: version + flags, reference id, timescale, then (32 or 64 bit) the earliest time and the first offset, 2 reserved bytes,
// the entry count, and one 12-byte entry per segment: its size (low 31 bits), its duration, and keyframe (SAP) flags.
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

// Every sample of a fragmented single-track MP4 given as parts (moov in the first): { dts, dur, size, b (its part), pos (byte
// offset in b), sync, cto }. The parts stay as they are: joining them first would hold the whole stream in memory twice.
function samples(parts) {
  let b = parts[0], o; // b: the part being read (the moov is in the first)
  const moov = boxes(b).find((x) => x.t === 'moov');
  if (!moov) throw new Error('no moov');
  const trak = kid(b, moov, 'trak'), mdhd = path(b, trak, 'mdia', 'mdhd'), trex = path(b, moov, 'mvex', 'trex'), scale = scaleOf(b, mdhd);
  const old = path(b, trak, 'edts', 'elst'); // its media_time is the composition offset (B-frame delay)
  let lead = old ? (b[old.o + 8] ? rN(b, old.o + 24, true) : u32(b, old.o + 20) | 0) : 0;
  if (!(lead >= 0 && lead < 2 ** 40)) lead = 0;
  const [tDur, tSize, tFlags] = [20, 24, 28].map((x) => u32(b, trex.o + x)); // trex's defaults, read from the first part
  const s = [];
  const rd = () => { o += 4; return u32(b, o - 4); };
  // Per fragment: tfhd gives defaults (flags: 1 base offset, 2 sample description, 8 / 0x10 / 0x20 default duration / size /
  // flags, otherwise trex's), tfdt the start time, trun the samples (flags: 1 data offset, 4 the first sample's flags,
  // 0x100 / 0x200 / 0x400 / 0x800 each sample's duration / size / flags / display offset). Sample flag 0x10000: not a keyframe.
  for (const part of parts) for (const m of boxes((b = part)).filter((x) => x.t === 'moof')) {
    for (const traf of boxes(b, m.o + 8, m.o + m.n).filter((x) => x.t === 'traf')) {
      const tfhd = kid(b, traf, 'tfhd'), tfdt = kid(b, traf, 'tfdt'), tf = u32(b, tfhd.o + 8) & 0xffffff;
      o = tfhd.o + 16;
      let base = m.o;
      if (tf & 1) { base = rN(b, o, true); o += 8; }
      if (tf & 2) o += 4;
      const dDur = tf & 8 ? rd() : tDur, dSize = tf & 0x10 ? rd() : tSize, dFlags = tf & 0x20 ? rd() : tFlags;
      let dts = rN(b, tfdt.o + 12, b[tfdt.o + 8] === 1), pos = base;
      // a fragment must start where the last one ended: the sample tables keep only durations, so a hole would shift
      // everything after it (and that track out of sync with the other) without a sound
      const prev = s.at(-1);
      if (prev && prev.dts + prev.dur !== dts) throw new Error(`the media has a ${dts > prev.dts + prev.dur ? 'gap' : 'overlap'} at ${clock((prev.dts + prev.dur) / scale)}`);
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
          s.push({ dts, dur, size, b, pos, sync: !(flags & 0x10000), cto });
          dts += dur;
          pos += size;
        }
      }
    }
  }
  if (!s.length) throw new Error('no samples');
  return { b: parts[0], moov, trak, mdhd, scale, lead, s };
}

// fullBox: a version 0 or 1 box of 32-bit words; runs: [a, a, b] -> [[2, a], [1, b]], the run-length form stts and ctts use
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
function mux(tracks, from, to) {
  const ts = tracks.map(samples), v = ts[0], mvhd = kid(v.b, v.moov, 'mvhd'), M = scaleOf(v.b, mvhd);
  to = Math.min(to, Math.max(...ts.map((t) => (t.s.at(-1).dts + t.s.at(-1).dur) / t.scale))); // lengthSeconds is rounded
  const D = Math.round((to - from) * M);
  // Per track: the samples from..to (video from the keyframe before `from`), grouped into chunks, then a new trak whose
  // sample tables list them and whose edit list starts playback at exactly `from`.
  const traks = ts.map((t, id) => {
    // Cut by when a sample shows (pt), not when it is decoded (dts): with B-frames the two differ, and a dts cut drops the
    // last frames shown before `to`. Samples after the last one shown before `to` go; earlier ones stay (later ones need them).
    const a = Math.round(from * t.scale), e = Math.round(to * t.scale), pt = (x) => x.dts + x.cto - t.lead;
    let k = t.s.findIndex((x) => pt(x) + x.dur > a);
    if (k < 0) throw new Error('nothing in that range');
    while (k > 0 && !t.s[k].sync) k--;
    let j = t.s.length;
    while (j > k + 1 && pt(t.s[j - 1]) >= e) j--;
    const s = t.s.slice(k, j), b = t.b;
    t.chunks = []; // runs of samples that sit back to back in one part
    for (const x of s) {
      const c = t.chunks.at(-1);
      if (c && c.b === x.b && c.end === x.pos) { c.n++; c.end += x.size; } else t.chunks.push({ b: x.b, pos: x.pos, end: x.pos + x.size, n: 1, t: x.dts / t.scale });
    }
    const ctts = s.some((x) => x.cto) && runs(s.map((x) => x.cto)), stts = runs(s.map((x) => x.dur));
    const stss = s.some((x) => !x.sync) && s.flatMap((x, i) => (x.sync ? [i + 1] : []));
    const stsc = [];
    t.chunks.forEach((c, i) => { if (stsc.at(-1)?.[1] !== c.n) stsc.push([i + 1, c.n, 1]); });
    t.co64 = fullBox('co64', 0, [t.chunks.length, ...t.chunks.flatMap(() => [0, 0])]); // offsets filled in once moov's size is known
    const stbl = wrapBox('stbl', [
      sub(b, path(b, t.trak, 'mdia', 'minf', 'stbl', 'stsd')),
      fullBox('stts', 0, [stts.length, ...stts.flat()]),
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
  // The file: ftyp, moov, then one mdat with every chunk in time order. The chunk offsets depend on moov's size, so co64 was
  // written with zeros and is filled in now that moov is built.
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
