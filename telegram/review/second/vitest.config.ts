import { defineConfig } from "vitest/config";

/** The proofs of the second review. Each states a promise: red means that the finding is there. */
export default defineConfig({ test: { include: ["review/second/*.test.ts"], testTimeout: 90_000, hookTimeout: 120_000, fileParallelism: false } });
