// Writes the `da` reference page from `da help`, so the docs never drift from the CLI.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const help = execFileSync(process.execPath, [new URL("../host/da.ts", import.meta.url).pathname, "help"], { encoding: "utf8" });
if (!help.includes("da tabs")) throw new Error("da help printed no command list:\n" + help);

const page = `---
title: da reference
description: Every da command, generated from da help at build time.
---

This page is generated from \`da help\` when the site is built, so it always matches the CLI in the repo.

\`<tab>\` is a tab id, or a host or host+path (\`youtube.com\`, \`github.com/foo\`) that must match exactly one tab.

\`\`\`text
${help.trimEnd()}
\`\`\`
`;
writeFileSync(new URL("./src/content/docs/docs/reference.md", import.meta.url), page);
