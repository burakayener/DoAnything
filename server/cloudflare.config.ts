import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// No id: `cf deploy` provisions the D1 database. Set the secret SYNC_TOKEN after deploying.
export default defineConfig({
	worker: {
		name: "doanything-sync",
		compatibilityDate: "2026-11-23",
		entrypoint,
		env: {
			DB: bindings.d1({ name: "doanything-sync" }),
			SYNC_TOKEN: bindings.secret(),
		},
	},
});
