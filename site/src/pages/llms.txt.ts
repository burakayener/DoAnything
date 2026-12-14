import type { APIRoute } from "astro";
import { docsInOrder, install, summary, text } from "../llms";

export const GET: APIRoute = async ({ site }) => {
	const url = (path: string) => new URL(path, site).href;
	const groups = await docsInOrder();
	const lines = [
		"# DoAnything",
		"",
		`> ${summary}`,
		"",
		`To install DoAnything for a user, follow ${install} step by step; it ends in a passing \`da doctor\`.`,
		"",
		...groups.flatMap((g) => [`## ${g.label}`, "", ...g.pages.map((p) => `- [${p.data.title}](${url(`/${p.id}/`)}): ${p.data.description}`), ""]),
		"## Optional",
		"",
		`- [All docs in one file](${url("/llms-full.txt")}): every page above, in full`,
		"- [Source](https://github.com/kemalilketuna/DoAnything): the repo, MIT licence",
		"",
	];
	return text(lines.join("\n"));
};
