import cloudflareLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { sentryCloudflareVitePlugin } from "@sentry/cloudflare/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [
    cloudflare(),
    // Without tracing, there is no need to instrument libraries.
    sentryCloudflareVitePlugin({ buildTimeInstrumentation: false }),
  ],
  build: {
    minify: true,
    sourcemap: true,
    // Sentry gets no source maps, so its stack traces need the real names.
    rolldownOptions: { output: { keepNames: true } },
  },
  lint: {
    extends: [cloudflareLint],
    env: cloudflareLint.env,
    ignorePatterns: [...cloudflareLint.ignorePatterns, ".cloudflare/**"],
    overrides: [
      {
        // The entrypoint import that types ctx.exports.
        files: ["cloudflare.config.ts"],
        rules: { "import/no-namespace": "off" },
      },
      {
        // Workers Logs and Workers Issues read these.
        files: ["src/**/*.ts"],
        rules: { "no-console": ["error", { allow: ["warn", "error"] }] },
      },
    ],
  },
  fmt: {
    printWidth: 80,
    singleQuote: false,
    semi: true,
    trailingComma: "all",
    sortPackageJson: false,
    ignorePatterns: ["pnpm-lock.yaml", ".cloudflare/**"],
  },
});
