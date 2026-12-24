// Local development, tests and generated types. Production and staging deploy
// from Cloudflare's own config, which names the account, KV namespaces and
// Sentry project; keep the bindings and compatibilityDate here in step with it.
import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "metadata-worker-dev",
    entrypoint,
    compatibilityDate: "2026-04-17",
    // AsyncLocalStorage, for @sentry/cloudflare.
    compatibilityFlags: ["nodejs_als"],
    // Workers Cache in front of fetch(). Responses set their TTL with
    // Cache-Control.
    cache: { enabled: true, crossVersionCache: true },
    env: {
      CDNJS_PACKAGES: bindings.kv(),
      CDNJS_VERSIONS: bindings.kv(),
      CDNJS_AGGREGATED_METADATA: bindings.kv(),
      CDNJS_SRIS: bindings.kv(),
      ENV: bindings.text<string>("dev"),
      // Empty: Sentry is off outside the deployed Workers.
      SENTRY_DSN: bindings.text(""),
      SENTRY_CLIENT_ID: bindings.secret(),
      SENTRY_CLIENT_SECRET: bindings.secret(),
    },
  },
});
