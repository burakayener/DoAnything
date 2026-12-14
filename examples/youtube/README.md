# YouTube examples

| Script | What it does |
| --- | --- |
| `youtube-classic-font.user.js` | Brings back Roboto in place of YouTube's "YouTube Marquee" font for titles and headings. |
| `youtube-download.user.js` | Download button next to Share (and on Shorts): save the whole video or a part of it as MP4, or audio as M4A. Gets the media as the VISIONOS client. |
| `youtube-sabr.user.js` | The same downloader and the same UI, but gets the media through YouTube's own SABR streaming protocol, from inside the page. |

Install one with `da write <id> <file>`. Both downloaders are split into files under `lib/youtube/` (`@require lib/...`), so copy those first: `cp -R lib/youtube ~/.doanything/lib/`. They share the page side (`style.css`, `ui.js`) and the MP4 writer (`mp4.js`); only the media source differs: `visionos.js` or `sabr.js`. Run only one of the two downloaders at a time: both add a Download button. On a live stream or one not started yet there is no button: there is no end to fetch up to.

## Reading the code

Start with `lib/youtube/ui.js`: it is the part you see, and its first lines list what the media file (`sabr.js` or `visionos.js`) has to provide. Each file opens with a comment that explains, in plain words, the protocol or the file format it deals with.

| File | What it holds |
| --- | --- |
| `youtube-sabr.user.js`, `youtube-download.user.js` | The script header (which files to load), then `mount()` (ui.js) |
| `lib/youtube/style.css` | The look, in YouTube's own colours; DoAnything adds a `@require`d `.css` file as a `<style>` |
| `lib/youtube/ui.js` | The Download button, the dialog, and the part picker with its storyboard frames |
| `lib/youtube/sabr.js` | The media through SABR: the fetch hook, protobuf and UMP, the request rounds |
| `lib/youtube/visionos.js` | The media through the VISIONOS client: the player API and byte ranges |
| `lib/youtube/mp4.js` | Joining the downloaded pieces into one MP4, cut to the chosen part |

What happens on a click:

1. `open()` (ui.js) calls `load()` for the player response: the title, the length, the list of formats and the storyboard.
2. It picks one audio format and the best video per resolution, and shows the dialog. Moving a handle calls `preview()` for a sharp frame.
3. Download calls `run()`. It fetches only the part (SABR: request rounds; VISIONOS: the byte ranges the index names) and shows the progress on the button's ring.
4. `mux()` (mp4.js) turns the fragmented pieces into one plain MP4 cut to the part, and the browser saves it.

Words the code uses:

- **format, itag**: one encoding of the video, numbered: itag 137 is 1080p H.264, itag 140 is AAC audio. YouTube keeps video and audio in separate files; the script fetches one of each and joins them.
- **player response**: the JSON YouTube's player gets for a video: title, length, formats, storyboard spec.
- **storyboard**: the JPEG grids of small frames the seek bar shows on hover. The film strip comes from them; the large frame shows one only until its first real frame lands (a storyboard frame is up to one interval before the handle's time).
- **SABR, UMP**: the web player's streaming protocol (one protobuf request per round) and the framing of its answers.
- **PO token**: a proof-of-origin token YouTube can require as proof that a request comes from a real player.
- **fMP4, init segment, segment**: fragmented MP4, the form YouTube streams in: a setup part, then pieces of a few seconds each.
- **sidx**: the index at the start of a fragmented file: which byte range holds which seconds.
- **mux**: putting the video and audio pieces into one file.

## Two ways to get the media

**`youtube-download` (VISIONOS).** The script asks YouTube's player API (`/youtubei/v1/player`) for the video as the Apple Vision Pro app. That client still gets plain googlevideo URLs that need no PO token. It then reads each format's index (sidx) and fetches only the byte ranges of the chosen part, 4 requests at a time.

- Works on any video page without the player having played anything.
- Breaks when YouTube starts requiring a PO token from VISIONOS too. The fix is to switch to another token-free client (yt-dlp's `INNERTUBE_CLIENTS` list shows which ones are). On 2026-12-13 IOS got 403 past the start of a file, and WEB, MWEB and TVHTML5 got no formats at all.

**`youtube-sabr` (SABR).** The web player itself gets no URLs. Its formats come without `url` or `signatureCipher`, and media arrives through SABR: a protobuf POST to `serverAbrStreamingUrl` answered in YouTube's UMP framing. The script hooks `fetch` at document-start to pick up the stream URL from the player's own first SABR request. That URL carries the player-transformed `n`; the raw URL from the player response gets a 403. The script then speaks SABR itself (protobuf, UMP, playback cookie) and hands the fMP4 segments to the same `mux()`.

- No spoofed client: these are the web player's own formats and URL.
- Gets members-only videos too (seen on 2026-12-14, signed in as a member): the stream is the one the page's own player gets for that account.
- Needs the player to have sent at least one SABR request for the video (it does as soon as a visible video loads).
- On 2026-12-13 SABR answered without a PO token, with or without cookies (stream protection status 1). The script sends the player's own token, taken from its request body, with every request (on 2026-12-13 it was 10 bytes). Whether that is enough once YouTube enforces the token has not been seen, and the handlers for SABR errors, redirects, seeks and context updates have not run against a real response either.

## Performance

Measured on 2026-12-13 on a MacBook (arm64, Chrome 159, signed in), in one background tab, on one video (`6CB9OrGZ7-c`, 6:21), two rounds each. Each run fetched the media bytes only, without muxing or saving, and the two methods ran back to back with nothing else downloading. Times are wall clock in ms. The VISIONOS times include its player API call (120 to 250 ms). The SABR times come from the prototype engine that `youtube-sabr` is built on.

| Case | VISIONOS | SABR | Bytes fetched (VISIONOS / SABR) |
| --- | --- | --- | --- |
| 144p + audio, 60 to 70 s | 464, 371 | **97, 87** (1 request) | 0.46 / 0.67 MB |
| 144p + audio, whole video (0 to 381 s) | **1027, 827** | 1645, 1453 (21 requests) | 10.05 / 10.05 MB |
| 1080p AV1 (itag 399) + audio, 120 to 180 s | **990, 983** | 1143, 1166 (4 requests) | 12.56 / 15.33 MB |

Time to first media byte: VISIONOS 150 to 310 ms (the player API call plus the index request), SABR 75 to 100 ms at 144p and 250 to 300 ms at 1080p.

What the numbers say:

- **Short parts: SABR is about 4 times faster.** One SABR request returns both formats' init segments and roughly the first 10 to 20 s of media. VISIONOS first needs the player API call, then the index, then the data.
- **Long parts: VISIONOS is faster.** It fetches 4 byte ranges in parallel. SABR is one request after another, and each answer has to arrive before the next can be asked (the playback cookie and buffered ranges), so 6 minutes took 21 round trips. The script therefore splits a part longer than 60 s into up to 4 windows fetched side by side. On 2026-12-13 that took the whole video at 144p from 1473 to 848 ms (same file, byte for byte); 4 minutes at 1080p stayed at 3.5 s, where the connection itself was the limit.
- **SABR fetches more than asked.** The server sends whole segments and keeps going past the end: for 60 s at 1080p it delivered 81 s of video and 90 s of audio, about 20 % more bytes. The total for the whole video is identical.
- **Streaming and cancelling (2026-12-13).** The script reads the answer as it arrives and cancels it once every format reaches the end of the part. Bytes read by the script, before / after (same output file, byte for byte): 144p + audio 60 to 70 s 0.71 / 0.56 MB, whole video 11.70 / 11.36 MB, 1080p 120 to 180 s 16.09 / 13.20 MB (time 1171, 1094 / 978, 976 ms; the file is 12.26 MB), 1080p 0 to 240 s 59.2 / 52.2 MB (time 4082, 3480 / 3737, 3210 ms). The sharp preview frame fetches one segment now: 2.3 MB and 170 to 560 ms became 0.6 MB and 60 to 115 ms.
- Merging is not the bottleneck: joining the segments and `mux()` took 5 to 56 ms for the whole video at 144p (under 7 % of the run) and about 25 ms for 4 minutes at 1080p (under 1 %), so WebAssembly would gain nothing there.
- A network error or HTTP 5xx is retried up to twice per window (0.5 s, then 1 s apart), and so is a connection that drops in the middle of an answer: what already arrived is kept and the next request asks for the rest. Both were checked by injecting failures; the file came out identical. A captured stream URL older than its `expire` (6 hours) is passed over, so the player is made to send a fresh one.
- **VISIONOS retries (2026-12-14).** Each 10 MB piece is asked again twice (0.5 s, then 1 s later) after a network error, a connection that drops mid-answer, HTTP 5xx or 429, or a short read; a 403 fails at once. Checked by injecting each kind into a whole-video download at 360p: the file came out byte for byte the same as a clean one and passed the integrity check. A failure that stays ends the download after the third try, and Cancel during the wait stops it at once.
- The large sharp preview frame in the part picker shows the same pattern: SABR 0.4 to 0.8 s for a new position and 50 ms for one already fetched. VISIONOS took 0.1 to 0.8 s and 15 to 40 ms, with the 4-way parallel ranges (0.9 to 2.5 s with a plain `<video src>`).
- **Preview frame (2026-12-14).** A new position now takes 60 to 250 ms with SABR (75 to 145 ms with VISIONOS), almost all of it the one segment of 250 to 530 kB: 30 to 60 ms until the answer starts, then the segment itself (googlevideo starts each answer slowly). Appending and seeking take 5 to 30 ms. Two changes: letting go of a handle drops a fetch still running for a place more than a segment away, so the frame waits for one fetch, not up to two (release to sharp frame over 3 rounds of 8 drags: median 90 → 20 ms, worst 440 → 190 ms); and SABR showed the stale frame after a 3 s wait when the End handle sat in the last second of the video, and now fetches the last segment (165 ms). A 480p AV1 preview (26 % fewer bytes than H.264) was no faster: the wait is the answer's start, not its size.
- **Sharper preview, honest progress (2026-12-14).** The preview stream now follows the frame's size in device pixels (720p30 for the 672 px frame on a 2x screen, at least 480p, at most 1080p) instead of a fixed 480p. One position of it, over 10 positions in VISIONOS: Big Buck Bunny 480p 372 kB / 69 ms, 720p 1536 kB / 168 ms (median); a 30 fps talk 338 kB / 52 ms, 443 kB / 90 ms. The SABR note under the bar said 91 %, 118 MB of 132 MB and the file was 121 MB: the percent was time covered, the MB counted segments past the part's end, and the total stayed the estimate. Now the MB count only what the file keeps, the total moves from the estimate to what the bytes so far say, and the percent is the MB of that total (1080p60 0 to 300 s: 52 %, 64 of 122 MB … 94 %, 122 of 129 MB; file 121 MB). VISIONOS already counted only the part's bytes against its index size (87 %, 107 of 122 MB; file 121 MB).
- **Real frames only (2026-12-14).** The large frame showed the storyboard image first, then the sharp frame, and they were different moments: a storyboard frame is the one at or before the last whole interval (2 s or more). Now a moved handle dims the last real frame until the one for its time lands; the storyboard stands in only until the first real frame (at 0:00 they match) or when the preview stream fails. VISIONOS fetches the two segments a target near a segment's end needs at once, not one after the other.

- **Integrity (2026-12-14).** Each file was compared with ffmpeg against the format's whole original file from googlevideo: every packet byte for byte and in order, the frames shown from the start of the part on (the original decoded from the same point), the end, the duration, and a full decode without errors. On `6CB9OrGZ7-c` (144p H.264, 360p, 720p AV1 and audio; parts 0 to end, 61 to 130, 100 to 300, 120 to 180, 290 to end, 330 to end) and `aqz-KE-bpKQ` (1080p60 and 720p60 H.264, audio) VISIONOS passed everything; SABR, in a signed-out test Chrome, only got parts from 0 (YouTube refused its token after that, the page's own player too), and those came out byte for byte the same as VISIONOS's. The check found one bug: the cut at the end went by decode time, which with B-frames left out the last frame shown before the end. `mux()` now refuses a stream with a gap or an overlap between fragments instead of squeezing it out of the timeline.

These are single-session numbers on one connection; googlevideo's speed varies by node and time. A server near the user and a short part favour SABR; a long, high-resolution part favours VISIONOS.
