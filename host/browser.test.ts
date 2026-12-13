import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createFrameDecoder, encodeFrame } from '../shared/framing.ts';
import * as store from './store.ts';

const here = import.meta.dirname;

test('hostBrowser: chrome unless gecko, zen/firefox from the parent name', () => {
  const c = (s: string) => () => s;
  assert.equal(store.hostBrowser({}, c('zen')), 'chrome');
  assert.equal(store.hostBrowser({ DOANYTHING_BROWSER: 'gecko' }, c('/Applications/Zen.app/Contents/MacOS/zen\n')), 'zen');
  assert.equal(store.hostBrowser({ DOANYTHING_BROWSER: 'gecko' }, c('firefox')), 'firefox');
  assert.equal(store.hostBrowser({ DOANYTHING_BROWSER: 'gecko' }, c('librewolf')), 'firefox');
  assert.equal(store.hostBrowser({ DOANYTHING_BROWSER: 'gecko' }, () => { throw new Error('no ps'); }), 'firefox');
  assert.equal(store.hostBrowser({ DOANYTHING_BROWSER: 'gecko' }, c('zen-bin')), 'zen');
});

test('hostApp: the Firefox flavour picks its own BiDi port', () => {
  const g = { DOANYTHING_BROWSER: 'gecko' };
  const c = (s: string) => () => s;
  assert.equal(store.hostApp(g, c('/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox')), 'firefox-developer-edition');
  assert.equal(store.hostApp(g, c('/Applications/Firefox Nightly.app/Contents/MacOS/firefox')), 'nightly');
  assert.equal(store.hostApp(g, c('/Applications/Firefox.app/Contents/MacOS/firefox')), 'firefox');
  assert.equal(store.hostApp(g, c('firefox-nightly')), 'nightly');
  assert.equal(store.hostBrowser(g, c('/Applications/Firefox Nightly.app/Contents/MacOS/firefox')), 'firefox');
});

test('sockPath names', () => {
  process.env.DOANYTHING_HOME = '/h';
  assert.equal(store.sockPath(), '/h/da.sock');
  assert.equal(store.sockPath('zen'), '/h/da-zen.sock');
  assert.equal(store.sockPath('firefox'), '/h/da-firefox.sock');
});

// A gecko host must never fall back to a default BiDi port (9333-9346): the user's real Zen may listen there.
async function closedPort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise((r) => srv.close(r));
  return port;
}
async function geckoHome(): Promise<string> {
  const home = fs.mkdtempSync('/tmp/da-');
  const port = await closedPort();
  fs.writeFileSync(path.join(home, 'gecko.json'), JSON.stringify({ firefox: { bin: '', profileRoot: '', port }, zen: { bin: '', profileRoot: '', port } }));
  assert.ok(port < 9333 || port > 9346);
  return home;
}

function da(home: string, args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const p = spawn(process.execPath, [path.join(here, 'da.ts'), ...args], { env: { ...process.env, DOANYTHING_HOME: home, ...env } });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

// A fake host that answers every request with its own name.
function fake(home: string, name: store.Browser): Promise<net.Server> {
  const srv = net.createServer((s) =>
    s.on('data', (d) => s.write(JSON.stringify({ id: JSON.parse(String(d)).id, ok: true, result: [{ id: 1, url: name, title: name }] }) + '\n')),
  );
  return new Promise((r) => srv.listen(path.join(home, name === 'chrome' ? 'da.sock' : `da-${name}.sock`), () => r(srv)));
}

test('da picks the browser that is connected', async () => {
  const home = fs.mkdtempSync('/tmp/da-');
  const none = await da(home, ['tabs']);
  assert.equal(none.code, 1);
  assert.match(none.err, /DoAnything is not connected to a browser: run "da doctor"/);
  assert.match((await da(home, ['tabs', '--browser', 'zen'])).err, /not connected to zen: run "da doctor"/);
  assert.equal((await da(home, ['ls'])).code, 0); // script commands need no browser

  const zen = await fake(home, 'zen');
  assert.equal((await da(home, ['tabs'])).out, '1\tzen\tzen\n');
  const chrome = await fake(home, 'chrome');
  const two = await da(home, ['tabs']);
  assert.match(two.err, /several browsers are connected \(chrome, zen\): pass --browser <name>/);
  assert.equal((await da(home, ['--browser', 'chrome', 'tabs'])).out, '1\tchrome\tchrome\n');
  assert.equal((await da(home, ['tabs'], { DA_BROWSER: 'zen' })).out, '1\tzen\tzen\n');
  assert.equal((await da(home, ['tabs', '--browser', 'zen'])).out, '1\tzen\tzen\n');
  zen.close();
  chrome.close();
  fs.rmSync(home, { recursive: true, force: true });
});

test('a gecko host listens on its own socket and removes only that', async () => {
  const home = await geckoHome();
  const other = path.join(home, 'da.sock');
  fs.writeFileSync(other, '');
  const h = spawn(process.execPath, [path.join(here, 'host.ts')], { env: { ...process.env, DOANYTHING_HOME: home, DOANYTHING_BROWSER: 'gecko' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const exited = new Promise((r) => h.on('exit', r));
  for (let i = 0; i < 50 && !fs.existsSync(path.join(home, 'da-firefox.sock')); i++) await new Promise((r) => setTimeout(r, 50)); // parent is node, so firefox
  assert.ok(fs.existsSync(path.join(home, 'da-firefox.sock')));
  h.stdin!.end();
  await exited;
  assert.ok(!fs.existsSync(path.join(home, 'da-firefox.sock')));
  assert.ok(fs.existsSync(other));
  fs.rmSync(home, { recursive: true, force: true });
});

test('a gecko host locates devtools ops through the extension, forwards the rest', async () => {
  const home = await geckoHome();
  const h = spawn(process.execPath, [path.join(here, 'host.ts')], { env: { ...process.env, DOANYTHING_HOME: home, DOANYTHING_BROWSER: 'gecko', DOANYTHING_TIMEOUT_MS: '2000' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const frames: any[] = [];
  const dec = createFrameDecoder((m) => frames.push(m));
  h.stdout!.on('data', (d) => dec.push(d));
  const frame = async (op: string) => {
    for (let i = 0; i < 100; i++) {
      const f = frames.find((m) => m.op === op);
      if (f) return f;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error(`no ${op} frame`);
  };
  for (let i = 0; i < 50 && !fs.existsSync(path.join(home, 'da-firefox.sock')); i++) await new Promise((r) => setTimeout(r, 50));
  const net = da(home, ['net', 'a.com', '--browser', 'firefox']);
  const loc = await frame('locate'); // no BiDi is touched: the locate failure ends the request
  assert.equal(loc.tab, 'a.com');
  h.stdin!.write(encodeFrame({ id: loc.id, ok: false, error: 'no tab matches "a.com"' }));
  const r = await net;
  assert.equal(r.code, 1);
  assert.match(r.err, /no tab matches "a.com"/);
  const tabs = da(home, ['tabs', '--browser', 'firefox']);
  const t = await frame('tabs');
  h.stdin!.write(encodeFrame({ id: t.id, ok: true, result: [{ id: 1, url: 'u', title: 't' }] }));
  assert.equal((await tabs).out, '1\tu\tt\n');
  h.stdin!.end();
  await new Promise((r) => h.on('exit', r));
  fs.rmSync(home, { recursive: true, force: true });
});
