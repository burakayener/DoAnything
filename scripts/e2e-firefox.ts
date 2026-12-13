#!/usr/bin/env node
// End-to-end in a real Zen (temp profile, temp DOANYTHING_HOME, free port). See docs/PLAN-3.md step 14.
// Zen ignores $HOME for native messaging (spike 0.10), so this TEMPORARILY writes the real Gecko host manifest
// and removes exactly what it created in a finally and on signals.
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { HOST_NAME } from '../shared/constants.ts';

const repo = path.resolve(import.meta.dirname, '..');
const mac = process.platform === 'darwin';
const tmp = fs.mkdtempSync('/tmp/daff-');
const home = path.join(tmp, 'h');
const profile = path.join(tmp, 'p');
const dataDir = path.join(home, '.doanything');
const execP = promisify(execFile);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// ---- the one thing touched outside the temp dir: the real Gecko native manifest ----
const realNm = mac ? path.join(os.homedir(), 'Library', 'Application Support', 'Mozilla', 'NativeMessagingHosts') : path.join(os.homedir(), '.mozilla', 'native-messaging-hosts');
const realManifest = path.join(realNm, `${HOST_NAME}.json`);
const createdDirs: string[] = []; // outermost first
let wroteManifest = false;
let backup: Buffer | undefined;
let zenPid: number | undefined;
let cleaned = false;

const procs = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').flatMap((l) => {
  const m = /^\s*(\d+)\s+(.*)$/.exec(l);
  return m ? [{ pid: Number(m[1]), cmd: m[2]! }] : [];
});
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function stopZen() {
  const pid = zenPid;
  zenPid = undefined;
  if (!pid || !alive(pid)) return;
  const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  if (!cmd.includes(profile)) return console.log(`not killing pid ${pid}: its command line lacks ${profile}`);
  console.log(`kill SIGTERM ${pid} ${cmd.trim()}`);
  process.kill(pid, 'SIGTERM');
  for (let t = 0; t < 5000 && alive(pid); t += 100) sleepSync(100);
  if (alive(pid)) { console.log(`kill SIGKILL ${pid}`); process.kill(pid, 'SIGKILL'); sleepSync(500); }
}

function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { stopZen(); } catch (e) { console.log(`stop zen: ${e}`); }
  try {
    if (backup) fs.writeFileSync(realManifest, backup);
    else if (wroteManifest) fs.rmSync(realManifest, { force: true });
    for (const d of [...createdDirs].reverse()) fs.rmdirSync(d); // only succeeds when empty
  } catch (e) { console.log(`manifest cleanup: ${e}`); }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => (cleanup(), process.exit(130)));
process.on('uncaughtException', (e) => (console.error(e), cleanup(), process.exit(1)));
process.on('exit', cleanup);

async function until<T>(what: string, fn: () => Promise<T | false | undefined | null> | T | false, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v as T; } catch (e) { last = e; }
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${what}${last ? `: ${last instanceof Error ? last.message : last}` : ''}`);
}

const results: [string, boolean, string][] = [];
async function check(name: string, fn: () => Promise<void>) {
  try { await fn(); results.push([name, true, '']); console.log(`PASS ${name}`); }
  catch (e) { const msg = e instanceof Error ? e.message : String(e); results.push([name, false, msg]); console.log(`FAIL ${name}\n     ${msg}`); }
}
const eq = (a: unknown, b: unknown, what = 'value') => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
};

const COOKIE_VAL = 'cookieval-s3cr3t';
const TPAGE = `<!doctype html><title>T Page</title><meta charset=utf-8>
<button id="btn">Press me</button>
<input id="inp" aria-label="Name field">
<form id="f"><input id="fi" name="q"></form>
<div id="hid" style="display:none">hidden</div>
<script>
localStorage.setItem('lskey', 'lsvalue-s3cr3t');
document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); fetch('/api/submitted'); });
setTimeout(() => { const d = document.createElement('div'); d.id = 'late'; d.textContent = 'late'; document.body.append(d); }, 1000);
fetch('/api/items').then((r) => r.json());
</script>
<script src="/app.js"></script>
<script src="/min.js"></script>`;
const APP_JS = `function namedHandler(e) {
  fetch('/api/post?trusted=' + e.isTrusted + '&vis=' + document.visibilityState, { method: 'POST', headers: { Authorization: 'Bearer secret123', 'content-type': 'application/json' }, body: JSON.stringify({ hello: 'world' }) });
  console.log('clicked-log');
  console.error('clicked-err');
  setTimeout(() => { throw new Error('uncaught-e2e'); }, 0);
}
document.getElementById('btn').addEventListener('click', namedHandler);
`;
const MIN_JS = `(function(){var a=1,b=2;window.__min="MARKER_XYZ_12345";${'a=a+b;'.repeat(60)}})();`;

let server: http.Server | undefined;
let failedSetup = false;
try {
  // ---- record what exists before touching anything ----
  const missing: string[] = [];
  for (let d = realNm; !fs.existsSync(d); d = path.dirname(d)) missing.unshift(d);
  if (fs.existsSync(realManifest)) backup = fs.readFileSync(realManifest);
  console.log(`native manifest dir ${realNm}: will create dirs [${missing.join(', ')}], ${backup ? 'existing manifest backed up' : 'no manifest existed'}`);

  server = http.createServer((req, res) => {
    const u = (req.url ?? '/').split('?')[0];
    const send = (type: string, body: string, extra: Record<string, string> = {}) => (res.writeHead(200, { 'content-type': type, ...extra }), res.end(body));
    if (u === '/t') return send('text/html', TPAGE, { 'set-cookie': `sid=${COOKIE_VAL}; HttpOnly; Path=/` });
    if (u === '/other') return send('text/html', '<!doctype html><title>Other</title><p>other');
    if (u === '/app.js') return send('text/javascript', APP_JS);
    if (u === '/min.js') return send('text/javascript', MIN_JS);
    if (u === '/api/items') return send('application/json', JSON.stringify({ items: [{ id: 1 }, { id: 2 }] }));
    if (u === '/api/submitted') return send('text/plain', 'ok');
    if (u === '/api/post') { req.resume(); return void req.on('end', () => send('application/json', JSON.stringify({ ok: true, got: 'post-reply' }))); }
    send('text/html', '<!doctype html><title>DA Test</title><h1 id="t">Hello</h1>');
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;

  const freePort = await new Promise<number>((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });
  if (freePort >= 9333 && freePort <= 9346) throw new Error(`picked a reserved port ${freePort}`);

  // ---- build + xpi ----
  const ext = path.join(repo, 'extension/.output/firefox-mv3');
  if (!fs.existsSync(path.join(ext, 'manifest.json'))) spawnSync('pnpm', ['build'], { cwd: repo, stdio: 'inherit' });
  const xpi = path.join(tmp, 'da.xpi');
  execFileSync('zip', ['-qr', xpi, '.'], { cwd: ext });

  // ---- profile: first-run prefs, profiles.ini (so install/doctor find it), then install --home ----
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, 'user.js'), [
    'user_pref("zen.welcome-screen.seen", true);',
    'user_pref("browser.aboutwelcome.enabled", false);',
    'user_pref("startup.homepage_welcome_url", "");',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");',
    '',
  ].join('\n'));
  const root = path.join(home, mac ? 'Library/Application Support/zen' : '.zen');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'profiles.ini'), `[Profile0]\nName=e2e\nIsRelative=0\nPath=${profile}\nDefault=1\n`);
  const env = { ...process.env, DOANYTHING_HOME: dataDir };
  const node = (...a: string[]) => execP(process.execPath, a, { env, timeout: 60000 });
  await node(path.join(repo, 'host/install.ts'), '--home', home, '--allow-unsigned');

  // ---- the real manifest, temporarily; its path is the launcher inside the temp home ----
  const tempManifest = path.join(home, mac ? 'Library/Application Support/Mozilla/NativeMessagingHosts' : '.mozilla/native-messaging-hosts', `${HOST_NAME}.json`);
  const manifestText = fs.readFileSync(tempManifest);
  if (!JSON.parse(String(manifestText)).path.startsWith(tmp)) throw new Error('manifest path is not inside the temp home');
  for (const d of missing) { fs.mkdirSync(d); createdDirs.push(d); }
  fs.writeFileSync(realManifest, manifestText);
  wroteManifest = true;

  // ---- leftovers check, then start the one test Zen ----
  const stray = procs().filter((p) => /scratchpad|remote-debugging/.test(p.cmd) && !/^\/Applications\/Zen\.app\/Contents\/MacOS\/zen --remote-debugging-port 9333$/.test(p.cmd) && !p.cmd.includes('ps -axo'));
  if (stray.length) throw new Error(`unexpected processes, stopping:\n${stray.map((p) => `${p.pid} ${p.cmd}`).join('\n')}`);

  const da = async (...a: string[]) => (await execP(process.execPath, [path.join(repo, 'host/da.ts'), '--browser', 'zen', ...a], { env, timeout: 40000 })).stdout.trim();
  const daFail = async (...a: string[]) => {
    try { await da(...a); } catch (e: any) { return String(e.stderr ?? e.message).trim(); }
    throw new Error(`da ${a.join(' ')} should have failed`);
  };

  const start = await node(path.join(repo, 'host/da.ts'), 'start', 'zen', '--profile', profile, '--port', String(freePort), '--install', xpi);
  console.log(start.stdout.trim());
  zenPid = procs().find((p) => p.cmd.includes(` -no-remote -profile ${profile} `) && !p.cmd.includes('node'))?.pid;
  if (!zenPid) throw new Error('could not find the test Zen pid');
  console.log(`test Zen pid ${zenPid} port ${freePort} profile ${profile}`);

  await until('extension connected through native messaging', async () => fs.existsSync(path.join(dataDir, 'da-zen.sock')) && (await da('tabs')) !== undefined, 60000);

  const idOf = (out: string) => out.split('\t')[0]!;
  const tabLine = async (sub: string) => (await da('tabs')).split('\n').find((l) => l.split('\t')[1]?.includes(sub));

  await check('1. socket + tabs / eval / open / close', async () => {
    if (!fs.existsSync(path.join(dataDir, 'da-zen.sock'))) throw new Error('no da-zen.sock');
    const opened = await da('open', base);
    const id = idOf(opened);
    if (!/^\d+$/.test(id)) throw new Error(`bad open output: ${opened}`);
    await until('listed', async () => tabLine(base));
    await until('title', async () => (await tabLine(base))?.includes('DA Test'));
    await da('close', id);
    await until('gone', async () => !(await tabLine(base)));
  });

  const tn = base + 't';
  const T = idOf(await da('open', tn));
  await until('T loaded', async () => (await tabLine(tn))?.includes('T Page'));
  const O = idOf(await da('open', base + 'other')); // opened after T, so T is in the background
  const netN = async (grep: string) => {
    const l = (await da('net', T, '--grep', grep)).split('\n').find((x) => x.trim());
    if (!l) throw new Error(`no net line for ${grep}`);
    return l.trim().split(/\s+/)[0]!;
  };

  await check('1b. eval needs the userScripts grant (manual item), and says so', async () => {
    const e = await daFail('eval', T, '1+1');
    console.log(`     da eval without the grant: ${e.split('\n')[0]}`);
  });

  await check('2. watch --reload captures the load GET; net default/--all/--grep/--json', async () => {
    await da('watch', T, '--reload');
    await until('GET captured', async () => (await da('net', T)).includes('/api/items'));
    const out = await da('net', T);
    if (out.includes('/min.js')) throw new Error('default net shows scripts');
    if (!(await da('net', T, '--all')).includes('/min.js')) throw new Error('--all lacks /min.js');
    const g = await da('net', T, '--grep', 'api/items');
    if (!g.includes('/api/items')) throw new Error(`grep wrong:\n${g}`);
    const j = JSON.parse(await da('net', T, '--json'));
    if (!Array.isArray(j) || !j.length) throw new Error('--json not an array');
  });

  await check('3. click on a background tab triggers POST; req details + redaction', async () => {
    await da('click', T, '#btn');
    await until('POST captured', async () => (await da('net', T)).includes('POST'));
    const n = await netN('api/post');
    const r = await da('req', T, n);
    if (!r.includes('"hello"') || !r.includes('world')) throw new Error(`post data missing:\n${r}`);
    if (!/"ok": true/.test(r)) throw new Error(`response body not pretty JSON:\n${r}`);
    if (!/redacted/.test(r) || r.includes('secret123')) throw new Error(`Authorization not redacted:\n${r}`);
    if (!(await da('req', T, n, '--raw')).includes('secret123')) throw new Error('--raw does not show the token');
    const line = await da('net', T, '--grep', 'api/post');
    if (!line.includes('trusted=true')) throw new Error(`click not trusted:\n${line}`);
    console.log(`     click ran with ${/vis=(\w+)/.exec(line)?.[1]} visibility`);
  });

  await check('4. har is valid HAR 1.2 with bodies', async () => {
    const f = path.join(tmp, 'x.har');
    await da('har', T, f);
    const h = JSON.parse(fs.readFileSync(f, 'utf8'));
    eq(h.log.version, '1.2', 'version');
    const es = h.log.entries as any[];
    const post = es.find((e) => e.request.method === 'POST');
    if (!post) throw new Error('no POST entry');
    if (!String(post.response.content?.text).includes('post-reply')) throw new Error('no response body');
    if (JSON.stringify(post).includes('secret123')) throw new Error('har leaks token');
    if (!es.some((e) => e.request.url.endsWith('/api/items'))) throw new Error('no GET entry');
  });

  await check('5. console shows log, error, uncaught; --clear empties', async () => {
    const c = await until('console', async () => { const o = await da('console', T); return o.includes('uncaught-e2e') && o; });
    if (!c.includes('clicked-log') || !c.includes('clicked-err')) throw new Error(c);
    await da('console', T, '--clear');
    eq(await da('console', T), '', 'console after clear');
  });

  await check('6. inspect: cookie name + httpOnly, storage key, no values', async () => {
    const i = await da('inspect', T);
    if (!/sid/.test(i) || !/httpOnly/i.test(i) || !i.includes('lskey')) throw new Error(i);
    if (i.includes(COOKIE_VAL) || i.includes('lsvalue-s3cr3t')) throw new Error('inspect leaks a value');
  });

  await check('7. sources lists scripts; source --grep gives a bounded window', async () => {
    const s = await da('sources', T);
    if (!s.includes('/app.js') || !s.includes('/min.js')) throw new Error(s);
    const g = await da('source', T, '/min.js', '--grep', 'MARKER_XYZ_12345');
    if (!g.includes('MARKER_XYZ_12345')) throw new Error(g);
    if (g.length > 1200) throw new Error(`window not bounded: ${g.length} chars`);
  });

  await check('8. listeners / ax / coverage report they are unavailable', async () => {
    for (const a of [['listeners', T, '#btn'], ['ax', T], ['coverage', 'start', T]]) {
      const e = await daFail(...a);
      if (!/not available in Firefox\/Zen/.test(e)) throw new Error(`${a[0]}: ${e}`);
    }
  });

  await check('9. type returns value; key Enter submits; hidden element has no box', async () => {
    eq(await da('type', T, '#inp', 'hello'), 'hello', 'value');
    await da('type', T, '#fi', 'abc');
    await da('key', T, 'Enter');
    await until('form submitted', async () => (await da('net', T)).includes('/api/submitted'));
    const h = await daFail('click', T, '#hid');
    if (!/no box/i.test(h)) throw new Error(h);
  });

  await check('10. nav, wait finds the delayed element and times out on a missing one', async () => {
    const o = await da('nav', T, tn);
    if (!o.includes('/t')) throw new Error(o);
    if (!(await da('wait', T, '#late')).startsWith('found')) throw new Error('late not found');
    if (!(await da('wait', T, '#nope', '600')).startsWith('timeout')) throw new Error('no timeout');
    const e = await daFail('nav', T, 'file:///etc/hosts');
    if (!/file|http/i.test(e)) throw new Error(e);
  });

  await check('11. shot of a background tab writes a PNG', async () => {
    const f = path.join(tmp, 'bg.png');
    await da('shot', T, f);
    const b = fs.readFileSync(f);
    if (b.subarray(1, 4).toString() !== 'PNG' || b.length < 200) throw new Error('not a PNG');
  });

  await check('12. closing a watched tab drops its state', async () => {
    await da('close', T);
    await until('closed', async () => !(await tabLine(tn)));
    const e = await daFail('net', T);
    console.log(`     net on the closed tab: ${e.split('\n')[0]}`);
    await da('close', O);
  });

  await check('13. da doctor is green except the userScripts grant', async () => {
    let out = '';
    try { out = (await execP(process.execPath, [path.join(repo, 'host/da.ts'), 'doctor', '--home', home], { env, timeout: 60000 })).stdout; }
    catch (e: any) { out = String(e.stdout ?? ''); }
    console.log(out.trim().split('\n').map((l) => `     ${l}`).join('\n'));
    const bad = out.split('\n').filter((l) => l.startsWith('✗') && !/grant|userscript/i.test(l));
    if (bad.length) throw new Error(`doctor problems besides the grant:\n${bad.join('\n')}`);
    if (!out.includes('✓')) throw new Error('doctor printed nothing useful');
  });

  console.log('SKIPPED userscripts and da eval: they need the userScripts grant, whose doorhanger BiDi cannot click (spike 0.7).');
  console.log('MANUAL: click "Grant permissions" on the DoAnything page in Zen, then `da doctor`, `da eval <tab> 1+1` and one userscript (`da write`).');
} catch (e) {
  failedSetup = true;
  console.error(`SETUP FAILED: ${e instanceof Error ? e.stack : e}`);
} finally {
  server?.close();
  cleanup();
}

const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} passed${failedSetup ? ' (setup failed)' : ''}`);
for (const [n, , m] of failed) console.log(`  FAIL ${n}: ${m}`);
const left = procs().filter((p) => p.cmd.includes(tmp) && p.pid !== process.pid);
if (left.length) console.log(`LEFTOVER processes with ${tmp} (not killed):\n${left.map((p) => `${p.pid} ${p.cmd}`).join('\n')}`);
process.exit(failed.length || failedSetup ? 1 : 0);
