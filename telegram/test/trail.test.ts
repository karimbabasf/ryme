import { beforeEach, describe, expect, it } from "vitest";
import { OneClick } from "../src/engine/one-click";
import { trailOf } from "../src/engine/trail";
import { type Engine, engine, go, newest, send, swap } from "./engine";
import { PretendNetwork, usdcNear } from "./pretend-network";
import { PretendPhone } from "./pretend-phone";

const first = "Ej49Hwzy8g4TnSDbvtRQRMe5WEo2QJMhhNrpHZkXyhn4", second = "4LbLrYXv5Jb7hVPRWVJ6bTtnNyktTvh9RfLLkKZ6LDp8", paid = "0x99e026548446c0442d866b0507590b59e02b1c4bf82f90c10301c9864f206041";
let net: PretendNetwork, app: Engine;

beforeEach(async () => {
  net = new PretendNetwork();
  net.holdings.set(usdcNear, 100_000_000n);
  app = await engine(net, new PretendPhone());
});

const finish = async (details = {}) => {
  const { address } = (await newest(app)).legs[0]!, into = (await newest(app)).into.amount.units;
  net.report(address, "SUCCESS", { amountOut: String(into), nearTxHashes: [first, second], destinationChainTxHashes: [{ hash: paid, explorerUrl: "" }], ...details });
  return address;
};

describe("what a move leaves behind", () => {
  it("is every transaction 1Click names, the address it knows it by, and what it was worth", async () => {
    const { id } = await go(app, send()), address = await finish();
    await app.wallet.refresh();
    const trail = (await app.wallet.trail(id))!;
    expect(trail.marks.map(({ step, network, hash }) => [step, network, hash])).toEqual([["settled", "near", first], ["settled", "near", second], ["paidOut", "base", paid]]);
    expect([trail.references, trail.network]).toEqual([[address], "base"]);
    expect(trail.worth).toBeGreaterThan(0);
  });

  it("stays when a later answer names none, and shows nothing that could not be a hash", async () => {
    const move = await go(app, swap());
    await finish({ nearTxHashes: [first, "<b>call 555</b>", "short", "x".repeat(200)], destinationChainTxHashes: [] });
    await app.wallet.refresh();
    expect((await app.wallet.trail(move.id))!.marks.map(({ hash }) => hash)).toEqual([first]);
  });

  it("is asked for once more when the move is from before it was kept, and then kept", async () => {
    const { id } = await go(app, swap());
    await finish();
    await app.wallet.refresh();
    await app.store.change(id, ({ legs }) => void (delete legs[0]!.settledAs, delete legs[0]!.paidOutAs));
    expect(trailOf(await newest(app)).marks).toEqual([]);
    expect((await app.wallet.trail(id))!.marks).toHaveLength(2);
    expect(trailOf(await newest(app)).marks).toHaveLength(2);
    const asked = net.count("status");
    await app.wallet.trail(id);
    expect(net.count("status")).toBe(asked);
  });

  it("of a move nobody has settled yet says what it can, and no service has to answer", async () => {
    const { id } = await go(app, swap());
    const { references, marks, worth } = (await app.wallet.trail(id))!;
    expect([references.length, marks, worth]).toEqual([1, [], null]);
    expect(await app.wallet.trail("nobody")).toBeNull();
  });
});

it("reads NEAR's plain strings and the other chains' objects", async () => {
  const body = JSON.stringify({ status: "SUCCESS", updatedAt: "2026-12-19T00:00:00Z", swapDetails: { originChainTxHashes: [{ hash: first, explorerUrl: "" }], nearTxHashes: [second], destinationChainTxHashes: [] } });
  const { origins, settlements, payouts } = await new OneClick({ http: async () => ({ status: 200, body: new TextEncoder().encode(body) }), clock: {} as never }).status("a", null);
  expect([origins, settlements, payouts]).toEqual([[first], [second], []]);
});
