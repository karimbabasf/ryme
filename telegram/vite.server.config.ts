import { defineConfig } from "vite";

/** The functions beside the page, each one file with everything in it. `node tools/server.mjs` builds them all. */
export default defineConfig(({ mode }) => ({
  publicDir: false,
  ssr: { noExternal: true },
  build: { ssr: `server/${mode}.ts`, outDir: "dist-server/api", emptyOutDir: false, target: "node24", minify: false, rollupOptions: { output: { entryFileNames: "[name].mjs", codeSplitting: false } } },
}));
