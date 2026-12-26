// Opens the numbers page on this Mac: `deno task numbers`. Nothing has to be put on the internet for it. With "local" it looks at the local server.
const here = new URL(".", import.meta.url), port = 57300
const files: Record<string, [URL, string]> = {
  "/": [new URL("page.html", here), "text/html; charset=utf-8"],
  "/geist.woff2": [new URL("geist.woff2", here), "font/woff2"],
  "/ryme.json": [new URL("../supabase/functions/_shared/ryme.json", here), "application/json"],
}

async function local(): Promise<Response> {
  const { stdout } = await new Deno.Command("supabase", { args: ["status", "-o", "json"], cwd: new URL("..", here), stdin: "null", stderr: "null" }).output()
  const found = JSON.parse(new TextDecoder().decode(stdout))
  return Response.json({ server: found.API_URL, publicKey: found.PUBLISHABLE_KEY })
}

Deno.serve({ port, hostname: "127.0.0.1", onListen: () => console.log(`http://127.0.0.1:${port}`) }, async (request) => {
  const path = new URL(request.url).pathname
  if (path === "/ryme.json" && Deno.args.includes("local")) return local()
  const [file, type] = files[path] ?? []
  return file ? new Response(await Deno.readFile(file), { headers: { "Content-Type": type!, "Cache-Control": "no-store" } }) : new Response("no", { status: 404 })
})
