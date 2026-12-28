import cloudflareLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
  plugins: [cloudflare()],
  build: {
    minify: true,
    sourcemap: true,
    // Sentry gets no source maps, so its stack traces need the real names.
    rolldownOptions: { output: { keepNames: true } },
  },
  lint: {
    extends: [cloudflareLint],
    env: cloudflareLint.env,
    ignorePatterns: [
      ...cloudflareLint.ignorePatterns,
      ".cloudflare/**",
      "src/*.js",
    ],
  },
  fmt: {
    printWidth: 80,
    singleQuote: false,
    semi: true,
    trailingComma: "all",
    sortPackageJson: false,
    ignorePatterns: ["pnpm-lock.yaml", ".cloudflare/**", "src/*.js"],
  },
});
