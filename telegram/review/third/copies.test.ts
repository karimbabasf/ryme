import { beforeEach, describe, expect, it } from "vitest";
import { type Locks, makeLocks } from "../../src/engine/locks";
import { showNetwork } from "../../src/engine/show";
import type { Approval, CoinId, Network, WalletService } from "../../src/wallet";
import { PretendNetwork, usdcNear } from "../../test/pretend-network";
import { PretendPhone, tick } from "../../test/pretend-phone";
import { byPassword, face, password, phraseWords } from "../../test/support";

/**
 * Two copies of the app on one phone. Telegram for iPhone only brings an open copy back when it was opened from the same place
 * (ChatControllerOpenWebApp.swift:162-165 asks for `.menu`, ProfileBotHandler.swift:126 for `.generic`, and the "Open" button in the
 * list of chats asks for none). So a copy that was put away is still there when the app is opened from somewhere else.
 */
const fresh = "a new password";
const near = showNetwork("near"), ton = showNetwork("ton"), base = showNetwork("base");
let net: PretendNetwork, phone: PretendPhone, locks: Locks;
beforeEach(() => {
  net = new PretendNetwork();
  phone = new PretendPhone();
  locks = makeLocks(undefined);
});
const rest = async () => {
  for (let turn = 0; turn < 40; turn += 1) await tick();
};
async function copy() {
  const made = net.app(phone, { locks }), door = (await made.service.open()).kind;
  return { ...made, door };
}
/** The accounts whose key this phone has. */
const keysHere = () => [...phone.secrets.items.values()].map((item) => (JSON.parse(item) as { account: string }).account);
const addressOf = (service: WalletService, coin: CoinId, network: Network) => service.deposit(coin, network).then(({ address }) => address, () => null);

/** A wallet made in one copy, and a second copy of the app beside it, open on the same wallet. */
async function two() {
  const first = await copy();
  await first.service.create(password);
  const second = await copy();
  expect(second.door).toBe("locked");
  await second.service.unlock(face);
  await rest();
  return { first, second };
}

describe("A copy that is still open when the other one logs out", () => {
  it.each([["its own TON address", "GRAM", ton], ["its own NEAR address", "NEAR", near], ["a one-time address", "USDC", base]] as const)("never shows %s of the wallet that is gone: what is sent there is lost", async (_, coin, network) => {
    const { first, second } = await two();
    // Never used, so this takes one tap, and the app says that nothing is lost by it.
    expect(await second.service.wasUsed()).toBe(false);
    expect(await second.service.logOut(password)).toEqual({ kind: "empty" });
    expect(keysHere()).toEqual([]);
    expect(await addressOf(first.service, coin, network)).toBeNull();
  });

  it("does not open again on the old wallet with the face or the password of the next one", async () => {
    const { first, second } = await two(), gone = first.wallet.account.id;
    await second.service.logOut(password);
    await second.service.restore([...phraseWords], fresh);
    await rest();
    // Away for more than five minutes, so it locks. Then the person is asked who they are, and is the owner of the new one.
    first.service.lock();
    const opens = (how: Approval) => first.service.unlock(how).then(() => first.wallet.account.id === gone, () => false);
    expect(keysHere()).not.toContain(gone);
    expect([await opens(face), await opens(byPassword(fresh))]).toEqual([false, false]);
  });

  it("logs nobody out of another wallet than the one it shows", async () => {
    const first = await copy();
    // Its words are saved, so logging out takes one question.
    await first.service.restore([...phraseWords], password);
    const second = await copy();
    await second.service.logOut(password);
    await second.service.create(fresh);
    net.holdings.set(usdcNear, 500_000_000n);
    const next = second.wallet.account.id;
    expect([first.service.isBackedUp(), second.service.isBackedUp()]).toEqual([true, false]);
    expect(keysHere()).toEqual([next]);
    await first.service.logOut(password).catch(() => undefined);
    expect(keysHere()).toEqual([next]);
  });

  it("marks no words as saved but those of the wallet that was checked", async () => {
    const { first, second } = await two();
    await second.service.logOut(password);
    await second.service.create(fresh);
    await rest();
    // The last of the three words was tapped in the copy that still shows the old wallet.
    await first.service.markBackedUp().catch(() => undefined);
    expect(JSON.parse(phone.notes.items.get("ryme.mark")!)).toMatchObject({ account: second.wallet.account.id, isChecked: false });
  });
});
