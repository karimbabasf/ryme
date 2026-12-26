import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Vite throws its folder away when NODE_ENV is another one than the last time, so `npm run dev` and the tests each have their own.
  cacheDir: process.env.VITEST ? "node_modules/.vite-test" : "node_modules/.vite",
  // One file outside this folder is read: server/supabase/functions/_shared/ryme.json.
  server: { port: 5181, strictPort: true, fs: { allow: [".", "../server/supabase/functions/_shared"] } },
  build: { target: ["es2022", "safari16.4"], sourcemap: false, assetsInlineLimit: 0, modulePreload: { polyfill: false } },
});
