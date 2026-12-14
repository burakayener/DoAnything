// The docs as plain text for agents (https://llmstxt.org): llms.txt is the index, llms-full.txt every page in full.
import { getCollection } from "astro:content";
import { docsNav } from "./docs-nav.mjs";

export const summary =
	"Tell your coding agent \"on site X I want Y\". It inspects the live page in your own browser through the `da` CLI, writes a userscript, and the DoAnything extension runs it right away and on every later visit.";
export const install = "https://raw.githubusercontent.com/kemalilketuna/DoAnything/main/INSTALL.md";

/** The docs pages in sidebar order, grouped as the sidebar groups them. */
export async function docsInOrder() {
	const bySlug = new Map((await getCollection("docs")).map((e) => [e.id, e]));
	return docsNav.map((g) => ({
		label: g.label,
		pages: g.items.map((slug) => {
			const page = bySlug.get(slug);
			if (!page) throw new Error(`docs-nav.mjs names ${slug}, which is not a docs page`);
			return page;
		}),
	}));
}

export const text = (body: string) => new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
