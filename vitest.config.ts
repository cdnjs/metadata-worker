import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      // Never proxy a binding to a real Cloudflare resource.
      remoteBindings: false,
      miniflare: {
        bindings: {
          SENTRY_CLIENT_ID: "test-id",
          SENTRY_CLIENT_SECRET: "test-secret",
        },
      },
    }),
  ],
  test: { include: ["src/**/*.test.ts"] },
});
