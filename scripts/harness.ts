import { errMsg } from '../shared/error.ts';

// What the e2e scripts share: polling, the PASS/FAIL runner and the equality assert.
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(what: string, fn: () => Promise<T | false | undefined | null> | T | false, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v as T;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`timeout waiting for ${what}${last ? `: ${errMsg(last)}` : ''}`);
}

export const results: [string, boolean, string][] = [];
export async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push([name, true, '']);
    console.log(`PASS ${name}`);
  } catch (e) {
    const msg = errMsg(e);
    results.push([name, false, msg]);
    console.log(`FAIL ${name}\n     ${msg}`);
  }
}

export const eq = (a: unknown, b: unknown, what = 'value') => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
};
