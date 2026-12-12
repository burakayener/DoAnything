#!/usr/bin/env node
import fs from 'node:fs';
import net from 'node:net';
import { REQUEST_TIMEOUT_MS } from '../shared/protocol.ts';
import * as store from './store.ts';

const HELP = `da - DoAnything CLI
  da tabs                      list tabs: id<TAB>url<TAB>title
  da eval <tab> <code|->       run JS in a tab (number = tab id, else URL substring); - reads stdin
  da shot <tab> <out.png>      screenshot a tab to a PNG file
  da open <url>                open a URL in a background tab, wait for load: id<TAB>url<TAB>title
  da close <tab>               close a tab (never a window)
  da ls                        list scripts: id<TAB>enabled|disabled<TAB>name
  da cat <id>                  print a script
  da write <id> <file|->       write a script (validated); - reads stdin
  da enable|disable|rm <id>    enable, disable or delete a script`;

class Fail extends Error {}
const fail = (m: string): never => {
  throw new Fail(m);
};

const timeoutMs = (Number(process.env.DOANYTHING_TIMEOUT_MS) || REQUEST_TIMEOUT_MS) + 2000;

function call(req: Record<string, unknown>): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(store.sockPath());
    let buf = '';
    const timer = setTimeout(() => (sock.destroy(), reject(new Fail('timeout waiting for the host'))), timeoutMs);
    const done = (f: () => void) => (clearTimeout(timer), sock.destroy(), f());
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(JSON.stringify({ id: 1, ...req }) + '\n'));
    sock.on('data', (d: string) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i < 0) return;
      const r = JSON.parse(buf.slice(0, i));
      done(() => (r.ok ? resolve(r.result) : reject(new Fail(String(r.error)))));
    });
    sock.on('error', (e: NodeJS.ErrnoException) =>
      done(() =>
        reject(
          new Fail(
            e.code === 'ENOENT' || e.code === 'ECONNREFUSED'
              ? 'DoAnything host is not running: open Chrome with the DoAnything extension enabled'
              : e.message,
          ),
        ),
      ),
    );
    sock.on('close', () => done(() => reject(new Fail('host closed the connection'))));
  });
}

const readInput = (src: string) => fs.readFileSync(src === '-' ? 0 : src, 'utf8');
const tab = (s: string) => (/^\d+$/.test(s) ? Number(s) : s);
const arg = (a: string[], i: number, usage: string) => a[i] ?? fail(`usage: da ${usage}`);

async function main(a: string[]): Promise<void> {
  const [cmd] = a;
  switch (cmd) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return;
    case 'tabs': {
      const tabs = (await call({ op: 'tabs' })) as { id: number; url: string; title: string }[];
      for (const t of tabs) console.log(`${t.id}\t${t.url}\t${String(t.title).replace(/\s+/g, ' ')}`);
      return;
    }
    case 'eval': {
      const result = await call({ op: 'eval', tab: tab(arg(a, 1, 'eval <tab> <code|->')), code: arg(a, 2, 'eval <tab> <code|->') === '-' ? fs.readFileSync(0, 'utf8') : a[2] });
      console.log(JSON.stringify(result) ?? 'undefined');
      return;
    }
    case 'shot': {
      const url = (await call({ op: 'shot', tab: tab(arg(a, 1, 'shot <tab> <out.png>')) })) as string;
      const m = /^data:image\/png;base64,(.*)$/s.exec(url);
      if (!m) return fail('extension did not return a PNG data URL');
      const out = arg(a, 2, 'shot <tab> <out.png>');
      fs.writeFileSync(out, Buffer.from(m[1]!, 'base64'));
      console.log(out);
      return;
    }
    case 'open': {
      const t = (await call({ op: 'open', url: arg(a, 1, 'open <url>') })) as { id: number; url: string; title: string };
      console.log(`${t.id}\t${t.url}\t${String(t.title).replace(/\s+/g, ' ')}`);
      return;
    }
    case 'close':
      await call({ op: 'close', tab: tab(arg(a, 1, 'close <tab>')) });
      return;
    case 'ls':
      for (const s of store.list()) {
        const name = /^\s*\/\/\s*@name\s+(.*?)\s*$/m.exec(s.code)?.[1] ?? '';
        console.log(`${s.id}\t${s.enabled ? 'enabled' : 'disabled'}\t${name}`);
      }
      return;
    case 'cat':
      process.stdout.write(store.read(arg(a, 1, 'cat <id>')).code);
      return;
    case 'write':
      store.write(arg(a, 1, 'write <id> <file|->'), readInput(arg(a, 2, 'write <id> <file|->')));
      return;
    case 'enable':
    case 'disable':
      store.setEnabled(arg(a, 1, `${cmd} <id>`), cmd === 'enable');
      return;
    case 'rm':
      store.remove(arg(a, 1, 'rm <id>'));
      return;
    default:
      fail(`unknown command: ${cmd} (try: da help)`);
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`da: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`);
  process.exit(1);
});
