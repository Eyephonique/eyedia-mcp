import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Build output can contain historical compiled copies of these same tests.
    include: ["src/**/*.test.ts"],
  },
});
