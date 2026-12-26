import { describe, expect, test } from "vitest";
import ryme from "../../server/supabase/functions/_shared/ryme.json";
import { rymeFee } from "../src/engine/fee";
import { at, type Json, num, parse, stableText, text } from "../src/engine/json";
import { shareOf } from "../src/engine/offer";
import { type Quote, QuoteError, readQuote, requestBody } from "../src/engine/quote";
import { fromIso } from "../src/engine/clock";
import { engine, gram, send, swap, usdc } from "./engine";
import { PretendNetwork } from "./pretend-network";
import { fixture, requestOf, says, some } from "./support";

const ours = { account: "ryme.near", share: 25 };
const strange = expect.objectContaining({ problem: "strangeFee" });

describe("what comes back with a quote", () => {
  const answer = fixture("quote-dry"), now = fromIso(text(at(answer, "timestamp")))!, request = { ...requestOf(at(answer, "quoteRequest")), fee: ours };
  const read = (fees: Json | undefined, fee: typeof ours | null = ours): Quote => {
    const { appFees: _, ...echo } = at(answer, "quoteRequest") as Record<string, Json>;
    return readQuote({ ...(answer as object), quoteRequest: { ...echo, ...(fees === undefined ? {} : { appFees: fees }) } } as Json, { ...request, fee }, now);
  };
  const fee = (recipient: string, share: number): Json => ({ recipient, fee: num(share) });

  // 1Click keeps half, so Ryme's comes back as the 25 the app speaks of. Never more, also not on the day it stops keeping any, and never to anybody else.
  test("Ryme's own fee and never more than the app says", () => {
    expect(stableText(requestBody(request).appFees!)).toBe('[{"fee":50,"recipient":"ryme.near"}]');
    expect(read([fee("ryme.near", 25)]).share).toBe(25);
    expect(read([fee("ryme.near", 10)]).share).toBe(10);
    expect(read([]).share).toBe(0);
    expect(read(undefined).share).toBe(0);
    const bad: Json[] = [
      [fee("ryme.near", 26)], [fee("ryme.near", 50)], [fee("ryme.near", 25), fee("mallory.near", 1)], [fee("ryme.near", 25), fee("ryme.near", 25)],
      [{ recipient: "ryme.near" }], [fee("ryme.near", -25)], [fee("RYME.near", 25)],
    ];
    for (const fees of bad) expect(() => read(fees), stableText(fees)).toThrow(QuoteError), expect(() => read(fees)).toThrow(strange);
    // Nobody asked for one here.
    expect(() => read([fee("ryme.near", 25)], null)).toThrow(strange);
  });
});

describe("who pays it", () => {
  test("the account is the one the server and the iPhone read", () => {
    expect(rymeFee).toEqual({ account: ryme.feeAccount, share: 25 });
  });

  test("only a swap inside the balance", async () => {
    const net = new PretendNetwork(), app = await engine(net, undefined, { fee: ours }), { wallet, account } = app;
    net.payTon(account.ton.address, 5_000_000_000n);
    const offer = await wallet.prepare(await wallet.estimate(swap()));
    // 0.50% asked, half of it Ryme's, on top of the 0.2% everybody loses here.
    expect(offer.loss).toBeCloseTo(0.007, 9);
    expect(shareOf(offer)).toEqual({ share: expect.closeTo(0.025, 9), rate: expect.closeTo(0.0025, 9) });
    expect(says(offer.gets.amount)).toBe("0.004965");
    await wallet.estimate(send());
    await wallet.estimate(swap("10", undefined, gram));
    await wallet.estimate({ ...swap("1", gram), amount: some("1", 9) });
    await wallet.receive(gram, "ton");
    await wallet.receive(usdc, "base");
    const quotes = net.requests.filter(({ url }) => url.endsWith("/quote")).map(({ body }) => parse(body!));
    expect(quotes.length).toBeGreaterThanOrEqual(7);
    for (const quote of quotes) {
      const staysIn = at(quote, "recipientType") === "INTENTS" && at(quote, "depositType") === "INTENTS";
      expect(at(quote, "appFees") !== undefined, stableText(quote)).toBe(staysIn);
      expect(at(quote, "referral")).toBe("ryme");
    }
  });

  test("a quote says what it takes by itself", async () => {
    const net = new PretendNetwork(), { service, account } = await engine(net, undefined, { fee: ours });
    net.payTon(account.ton.address, 5_000_000_000n);
    await service.open();
    await service.snapshot();
    const quote = await service.swapQuote({ from: "USDC", to: "ETH", pay: some("10", 6), slippage: 0.005 });
    expect([quote.fee, quote.share, quote.shareRate]).toEqual([expect.closeTo(0.07, 9), expect.closeTo(0.025, 9), expect.closeTo(0.0025, 9)]);
    const toGram = await service.swapQuote({ from: "USDC", to: "GRAM", pay: some("10", 6), slippage: 0.005 });
    expect([toGram.share, toGram.shareRate]).toEqual([0, 0]);
  });

  test("a service that keeps none of it stops the swap", async () => {
    const net = new PretendNetwork(), { wallet } = await engine(net, undefined, { fee: ours });
    net.bend = (answer) => ({ ...(answer as object), quoteRequest: { ...(at(answer, "quoteRequest") as object), appFees: [{ recipient: "ryme.near", fee: num(50) }] } }) as Json;
    await expect(wallet.estimate(swap())).rejects.toThrow(strange);
  });
});
