import { describe, expect, it } from "vitest";
import { makeLocks } from "../../src/engine/locks";
import { showNetwork } from "../../src/engine/show";
import { PretendNetwork } from "../../test/pretend-network";
import { PretendPhone } from "../../test/pretend-phone";
import { face, password } from "../../test/support";

/**
 * One question is for a wallet that surely never was anything. The notes say what that takes, and "lost notes" counts as used.
 * An own address is noted in the mark before it is shown (`noteSeen`). A one-time address is only in the book of moves.
 */
describe("A wallet that showed a one-time address counts as used", () => {
  it.each([
    ["when the book of moves can't be read any more", (phone: PretendPhone) => phone.notes.items.set("ryme.moves", phone.notes.items.get("ryme.moves")!.slice(0, 40))],
    ["when the book is gone", (phone: PretendPhone) => phone.notes.items.delete("ryme.moves")],
  ])("also %s", async (_, lose) => {
    const net = new PretendNetwork(), phone = new PretendPhone(), start = () => net.app(phone, { locks: makeLocks(undefined) });
    const { service } = start();
    await service.open();
    await service.create(password);
    const { address } = await service.deposit("USDC", showNetwork("base"));
    expect(address).not.toBe("");
    expect(await service.wasUsed()).toBe(true);
    lose(phone);
    const next = start();
    expect(await next.service.open()).toEqual({ kind: "locked" });
    await next.service.unlock(face);
    // A payment to that address can be an hour away, and nobody can see it yet.
    expect(await next.service.wasUsed()).toBe(true);
  });
});
