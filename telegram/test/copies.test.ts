import { beforeEach, describe, expect, it } from "vitest";
import { makeLocks } from "../src/engine/locks";
import { showNetwork } from "../src/engine/show";
import type { Approval, Deposit, SendQuote, SwapQuote, WalletService } from "../src/wallet";
import { byFace, ether, gram, nearCoin, swap, usdc } from "./engine";
import { PretendNetwork, usdcNear } from "./pretend-network";
import { Gate, PretendPhone, tick } from "./pretend-phone";
import { byPassword, face, freshAddresses, friend, password, phraseWords, problem, some } from "./support";

/**
 * Two copies of the app on one phone. The owner logs out in one while the other is put away, and that one still shows the old wallet. Every
 * call that reads, shows, signs, marks or deletes is for one wallet, and does nothing where the phone holds another one or none.
 */
const fresh = "a new password", others = "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
const base = showNetwork("base"), nearNetwork = showNetwork("near"), ton = showNetwork("ton");
const stranger = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P";
let net: PretendNetwork, phone: PretendPhone;
beforeEach(() => {
  net = new PretendNetwork();
  net.holdings.set(usdcNear, 100_000_000n);
  net.depositAddresses = [...freshAddresses];
  phone = new PretendPhone();
});
const rest = async (turns = 60) => {
  for (let turn = 0; turn < turns; turn += 1) await tick();
};
/** `locks` are shared as the browser shares them, or each copy has its own. Nobody has seen yet which it is on a phone. */
const copies = (isShared = true) => {
  const locks = makeLocks(undefined);
  return () => net.app(phone, { locks: isShared ? locks : makeLocks(undefined) });
};
const accountsHere = () => [...phone.secrets.items.values()].map((item) => (JSON.parse(item) as { account: string }).account);
/** Everything on this phone, in the account and on the wire that a call could have changed. */
const everything = () => ({
  safe: [...phone.secrets.items], notes: [...phone.notes.items], face: phone.face.token, flag: phone.flag.isRaised, prompts: phone.face.reasons.length,
  sent: [net.submitted.length, net.tonMessages.length, net.broadcasts.length],
});

interface Old {
  readonly service: WalletService;
  readonly swap: SwapQuote;
  readonly send: SendQuote;
  readonly gram: SendQuote;
  readonly near: Deposit;
}
/** The old wallet, open in the first copy with a price for everything on screen, and gone since: the second copy logged out, and let the next one in or not. */
async function leftOver(next: "none" | "another") {
  const copy = copies(), first = copy();
  await first.service.open();
  await first.service.restore([...phraseWords], password);
  const { id, ton: own } = first.wallet.account;
  net.payTon(own.address, 5_000_000_000n);
  net.accounts.set(id, some("3", 24).units);
  net.now += 60_000;
  await first.service.snapshot();
  const quote = (coin: string, network: typeof base, address: string, amount: string, scale: number) => first.service.sendQuote({ coin, network, address, amount: some(amount, scale) });
  const old: Old = {
    service: first.service,
    swap: await first.service.swapQuote({ from: "USDC", to: "ETH", pay: some("10", 6), slippage: 0.005 }),
    send: await quote("USDC", base, friend, "10", 6),
    gram: await quote("GRAM", ton, stranger, "1", 9),
    near: await first.service.deposit("NEAR", nearNetwork),
  };
  const second = copy();
  await second.service.open();
  expect(await second.service.logOut(password)).toEqual({ kind: "empty" });
  if (next === "another") await second.service.restore(others, fresh);
  await rest();
  // The next wallet has its NEAR and its GRAM too, so nothing is refused for want of money.
  if (next === "another") {
    net.payTon(second.wallet.account.ton.address, 5_000_000_000n);
    net.accounts.set(second.wallet.account.id, some("3", 24).units);
  }
  return { first, second, old, id };
}

/** With the face of whoever holds the phone, and with every password that opens something on it. */
const approvals: readonly (readonly [string, Approval])[] = [["the face", face], ["the old password", byPassword()], ["the next password", byPassword(fresh)]];
const everyCall: readonly (readonly [string, (old: Old) => Promise<unknown>])[] = [
  ...approvals.flatMap(([by, how]): [string, (old: Old) => Promise<unknown>][] => [
    [`opens the wallet with ${by}`, ({ service }) => service.unlock(how)],
    [`signs a swap with ${by}`, ({ service, swap }) => service.swap(swap, how)],
    [`signs a send with ${by}`, ({ service, send }) => service.send(send, how)],
    [`signs a GRAM payment with ${by}`, ({ service, gram }) => service.send(gram, how)],
    [`brings NEAR in with ${by}`, ({ service, near }) => service.bringIn(near, how)],
  ]),
  ...[password, fresh].flatMap((word): [string, (old: Old) => Promise<unknown>][] => [
    [`shows the 12 words for "${word}"`, ({ service }) => service.backupWords(word)],
    [`changes the password "${word}"`, ({ service }) => service.changePassword("another good one", byPassword(word))],
    [`turns Face ID on for "${word}"`, ({ service }) => service.turnOnFace(word)],
  ]),
  ["shows its own TON address", ({ service }) => service.deposit("GRAM", ton)],
  ["shows its own NEAR address", ({ service }) => service.deposit("NEAR", nearNetwork)],
  ["shows a one-time address", ({ service }) => service.deposit("USDC", base)],
  ["marks the 12 words as saved", ({ service }) => service.markBackedUp()],
  ["reads the balance", ({ service }) => service.snapshot()],
];

describe.each([["none", "no wallet is here any more"], ["another", "the next wallet is here"]] as const)("a copy that was left over, and %s", (next, what) => {
  it.each(everyCall)(`${what}: nothing %s`, async (_, call) => {
    const { old } = await leftOver(next);
    let isToldSo = false;
    old.service.onLoggedOut = () => void (isToldSo = true);
    const before = everything();
    expect(await problem(call(old))).toEqual({ kind: "keyTrouble" });
    await rest();
    const after = everything();
    // A one-time address was asked for before the phone said no. Nobody saw it, and it stands on record as what it is.
    const isBook = ([name]: readonly [string, string]) => name === "ryme.moves";
    expect({ ...after, notes: after.notes.filter((one) => !isBook(one)) }).toEqual({ ...before, notes: before.notes.filter((one) => !isBook(one)) });
    expect(isToldSo).toBe(true);
  });

  it(`${what}: it knows that it was left over, and what it remembers claims nothing`, async () => {
    const { first } = await leftOver(next);
    expect(await first.service.isHere()).toBe(false);
    // Nobody can say that such a wallet was never used, so it gets all the questions.
    expect(await first.service.wasUsed()).toBe(true);
  });

  it(`${what}: a log out there touches nothing, asks nobody and says what is here`, async () => {
    const { first } = await leftOver(next), before = everything();
    expect(await first.service.logOut(password)).toEqual(next === "none" ? { kind: "empty" } : { kind: "locked" });
    expect(everything()).toEqual(before);
    expect([first.service.lastSnapshot(), first.service.isBackedUp()]).toEqual([null, next === "another"]);
  });
});

describe("two copies, and a log out in one of them", () => {
  const two = async (isShared = true) => {
    const copy = copies(isShared), first = copy();
    await first.service.open();
    await first.service.create(password);
    const second = copy();
    await second.service.open();
    await second.service.unlock(face);
    await rest();
    return { first, second };
  };

  /** The tried fix of the third review opened the next wallet behind the sheet of the old one, and "try again" then deleted that one. */
  it("a second log out in the copy that was left over is for nobody, whatever the screen still says", async () => {
    const { first, second } = await two();
    await second.service.logOut(password);
    await second.service.create(fresh);
    const next = second.wallet.account.id;
    await Promise.allSettled([first.service.logOut(password), first.service.logOut(password)]);
    // And one more, now that this copy knows the next wallet: the old password does not open it.
    expect(await problem(first.service.logOut(password))).toEqual({ kind: "wrongPassword" });
    expect(accountsHere()).toEqual([next]);
  });

  it("and the next wallet that is made in the copy that was left over never shows the old one's money", async () => {
    const { first, second } = await two();
    await first.service.snapshot();
    await second.service.logOut(password);
    expect(await first.service.open()).toEqual({ kind: "empty" });
    expect([first.service.lastSnapshot(), first.service.hasFace(), first.service.isBackedUp()]).toEqual([null, false, false]);
    await first.service.create(fresh);
    expect(first.service.lastSnapshot()).toBeNull();
  });

  it("leaves no balance behind that the other copy was still reading", async () => {
    const { first, second } = await two(), gate = new Gate();
    net.slow.set("walletInformation", gate);
    const late = first.service.snapshot().catch(() => undefined);
    await gate.arrival;
    await second.service.logOut(password);
    gate.open();
    await late;
    await rest();
    expect([...phone.notes.items.keys()].filter((name) => name !== "ryme.left")).toEqual([]);
  });

  it.each([["a one-time address", "USDC", base, "quote"], ["its own NEAR address", "NEAR", nearNetwork, ""]] as const)("no %s comes up that was asked for before it", async (_, coin, network, route) => {
    const { first, second } = await two(), gate = new Gate();
    net.accounts.set(first.wallet.account.id, some("3", 24).units);
    net.slow.set(route, gate);
    const late = first.service.deposit(coin, network).then(({ address }) => address, () => null);
    await gate.arrival;
    await second.service.logOut(password);
    gate.open();
    expect(await late).toBeNull();
  });

  it.each([["and the browser shares its locks", true], ["and it does not", false]] as const)("one that is still at it counts as done, %s", async (_, isShared) => {
    const { first, second } = await two(isShared), gate = new Gate(), { remove } = phone.secrets;
    expect(await first.service.isHere()).toBe(true);
    phone.secrets.remove = async (key) => (await gate.wait(), remove.call(phone.secrets, key));
    const going = second.service.logOut(password);
    await gate.arrival;
    const asked = first.service.isHere();
    await rest();
    gate.open();
    expect([await asked, await going]).toEqual([false, { kind: "empty" }]);
  });

  it("one that has only just begun, and has written nothing down yet, is waited for", async () => {
    const { first, second } = await two(), gate = new Gate(), { set } = phone.notes;
    phone.notes.set = async (key, value) => {
      if (key === "ryme.left") await gate.wait();
      return set.call(phone.notes, key, value);
    };
    const going = second.service.logOut(password);
    await gate.arrival;
    const asked = first.service.isHere();
    await rest();
    gate.open();
    expect([await asked, await going]).toEqual([false, { kind: "empty" }]);
  });

  it("one that stopped halfway left the wallet here, and a fresh look says so", async () => {
    const { first } = await two();
    phone.notes.items.set("ryme.left", "leaving");
    expect(await first.service.isHere()).toBe(false);
    expect(await first.service.open()).toEqual({ kind: "locked" });
    expect([await first.service.isHere(), phone.notes.items.has("ryme.left")]).toEqual([true, false]);
  });
});

describe("a phone that does not say whose wallet it holds", () => {
  it.each([["GRAM", ton], ["NEAR", nearNetwork], ["USDC", base]] as const)("no address of %s is shown on a guess", async (coin, network) => {
    const { service } = copies()();
    await service.open();
    await service.create(password);
    for (const part of [phone.secrets, phone.notes]) {
      part.isSilent = true;
      expect((await problem(service.deposit(coin, network))).kind).toMatch(/keyTrouble|notSaved/);
      part.isSilent = false;
    }
    await expect(service.deposit(coin, network)).resolves.toMatchObject({ coin });
  });

  it("and it is not called gone either: the balance goes on, and nobody is sent away", async () => {
    const { service } = copies()();
    await service.open();
    await service.restore([...phraseWords], password);
    let isToldSo = false;
    service.onLoggedOut = () => void (isToldSo = true);
    phone.secrets.isSilent = true;
    expect(await problem(service.isHere())).toEqual({ kind: "keyTrouble" });
    expect((await service.snapshot()).coins.find(({ id }) => id === "USDC")!.balance.units).toBeGreaterThan(0n);
    expect(isToldSo).toBe(false);
  });
});

/** `lock()` calls it off as well. This is what holds where nobody called it off. */
describe("what was approved in one wallet", () => {
  it.each([
    ["a swap", () => swap("10", usdc, ether)],
    ["a swap of GRAM", () => swap("1", gram, usdc)],
    ["a GRAM payment", () => ({ ...swap("1", gram, usdc), goal: { kind: "send" as const, to: stranger, network: "ton" as const, comment: "" } })],
  ])("%s is never signed by the next one, with nobody there to call it off", async (_, spend) => {
    const { service, wallet } = copies()();
    await service.open();
    await service.restore([...phraseWords], password);
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    net.now += 60_000;
    // 1Click takes GRAM at an address on TON.
    net.depositAddresses = [];
    const seen = await wallet.estimate(spend());
    await service.logOut(password);
    await service.restore(others, fresh);
    net.payTon(wallet.account.ton.address, 5_000_000_000n);
    const before = everything();
    await expect(wallet.approve(seen, byFace)).rejects.toMatchObject({ trouble: { kind: "noWallet" } });
    expect(everything()).toEqual(before);
  });

  it("NEAR that waits outside the old one is not brought in with the next one's key", async () => {
    const { first, second, id } = await leftOver("another");
    expect(second.wallet.account.id).not.toBe(id);
    const before = everything();
    await expect(first.wallet.bringInNear({ kind: "password", password: fresh })).rejects.toMatchObject({ trouble: { kind: "noWallet" } });
    expect(everything()).toEqual(before);
    expect(nearCoin.symbol).toBe("NEAR");
  });
});
