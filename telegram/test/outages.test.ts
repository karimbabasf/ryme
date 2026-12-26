import { beforeEach, describe, expect, it, test, vi } from "vitest";
import { minutes, seconds } from "../src/engine/clock";
import { parse } from "../src/engine/json";
import { readOutages, statusPage } from "../src/engine/outages";
import { GET } from "../server/outages";
import { asProblem, stopsReceive, stopsSend, stopsSwap } from "../src/ui/outages";
import { reason, sentence } from "../src/ui/words";
import type { Coin, Outage } from "../src/wallet";
import { byFace, type Engine, engine, swap } from "./engine";
import type { PretendNetwork } from "./pretend-network";
import { Gate, tick } from "./pretend-phone";

/** Word for word what the status page said on 2026-12-25, with the resolved ones cut to one. */
const real = `{"activeIncidentCount":1,"activeIncidents":[{"id":"e07df924-0417-4fdf-868c-826621c81eee","scopeType":"chain","scopeValue":"ton","direction":"*","status":"active","createdAt":"2026-12-24T10:22:53.784Z","updatedAt":"2026-12-24T10:22:53.784Z"}],"recentlyResolved":[{"id":"fdd105e6","scopeType":"chain","scopeValue":"eth","direction":"deposit","createdAt":"2026-12-24T07:52:36.178Z","resolvedAt":"2026-12-24T08:47:35.970Z"}]}`;
const ton: Outage = { of: { id: "ton", name: "TON" }, way: "both", since: Date.parse("2026-12-24T10:22:53.784Z") };
const incident = (scopeType: string, scopeValue: string, direction = "*", status = "active") => ({ scopeType, scopeValue, direction, status, createdAt: "2026-12-24T10:22:53.784Z" });

const here = (query = "") => new Request(`https://ryme.example/api/outages${query}`);

describe("the status page of NEAR Intents", () => {
  it("is read as it is", () => expect(readOutages(parse(real))).toEqual([ton]));

  it("has a way in and a way out", () =>
    expect(readOutages({ activeIncidents: [incident("chain", "eth", "deposit"), incident("chain", "BASE", "withdraw")] })).toEqual([
      { of: { id: "eth", name: "Ethereum" }, way: "in", since: ton.since },
      { of: { id: "base", name: "Base" }, way: "out", since: ton.since },
    ]));

  it("can close everything, or every way in and out", () =>
    expect(readOutages({ activeIncidents: [incident("intents", ""), incident("chain_all", "*")] })?.map(({ of }) => of)).toEqual(["all", "networks"]));

  it("says nothing about what this app can't be sure of", () =>
    expect(readOutages({ activeIncidents: [incident("bridge", "poa"), incident("token", "nep141:x"), incident("address", "x"), incident("chain", "xlayer"), incident("chain", "ton", "sideways"), incident("chain", "ton", "*", "resolved"), "ton", null] })).toEqual([]));

  test.each(["{}", "[]", "null", '{"activeIncidents":"none"}', '"operational"'])("that says %s has said nothing", (text) => expect(readOutages(parse(text))).toBeNull());
});

describe("Ryme's own address", () => {
  it("passes it on and lets it be kept for half a minute", async () => {
    const asked = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(real));
    const answer = await GET(here());
    expect([answer.status, await answer.text(), asked.mock.calls[0]![0]]).toEqual([200, real, statusPage]);
    expect(answer.headers.get("Vercel-CDN-Cache-Control")).toMatch(/^max-age=30\b/);
    asked.mockResolvedValue(new Response("busy", { status: 503 }));
    expect([(await GET(here())).status, (await GET(here())).headers.get("Cache-Control")]).toEqual([502, "no-store"]);
    asked.mockRestore();
  });

  it("asks nobody for an address that only makes the kept answer useless", async () => {
    const asked = vi.spyOn(globalThis, "fetch");
    expect((await GET(here("?1"))).status).toBe(404);
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });
});

describe("whom it stops", () => {
  const coin = (symbol: string, crosses?: string) => ({ id: symbol, symbol, ...(crosses ? { crosses } : {}) }) as Coin;
  const usdc = coin("USDC"), btc = coin("BTC"), gram = coin("GRAM", "ton"), near = coin("NEAR"), on = (id: string) => ({ id, name: id, canSend: true, takesComment: false });
  const only = (way: Outage["way"]): Outage[] => [{ ...ton, way }];

  it("is a swap of GRAM, which crosses TON here, and no other", () => {
    expect([stopsSwap([ton], usdc, gram), stopsSwap([ton], gram, usdc), stopsSwap([ton], usdc, btc)]).toEqual([ton, ton, null]);
    expect([stopsSwap(only("in"), usdc, gram), stopsSwap(only("out"), gram, usdc)]).toEqual([null, null]);
    expect(stopsSwap([{ of: "networks", way: "both", since: null }], usdc, btc)).toBeNull();
    expect(stopsSwap([{ of: "all", way: "both", since: null }], usdc, btc)).not.toBeNull();
  });

  it("is what NEAR Intents carries over that network, and never what leaves the wallet's own address", () => {
    expect([stopsSend([ton], usdc, on("ton")), stopsSend([ton], usdc, on("base")), stopsSend([ton], gram, on("ton")), stopsSend(only("in"), usdc, on("ton"))]).toEqual([ton, null, null, null]);
    expect([stopsReceive([ton], usdc, on("ton")), stopsReceive([ton], gram, on("ton")), stopsReceive(only("out"), usdc, on("ton")), stopsReceive([ton], usdc, null)]).toEqual([ton, null, null, null]);
    expect(stopsReceive([{ ...ton, of: { id: "near", name: "NEAR" } }], near, on("near"))).toBeNull();
  });

  it("is told who is closed, what that means and that the money is safe", () => {
    expect(reason(asProblem(ton, usdc, gram), "Face ID")).toBe("TON is paused on NEAR Intents right now, so GRAM can't be swapped. Your money is safe, and the price comes back by itself.");
    expect(reason(asProblem(ton), "Face ID")).toMatch(/^TON is paused on NEAR Intents right now, so nothing can be sent there\. Your money is safe/);
    expect(sentence(asProblem({ of: "all", way: "both", since: null }), "Face ID", true)).toBe("Your money has not moved. NEAR Intents is paused right now. Your balance has not changed. Try again later.");
  });
});

describe("in the wallet", () => {
  let app: Engine, net: PretendNetwork;
  beforeEach(async () => {
    app = await engine();
    net = app.net;
  });

  it("is asked for twice a minute at most, stands through a short silence, and goes when nobody says it any more", async () => {
    net.incidents = [incident("chain", "ton")];
    expect(await app.service.outages()).toEqual([ton]);
    net.incidents = [];
    expect([await app.service.outages(), net.count("outages")]).toEqual([[ton], 1]);
    net.now += seconds(31);
    net.silent.add("outages");
    expect(await app.service.outages()).toEqual([ton]);
    net.now += minutes(6);
    expect(await app.service.outages()).toEqual([]);
  });

  it("never stands between a person and a price that comes", async () => {
    net.incidents = [incident("intents", ""), incident("chain_all", "*"), incident("chain", "ton")];
    await app.service.snapshot();
    expect(await app.service.outages()).toHaveLength(3);
    const move = await app.wallet.approve(await app.wallet.estimate(swap()), byFace);
    expect(move.legs[0]!.state).toBe("moving");
  });
});

describe("how long somebody waits", () => {
  let app: Engine, net: PretendNetwork;
  beforeEach(async () => {
    app = await engine();
    net = app.net;
  });

  it("is not for the list of coins, once there was one: a price to look at takes the last, and the yes a new one", async () => {
    await app.wallet.estimate(swap());
    net.now += minutes(2);
    const list = new Gate();
    net.slow.set("tokens", list);
    const seen = await app.wallet.estimate(swap());
    expect(net.count("tokens")).toBe(2);
    let isDone = false;
    const move = app.wallet.approve(seen, byFace).finally(() => (isDone = true));
    for (let turn = 0; turn < 50; turn += 1) await tick();
    expect(isDone).toBe(false);
    await list.open();
    expect((await move).legs[0]!.state).toBe("moving");
    expect(net.count("tokens")).toBe(2);
  });

  it("is not for a list older than an hour", async () => {
    await app.wallet.estimate(swap());
    net.now += minutes(61);
    net.silent.add("tokens");
    await expect(app.wallet.estimate(swap())).rejects.toThrow("No answer");
  });

  it("is for the other devices and the last price side by side, and what they say comes first", async () => {
    const seen = await app.wallet.estimate(swap()), book = new Gate(), before = net.count("quote");
    const move = app.wallet.approve(seen, byFace, undefined, undefined, null, () => book.wait());
    for (let turn = 0; turn < 50; turn += 1) await tick();
    expect(net.count("quote") - before).toBe(1);
    expect(net.count("submit-intent")).toBe(0);
    await book.open();
    expect((await move).legs[0]!.state).toBe("moving");
  });

  it("pays no address that another device turns out to have paid while the price was on its way", async () => {
    const first = await app.wallet.approve(await app.wallet.estimate(swap("1")), byFace);
    net.settle();
    await app.wallet.refresh();
    const paid = first.legs[0]!, seen = await app.wallet.estimate(swap("2")), { store } = app;
    const others = [{ ...structuredClone(first), id: "from-elsewhere", elsewhere: true as const, out: { ...first.out, symbol: "NEAR" } }];
    const all = store.all.bind(store);
    let isTold = false;
    // It was another coin, so nothing else holds this one back. Only the look brings the record, and the price that came meanwhile names the same address again.
    vi.spyOn(store, "all").mockImplementation(async (id) => (isTold ? [...(await all(id)).filter((one) => one.id !== first.id), ...others] : (await all(id)).filter((one) => one.id !== first.id)));
    net.depositAddresses = [paid.address];
    await expect(app.wallet.approve(seen, byFace, undefined, undefined, null, async () => void (isTold = true))).rejects.toMatchObject({ problem: "strangeAddress" });
    expect(net.count("submit-intent")).toBe(1);
  });
});
