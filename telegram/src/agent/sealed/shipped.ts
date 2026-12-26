import list from "../../../../Ryme/Resources/NEAR/golden-measurements.json?url";
import signature from "../../../../Ryme/Resources/NEAR/golden-measurements.json.sigstore.json?url";
import { published_at } from "../../../../Ryme/Resources/NEAR/golden-measurements.json";
import type { Shipped } from "./papers";

/** The list of the day this app was built, as two files of the app that are fetched when a proof is first judged. */
export const shippedList: Shipped = async () => {
  const [text, signed] = await Promise.all([list, signature].map(async (page) => {
    const answer = await fetch(page, { credentials: "omit" });
    if (!answer.ok) throw new Error("The list is missing");
    return new Uint8Array(await answer.arrayBuffer());
  }));
  return [text!, signed!];
};

/** When that list was published, written into the build: no list older than it counts, also when the files above could not be fetched. */
export const shippedAt = Date.parse(published_at);
