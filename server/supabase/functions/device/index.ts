import { makeCode } from "../_shared/code.ts"
import { mostOpensAnHour } from "../_shared/config.ts"
import { call, secretKey } from "../_shared/db.ts"
import { checkDevice, registerPhone } from "../_shared/device.ts"
import { fields, maybe, readBody, Refusal, serveApp, signedPath, text } from "../_shared/http.ts"

const base64 = /^[A-Za-z0-9+/]+={0,2}$/

// How a phone becomes known here. After that it signs its requests, and the functions that need it ask `checkDevice`.
serveApp(async (request) => {
  if (request.method !== "POST") throw new Refusal("not_found", 404)
  const body = await readBody(request)
  switch (signedPath(request).split("?")[0]) {
    case "/device/code": return Response.json({ code: makeCode(secretKey) })
    case "/device/register":
      await registerPhone(fields(body, { key: text(base64), code: text(base64), attestation: maybe(text(base64)), simulator: maybe(text(base64)) }))
      return Response.json({ ok: true })
    // Once a day from a phone whose owner said yes to points. It brings nothing but which app it was, so nothing here can say whose phone it is, or whether it was one.
    case "/device/open":
      await call("open_add", { p_most: mostOpensAnHour, p_place: fields(body, { place: maybe(text(/^telegram$/)) }).place ?? "iphone" })
      return Response.json({ ok: true })
    case "/device/check": return Response.json({ phone: await checkDevice(request, body) })
    default: throw new Refusal("not_found", 404)
  }
})
