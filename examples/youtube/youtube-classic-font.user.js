// ==UserScript==
// @name        YouTube classic font
// @description Brings back Roboto in place of YouTube's new "YouTube Marquee" font for titles and headings
// @match       https://www.youtube.com/*
// @run-at      document-start
// ==/UserScript==
// YouTube's CSS says "YouTube Marquee", Roboto: dropping Marquee from the font link makes every rule fall back to Roboto.
const SEL = 'link[href*="fonts.googleapis.com"][href*="YouTube+Marquee"]';
const changed = new Map();
const fix = () => document.querySelectorAll(SEL).forEach((l) => {
  const old = l.getAttribute('href');
  changed.set(l, old);
  l.setAttribute('href', old.replace(/&family=YouTube\+Marquee[^&]*/, ''));
});
fix();
const mo = new MutationObserver(fix);
mo.observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', () => { fix(); mo.disconnect(); }, { once: true, signal });
signal.addEventListener('abort', () => { mo.disconnect(); changed.forEach((h, l) => l.setAttribute('href', h)); });
