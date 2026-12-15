import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["server/test/**/*.test.ts"],
    setupFiles: ["server/test/setup.ts"],
    testTimeout: 60_000,
    pool: "forks",
  },
});
