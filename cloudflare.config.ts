import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };
import hosts from "./worker-hosts.json" with { type: "json" };

export default defineConfig(({ mode, isPreview }) => ({
	worker: {
		name: "tack",
		workersDev: false,
		previewUrls: false,
		observability: { enabled: false },
		domains: mode === "local" ? [] : Object.values(hosts),
		compatibilityDate: "2026-11-16",
		entrypoint,
		env: {
			TACK_TOKEN: bindings.secret(),
			TACK_GOOGLE_AUTH: bindings.secret(),
			DOCS_HOST: bindings.text(hosts.docs),
			LIST_HOST: bindings.text(hosts.list),
			PRIVATE_HOST: bindings.text(hosts.private),
			PRIVATE_AUTH: bindings.text("token"),
			LIVE: !isPreview && bindings.durableObject({
				worker: "tack",
				exportName: "Live",
			}),
			STORE: !isPreview && bindings.durableObject({
				worker: "tack",
				exportName: "Store",
			}),
			BLOBS: !isPreview && bindings.durableObject({
				worker: "tack",
				exportName: "Blobs",
			}),
		},
		exports: {
			Live: exports.durableObject({
				storage: "sqlite",
			}),
			Store: exports.durableObject({
				storage: "sqlite",
			}),
			Blobs: exports.durableObject({
				storage: "sqlite",
			}),
		},
	},
}));
