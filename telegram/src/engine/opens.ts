import type { Store } from "../telegram/phone";
import { type Clock, iso } from "./clock";
import { type Http, post } from "./http";

/** The last day that was told. The phone keeps it, because the server can't know who has been counted. */
export const openedName = "ryme.opened";

/**
 * Tells Ryme's server once a day that somebody, somewhere, opened the app. The server adds one to the day's number and keeps nothing else. All it says is that
 * it was in Telegram: no address, no key, and not who, so nothing in it fits together with anything the server knows or gets to know. Anybody could send it as
 * well, and the number is a hint for that reason.
 */
export class Opens {
  private last: string | null = null;
  private readonly parts: { readonly url: string | null; readonly http: Http; readonly clock: Clock; readonly notes: Store };

  constructor(parts: Opens["parts"]) {
    this.parts = parts;
  }

  async tell(): Promise<void> {
    const { url, http, clock, notes } = this.parts, day = iso(clock.now()).slice(0, 10);
    if (url === null || this.last === day) return;
    // At once, and written down before anything is sent, because the app may be opened again while this is on its way.
    this.last = day;
    if ((await notes.get(openedName).catch(() => day)) === day) return;
    try {
      await notes.set(openedName, day);
      await post(http, `${url}/device/open`, { place: "telegram" }, 10_000, { "Accept-Language": "en" });
    } catch {
      // Nobody heard it, so the next opening says it.
      this.last = null;
      await notes.remove(openedName).catch(() => undefined);
    }
  }
}
