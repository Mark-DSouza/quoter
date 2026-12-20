import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: { QUOTER_TOKEN: "test-token" },
      },
    }),
  ],
  test: {
    // Agent worktrees live under .claude/worktrees/ inside the repo; their copies
    // of the tests must not run as part of this checkout's suite.
    exclude: [...configDefaults.exclude, "e2e/**", ".claude/**"],
  },
});
