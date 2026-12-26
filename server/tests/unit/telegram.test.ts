import { assert, assertEquals, assertThrows } from "@std/assert"
import { readPerson } from "../../supabase/functions/_shared/telegram.ts"
import { bot, initData, key } from "../pretend-telegram.ts"

const given = { bot, key, secret: "a server's secret", now: Date.now() }
const no = (text: string, change = {}) => assertThrows(() => readPerson(text, { ...given, ...change }), Error, "device")

Deno.test("the same person has the same name, and it doesn't say who", () => {
  const name = readPerson(initData(4242), given)
  assert(/^[A-Za-z0-9+/]{43}=$/.test(name))
  assertEquals(readPerson(initData(4242, { ago: 5000, more: { start_param: "x" } }), given), name)
  assert(readPerson(initData(4243), given) !== name)
  assert(readPerson(initData(4242), { ...given, secret: "another" }) !== name)
})

Deno.test("ATTACK nothing that Telegram didn't sign for this bot, today, gets a name", () => {
  const good = initData(4242)
  no("")
  no(good.replace("4242", "4243"))
  no(good.replace(/signature=[^&]*/, "signature=" + "A".repeat(86)))
  no(good.replace(/&?signature=[^&]*/, ""))
  no(good + "&user=%7B%22id%22%3A1%7D")
  no(good + "&more=1")
  no(initData(4242, { forBot: "111" }))
  no(initData(4242, { by: new Uint8Array(32).fill(8) }))
  no(initData(4242, { ago: 24 * 3600 + 5 }))
  no(initData(4242, { ago: -400 }))
  no(good, { key: "00".repeat(32) })
  for (const user of ["", "{}", '{"id":"4242"}', '{"id":-1}', '{"id":1.5}', "null", "[]"]) no(initData(0, { user }))
  no(initData(4242, { more: { long: "x".repeat(5000) } }))
})
