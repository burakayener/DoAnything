import type { APIRoute } from "astro";
import { text } from "../llms";

// Everything here is public docs: crawl all of it.
export const GET: APIRoute = ({ site }) => text(`User-agent: *\nAllow: /\n\nSitemap: ${new URL("/sitemap-index.xml", site).href}\n`);
