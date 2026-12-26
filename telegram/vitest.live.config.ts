import { defineConfig } from "vitest/config";

/** The real services, asked only questions. Takes minutes, one thing at a time. */
export default defineConfig({ test: { include: ["test/live/*.live.ts"], testTimeout: 600_000, hookTimeout: 60_000, fileParallelism: false, sequence: { concurrent: false } } });
