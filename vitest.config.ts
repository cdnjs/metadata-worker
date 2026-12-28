import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { sentryCloudflareVitePlugin } from "@sentry/cloudflare/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      // Never proxy a binding to a real Cloudflare resource.
      remoteBindings: false,
      miniflare: {
        bindings: {
          // One Sentry client serves the whole isolate, so set this up front.
          SENTRY_DSN: "https://key@sentry.test/1",
          SENTRY_CLIENT_ID: "test-id",
          SENTRY_CLIENT_SECRET: "test-secret",
        },
      },
    }),
    // Also in vite.config.ts. Without it, Sentry is off and nothing warns.
    sentryCloudflareVitePlugin({ buildTimeInstrumentation: false }),
  ],
  test: { include: ["src/**/*.test.ts"] },
});
