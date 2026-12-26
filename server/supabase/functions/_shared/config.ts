import ryme from "./ryme.json" with { type: "json" }

/**
 * The one place for what the owner gives: ryme.json, which the app reads too. Until it is filled in, the app sends nothing and every swap counts.
 * The addresses of the outside services change only for the tests, which bring their own.
 */
/** Whether this is the server on somebody's Mac. A real one lives at supabase.co, or at a name of its own, and always with https. */
export const isLocal = (Deno.env.get("SUPABASE_URL") ?? "").startsWith("http://")

const test = (name: string): string | null => isLocal ? Deno.env.get(name) ?? null : null

export const app = ryme.app
/** The Telegram bot whose Mini App is believed, and the one page in the world that may ask from inside a browser. */
export const bot = ryme.bot
export const isOurPage = (origin: string | null): boolean => origin === ryme.page || (isLocal && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin ?? ""))
/** Telegram's own key for what it signs about people, from core.telegram.org/bots/webapps. The bot's token is not needed here, and never comes here. */
export const telegramKey = test("TEST_TELEGRAM_KEY") ?? "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d"
export const feeAccount: string | null = test("TEST_FEE_ACCOUNT") ?? ryme.feeAccount
/** From then on a swap has to have paid it. Set it to the day the first build that asks for the fee is out. */
export const feeSince: string | null = test("TEST_FEE_SINCE") ?? ryme.feeSince
export const oneClick = test("TEST_ONE_CLICK") ?? "https://1click.chaindefuser.com/v0"
export const nearNode = test("TEST_NEAR_NODE") ?? "https://free.rpc.fastnear.com"
export const nearAI = test("TEST_NEAR_AI") ?? "https://cloud-api.near.ai"

/**
 * How many openings of the app are counted, over all phones together, for each hour of the day so far. Far more than there are for now. Raise it here
 * when real use gets near a tenth of it.
 */
export const mostOpensAnHour = 1000

/**
 * The book of moves needs no proof of a phone, so it has brakes of its own. New books a day over all devices: a script can begin that many and fill each,
 * so this is how fast the database can grow (200 MB a day at worst, rows and indexes counted). What one book keeps: a full one forgets its oldest writes. Writes to one book a day:
 * every write of a device is one, and a busy day of moves is a few hundred.
 */
export const mostNewBooksADay = 200
export const mostBookBytes = 1_048_576
export const mostBookWritesADay = 500

/** The key for Apple's DeviceCheck service, the whole text of its .p8 file, and its name there. Without both nobody asks Apple how many keys a phone made. */
const [deviceCheckKey, deviceCheckId] = [Deno.env.get("DEVICECHECK_KEY"), Deno.env.get("DEVICECHECK_KEY_ID")]
export const appleKey = deviceCheckKey && deviceCheckId ? { key: deviceCheckKey, id: deviceCheckId } : null

/** Which phones are believed besides those from TestFlight and the App Store: builds from Xcode when PHONES says so, and simulators on a local server only. */
export const allowsDevelopment = isLocal || Deno.env.get("PHONES") === "development"
export const allowsSimulator = isLocal
