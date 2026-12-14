// Intentionally kept empty (`include: []`, `passWithNoTests: true`) so accidental `vitest`
// invocations exit 0 while `bun test` (`bun run test`) remains the sole workspace test runner.
// Referenced by tsconfig.json and protected-path lists; do not delete or add Bun test globs here.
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
