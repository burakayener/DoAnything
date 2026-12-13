# YouTube examples

| Script | What it does |
| --- | --- |
| `youtube-classic-font.user.js` | Brings back Roboto in place of YouTube's "YouTube Marquee" font for titles and headings. |
| `youtube-download.user.js` | Download button next to Share (and on Shorts): save the whole video or a part of it as MP4, or audio as M4A. Gets the media as the VISIONOS client. |
| `youtube-sabr.user.js` | The same downloader and the same UI, but gets the media through YouTube's own SABR streaming protocol, from inside the page. |

Install one with `da write <id> <file>`. Run only one of the two downloaders at a time: both add a Download button.

## Two ways to get the media

**`youtube-download` (VISIONOS).** The script asks YouTube's player API (`/youtubei/v1/player`) for the video as the Apple Vision Pro app. That client still gets plain googlevideo URLs that need no PO token. It then reads each format's index (sidx) and fetches only the byte ranges of the chosen part, 4 requests at a time.

- Works on any video page without the player having played anything.
- Breaks when YouTube starts requiring a PO token from VISIONOS too. The fix is to switch to another token-free client (yt-dlp's `INNERTUBE_CLIENTS` list shows which ones are). On 2026-12-13 IOS got 403 past the start of a file, and WEB, MWEB and TVHTML5 got no formats at all.

**`youtube-sabr` (SABR).** The web player itself gets no URLs. Its formats come without `url` or `signatureCipher`, and media arrives through SABR: a protobuf POST to `serverAbrStreamingUrl` answered in YouTube's UMP framing. The script hooks `fetch` at document-start to pick up the stream URL from the player's own first SABR request. That URL carries the player-transformed `n`; the raw URL from the player response gets a 403. The script then speaks SABR itself (protobuf, UMP, playback cookie) and hands the fMP4 segments to the same `mux()`.

- No spoofed client: these are the web player's own formats and URL.
- Needs the player to have sent at least one SABR request for the video (it does as soon as a visible video loads).
- On 2026-12-13 SABR answered without a PO token, with or without cookies (stream protection status 1). If YouTube enforces the token, the player's own token, which sits in its request body, would have to be added. That path is written but has not run against a real response, and neither have the handlers for SABR errors, redirects, seeks and context updates.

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
- **Long parts: VISIONOS is faster.** It fetches 4 byte ranges in parallel. SABR is one request after another, and each answer has to arrive before the next can be asked (the playback cookie and buffered ranges), so 6 minutes took 21 round trips.
- **SABR fetches more than asked.** The server sends whole segments and keeps going past the end: for 60 s at 1080p it delivered 81 s of video and 90 s of audio, about 20 % more bytes. The total for the whole video is identical.
- The large sharp preview frame in the part picker shows the same pattern: SABR 0.4 to 0.8 s for a new position and 50 ms for one already fetched. VISIONOS took 0.1 to 0.8 s and 15 to 40 ms, with the 4-way parallel ranges (0.9 to 2.5 s with a plain `<video src>`).

These are single-session numbers on one connection; googlevideo's speed varies by node and time. A server near the user and a short part favour SABR; a long, high-resolution part favours VISIONOS.
