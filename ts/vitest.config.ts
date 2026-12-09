import { defineConfig } from "vitest/config";

// Bun-runtime workspace tests (packages/*/test, tests/**) use bun:test, bun:ffi, and bun:sqlite
// and run directly under `bun test` (see package.json). Do not execute them in Node Vitest workers.
export default defineConfig({
  test: {
    include: [],
    passWithNoTests: true,
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    globalSetup: ["./vitest.global-setup.mjs"],
    setupFiles: ["./vitest.setup.mjs"],
  },
});
