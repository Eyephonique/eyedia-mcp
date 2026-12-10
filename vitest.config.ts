import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Vitest 4+ no longer excludes dist/ by default. Run each source test once.
    include: ["src/**/*.test.ts"],
  },
});
