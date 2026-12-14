import type { APIRoute } from "astro";
import { docsInOrder, summary, text } from "../llms";

export const GET: APIRoute = async ({ site }) => {
	const pages = (await docsInOrder()).flatMap((g) => g.pages);
	const body = pages.map((p) => `# ${p.data.title}\n\nSource: ${new URL(`/${p.id}/`, site).href}\n\n${(p.body ?? "").trim()}\n`);
	return text([`# DoAnything\n\n> ${summary}\n`, ...body].join("\n"));
};
