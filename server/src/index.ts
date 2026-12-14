import { env } from "cloudflare:workers";
import { isValidId } from "../../shared/userscript.ts";

const MAX_CODE = 256 * 1024;
const COLS = "id, code, enabled, deleted, rev, updated_at";
const json = (body: unknown, status = 200) => Response.json(body, { status });

let ready: Promise<unknown> | undefined;
const init = () =>
	(ready ??= env.DB.exec(
		"CREATE TABLE IF NOT EXISTS scripts (id TEXT PRIMARY KEY, code TEXT NOT NULL, enabled INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
	));

async function authorized(req: Request): Promise<boolean> {
	if (!env.SYNC_TOKEN) return false; // same 401 as a wrong token: callers cannot probe whether it is configured
	const enc = new TextEncoder();
	const sha = (s: string) => crypto.subtle.digest("SHA-256", enc.encode(s));
	const [a, b] = await Promise.all([sha(req.headers.get("Authorization") ?? ""), sha(`Bearer ${env.SYNC_TOKEN}`)]);
	// timingSafeEqual compares fixed-length digests, so token length does not leak
	return crypto.subtle.timingSafeEqual(a, b);
}

const row = (id: string) => env.DB.prepare(`SELECT ${COLS} FROM scripts WHERE id = ?`).bind(id).first();

async function put(id: string, req: Request): Promise<Response> {
	if (!isValidId(id)) return json({ error: "invalid id" }, 400);
	const text = await req.text();
	if (text.length > MAX_CODE + 1024) return json({ error: "body too large" }, 413);
	let b: any;
	try {
		b = JSON.parse(text);
	} catch {
		return json({ error: "invalid JSON" }, 400);
	}
	if (
		typeof b?.code !== "string" || b.code.length > MAX_CODE ||
		typeof b.enabled !== "boolean" || typeof b.deleted !== "boolean" ||
		!Number.isInteger(b.baseRev) || b.baseRev < 0
	) return json({ error: "expected { code: string (<=256 KiB), enabled: boolean, deleted: boolean, baseRev: integer >= 0 }" }, 400);
	const now = Date.now();
	const vals = [b.code, +b.enabled, +b.deleted, b.baseRev + 1, now];
	const res = b.baseRev === 0
		? await env.DB.prepare(`INSERT OR IGNORE INTO scripts (code, enabled, deleted, rev, updated_at, id) VALUES (?, ?, ?, ?, ?, ?)`).bind(...vals, id).run()
		: await env.DB.prepare(`UPDATE scripts SET code = ?, enabled = ?, deleted = ?, rev = ?, updated_at = ? WHERE id = ? AND rev = ?`).bind(...vals, id, b.baseRev).run();
	const script = await row(id);
	return res.meta.changes === 1 ? json({ script }) : json({ script }, 409);
}

export default {
	async fetch(req: Request): Promise<Response> {
		if (!(await authorized(req))) return json({ error: "unauthorized" }, 401);
		await init();
		const { pathname } = new URL(req.url);
		if (pathname === "/scripts" && req.method === "GET") {
			const { results }: { results: unknown[] } = await env.DB.prepare(`SELECT ${COLS} FROM scripts ORDER BY id`).all();
			return json({ scripts: results });
		}
		const m = /^\/scripts\/([^/]+)$/.exec(pathname);
		if (m && req.method === "PUT") return put(decodeURIComponent(m[1]!), req);
		return json({ error: "not found" }, 404);
	},
} satisfies ExportedHandler;
