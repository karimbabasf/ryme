// The Telegram app's side of tools/prove-book.sh: its real engine and its real book of moves against the server on this Mac, with money that is made up. It writes moves of every
// kind for the iPhone's code to read (RymeTests/BookLiveTests), and then reads what the iPhone wrote. Files in BOOK_FOLDER carry the seed phrase of this one run and what each side
// is held to.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { readRecord, recordOf } from "../telegram/src/engine/book";
import { stateOf } from "../telegram/src/engine/activity";
import { realHttp } from "../telegram/src/engine/http";
import { OneClick } from "../telegram/src/engine/one-click";
import { showNetwork } from "../telegram/src/engine/show";
import { floorTo, parseAmount } from "../telegram/src/amount";
import { eth, near, PretendNetwork, usdcNear } from "../telegram/test/pretend-network";
import { PretendPhone } from "../telegram/test/pretend-phone";

const folder = process.env.BOOK_FOLDER ?? "", url = `${process.env.BOOK_SERVER ?? ""}/functions/v1`, password = "correct horse", face = { kind: "face" } as const;
const some = (text: string, scale = 18) => floorTo(parseAmount(text)!, scale);

const leave = (name: string, value: unknown) => {
  writeFileSync(`${folder}/${name}.part`, JSON.stringify(value));
  // In one step, so nobody reads half of it.
  renameSync(`${folder}/${name}.part`, `${folder}/${name}.json`);
};
async function wait(name: string) {
  for (let turn = 0; turn < 3_000 && !existsSync(`${folder}/${name}.json`) && !existsSync(`${folder}/iphone.over`); turn++) await new Promise((resolve) => setTimeout(resolve, 200));
  return JSON.parse(readFileSync(`${folder}/${name}.json`, "utf8"));
}

test("the Telegram app and the iPhone app read each other's moves", { timeout: 900_000 }, async () => {
  const net = new PretendNetwork(), http = (request: Parameters<typeof realHttp>[0]) => (request.url.startsWith(url) ? realHttp(request) : net.http(request));
  net.holdings = new Map([[usdcNear, 100_000_000n], [eth, 1_000_000_000_000_000_000n], [near, 50_000_000_000_000_000_000_000_000n]]);
  const device = async (words?: string[]) => {
    const app = net.app(new PretendPhone(), { server: url, http, who: () => null, patience: async () => undefined });
    await (words ? app.service.restore(words, password) : app.service.create(password));
    net.payTon(app.wallet.account.ton.address, words ? 0n : 20_000_000_000n);
    await app.service.snapshot();
    await app.service.catchUp(true);
    return app;
  };
  const one = await device(), { service, wallet, store } = one, words = await service.backupWords(password);
  const swap = async (from: string, to: string, pay: string) => service.swap(await service.swapQuote({ from, to, pay: some(pay), slippage: 0.005 }), face);

  // One of every kind, as somebody would make them.
  const seen = await swap("USDC", "NEAR", "10");
  net.settle();
  await wallet.refresh();
  await service.saw({ ...(await service.history()).find(({ id }) => id === seen.id)! });
  await service.send(await service.sendQuote({ coin: "USDC", network: showNetwork("base"), address: "0xb9Dbe955A7384beFB90E42860B754a02102B7a00", amount: some("5") }), face);
  const receiver = (await device()).wallet.account.ton.address;
  await service.send(await service.sendQuote({ coin: "GRAM", network: showNetwork("ton"), address: receiver, amount: some("1.5", 9), comment: 'rent, ☂️ "paid"' }), face);
  net.depositAddresses = ["0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97"];
  const place = await service.deposit("USDC", showNetwork("base"));
  net.accounts.set(wallet.account.id, 3_150_000_000_000_000_000_000_000n);
  await service.bringIn(await service.deposit("NEAR", showNetwork("near")), face);
  net.submit = "lost";
  const lost = await swap("ETH", "USDC", "0.1");
  net.submit = "accepted";
  await service.catchUp(true);
  const mine = await store.all(wallet.account.id);
  expect(mine.map(({ kind }) => kind).toSorted()).toEqual(["deposit", "nearDeposit", "send", "send", "swap", "swap"]);
  expect(mine.every((move) => move.inBook === (move.rev ?? 0))).toBe(true);
  leave("1-telegram", { words, account: wallet.account.id, moves: mine.map((move) => JSON.parse(recordOf(move))), lost: lost.id, own: place.address });

  // What the iPhone wrote, field by field. Its own extra fields are read past.
  const theirs = await wait("2-iphone");
  expect(await service.catchUp(true)).toBe(true);
  const have = async (app: typeof one) => new Map((await app.store.all(wallet.account.id)).map((move) => [move.id, move]));
  const here = await have(one);
  expect(theirs.moves.length).toBe(5);
  expect(theirs.moves.some(({ legs: [leg] }: { legs: Record<string, unknown>[] }) => leg.hash && leg.found && leg.told)).toBe(true);
  // A page is never in a record: whoever reads one makes it itself.
  expect(theirs.moves.flatMap(({ legs }: { legs: object[] }) => legs).some((leg: object) => "link" in leg)).toBe(false);
  for (const record of theirs.moves) {
    const read = here.get(record.id);
    expect(read?.elsewhere, record.kind).toBe(true);
    const { hash, found, told, ...rest } = record.legs[0];
    expect(JSON.parse(recordOf(read!)).legs[0]).toEqual(rest);
    expect(JSON.parse(recordOf(read!))).toEqual(JSON.parse(recordOf(readRecord(JSON.stringify(record), record.id, wallet.account.id)!)));
  }
  // The swap service's word for the iPhone's deposit address counts here, and for no other address.
  const [{ address, receipt }] = theirs.moves.find(({ kind }: { kind: string }) => kind === "deposit").legs, center = new OneClick({ http: net.http, clock: net.clock, key: net.venue.publicKey });
  expect([center.hasSigned(receipt, address), center.hasSigned(receipt, place.address)]).toEqual([true, false]);
  // The coin whose last payment on the iPhone got no answer waits here as well.
  const problem = await swap("NEAR", "USDC", "1").then(() => null, (error) => error.problem.kind);
  expect(problem).toBe("stillChecking");
  expect(net.submitted.length).toBe(2);

  // Something changes over here, and the iPhone hears of it.
  net.settle();
  await wallet.refresh();
  await service.catchUp(true);
  const now = await store.all(wallet.account.id), own = now.filter((move) => !move.elsewhere);
  expect(own.filter((move) => stateOf(move) === "done").length).toBeGreaterThan(1);
  leave("3-telegram", { moves: own.map((move) => JSON.parse(recordOf(move))) });

  // A new device with the same seed phrase has all of it, from both apps.
  const next = await have(await device(words));
  expect([...next.keys()].toSorted()).toEqual([...own.map(({ id }) => id), ...theirs.moves.map(({ id }: { id: string }) => id)].toSorted());
  leave("4-telegram", { count: next.size });
});
