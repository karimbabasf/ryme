import { createServer, type ViteDevServer } from "vite";

/**
 * The app from its source, with the sample wallet. Every browser test starts it here, because Vite keeps the packages it has made ready in one
 * folder under a key made of these settings: one test with other settings empties the folder under the pages of all others, and they stay white.
 * No watching either, or saving a file would reload the page under a test.
 */
export async function serveSample(): Promise<ViteDevServer> {
  process.env.VITE_SAMPLE = "1";
  const server = await createServer({ server: { port: 5198, strictPort: false, hmr: false, watch: null }, logLevel: "error" });
  await server.listen();
  return server;
}
