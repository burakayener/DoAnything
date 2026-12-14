import { defineConfig } from "cf/config";

// Assets only: `cf deploy ./dist` serves the Astro build, no Worker code.
export default defineConfig({
	worker: {
		name: "doanything-site",
		compatibilityDate: "2026-12-14",
	},
});
