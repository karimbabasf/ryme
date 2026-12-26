import { defineConfig } from "vitest/config";

// A busy Mac is slow. These limits are there to end a test that hangs, not to measure the app.
export default defineConfig({ test: { globalSetup: "test/warm.ts", include: ["test/**/*.test.ts"], testTimeout: 30_000, expect: { poll: { timeout: 10_000 } } } });
