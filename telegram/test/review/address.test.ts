import { describe, expect, it, test } from "vitest";
import { networksOf } from "../../src/engine/networks";
import { readAddress } from "../../src/engine/addresses";
import { readPaymentCode } from "../../src/engine/payment-code";
import { contracts } from "../../src/engine/contracts";
import { showNetwork } from "../../src/engine/show";
import { cleanComment, place } from "../../src/engine/spend";
import { engine, send } from "../engine";
import { PretendNetwork, usdcBase } from "../pretend-network";
import { friend, goodAddresses, problem, some } from "../support";

/** Where money may be sent. Red means the finding is there. */
describe("F6. A place nobody can spend from is not a receiver", () => {
  /**
   * Explorers show token accounts beside wallets, and both are 32 bytes. Asked with dry quotes on 2026-12-19: 1Click quotes USDC to
   * this one, a real one, with withdrawFee 160524, to the unit the fee of a wallet that was never used. A wallet that holds USDC
   * pays 10003. So it opens an account that belongs to the token account, and no key signs for that.
   */
  test.each([["a USDC token account", "2ocS3orPq3jyszjsJ4NozKWyhdotr3csDjAizmkj65aH"]])("%s on Solana: %s", (_, account) => {
    expect(readAddress("sol", "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9")).not.toBeNull();
    expect(readAddress("sol", account)).toBeNull();
  });

  /** 8 of 27 widely held tokens I could name are not on 1Click's list of 2026-12-19, and that list is the whole check (spend.ts:118). */
  test.each([
    ["USDT on Base", "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2"], ["USDC.e on Polygon", "0x2791bca1f2de4661ed88a30c99a7a9449aa84174"], ["USDC.e on Arbitrum", "0xff970a61a04b1ca14834a43f5de4533ebddb5cc8"],
    ["USDC.e on Optimism", "0x7f5c764cbc14f9669b88837ca1490cca17c31607"], ["USDC.e on Avalanche", "0xa7d7079b0fead91f3e65f86e8915cb59c1a4c664"], ["USDbC on Base", "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca"],
    ["DAI on Base", "0x50c5725949a6f0c72e6c4a641f24049a917db0cb"], ["WBNB", "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c"],
  ])("the contract of %s", async (_, contract) => {
    const net = new PretendNetwork(), { wallet } = await engine(net);
    net.holdings.set(usdcBase, 50_000_000n);
    expect(await wallet.estimate(send("25", contract)).then(() => "quoted", (error: Error) => error.message)).toBeOneOf(["tokenContract", "badAddress"]);
  });
});

describe("F6. And the list that names them", () => {
  it("has whole addresses in it, none of which is a person in the tests or a wallet's own", () => {
    expect(contracts.size).toBe(68);
    for (const one of contracts) expect(one).toMatch(/^0x[0-9a-f]{40}$|^[1-9a-z]{43,44}$/);
    for (const [, good] of goodAddresses) expect(contracts.has(place(good))).toBe(false);
  });

  it("is told apart from a mistyped address, on every network and in every spelling", async () => {
    const net = new PretendNetwork(), { service } = await engine(net);
    net.holdings.set(usdcBase, 50_000_000n);
    await service.open();
    await service.snapshot();
    const ask = (network: "base" | "sol" | "bsc", address: string) => problem(service.sendQuote({ coin: "USDC", network: showNetwork(network), address, amount: some("25", 6) }));
    expect(await ask("base", "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174")).toEqual({ kind: "coinAddress" });
    expect(await ask("sol", "So11111111111111111111111111111111111111112")).toEqual({ kind: "coinAddress" });
    expect(await ask("sol", "2ocS3orPq3jyszjsJ4NozKWyhdotr3csDjAizmkj65aH")).toEqual({ kind: "badAddress" });
  });

  /** 98 of 100 single wrong letters passed before, because Solana has no checksum. */
  it("and the curve also catches half of the mistyped Solana addresses", () => {
    const good = "DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu", letters = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    const typos = [...good].flatMap((_, at) => [...letters].filter((letter) => letter !== good[at]).map((letter) => good.slice(0, at) + letter + good.slice(at + 1)));
    const passed = typos.filter((typo) => readAddress("sol", typo) !== null).length / typos.length;
    expect(passed).toBeGreaterThan(0.4);
    expect(passed).toBeLessThan(0.56);
  });
});

describe("Low", () => {
  const contract = "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", person = friend.slice(2).toLowerCase();
  test.each([
    `ethereum:${contract}@137?data=0xa9059cbb${person.padStart(64, "0")}${"17d7840".padStart(64, "0")}`,
    `ethereum:${contract}?function=transfer(address ${friend}, uint 25000000)`,
    `polygon:${contract}@137?value=0&data=0xa9059cbb${person.padStart(64, "0")}`,
    `ethereum:${contract}@137/approve?address=${friend}`,
  ])("L. a code that calls a contract is not an address: %s", (code) => {
    expect(networksOf(readPaymentCode(code).address)).toEqual([]);
  });

  /** The same form under a wallet's own name for the network, or with no name at all: the person, never the contract before them. */
  test.each([`polygon:${contract}@137/transfer?address=${friend}&uint256=25000000`, `${contract}@137/transfer?address=${friend}`])("L. a transfer code names the person: %s", (code) => {
    expect(readPaymentCode(code)).toEqual({ address: friend, network: "pol" });
  });

  /** Copied from a web page, "123456" can carry one of these. The review shows 123456, and the exchange reads something else. */
  test.each([["a zero width space", "\u200b"], ["a word joiner", "\u2060"], ["a soft hyphen", "\u00ad"], ["a zero width joiner", "\u200d"], ["a variation mark", "\ufe0f"], ["a Hangul filler", "\u3164"], ["a tag letter", "\u{e0031}"], ["an invisible plus", "\u2064"]])("L. a comment loses %s", (_, hidden) => {
    for (const typed of [`123${hidden}456`, `${hidden}123456`, `123456${hidden}`, `123${hidden}${hidden}456`]) expect(cleanComment(typed)).toBe("123456");
  });
  it("L. and keeps what holds an emoji or a word together", () => {
    for (const typed of ["for lunch \u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u2764\ufe0f thanks", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", "two\nlines"]) expect(cleanComment(typed)).toBe(typed);
  });
});

describe("Sound", () => {
  /** My own list, apart from the one the engine was tested with: what looks right on a network and is not. */
  test.each([
    ["btc", "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn"], ["btc", "2MzQwSSnBHWHqSAqtTVQ6v47XtaisrJa1Vc"], ["btc", "bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080"], ["btc", "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3t4"],
    ["btc", "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh"], ["ltc", "ltcmweb1qq0"], ["ltc", "3MSvaVbVFFLML86rt5eqgA9SvW23upaXdY"], ["doge", "nUtMFED2iPdgMbQLwHVpZVoTvRLYFYrCkT"], ["doge", "DM3GzLVoMfJcMHJvvdyQnvLF94KAUtFpjX"],
    ["bch", "bchtest:qpm2qsznhks23z7629mms6s4cwef74vcwvqcw003ap"], ["bch", "bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6b"], ["tron", "41a614f803b6fd780986a42c78ec9c7f77e6ded13c"], ["tron", "TWCB54NKsrMmH9pGjis2imz1QkBw2x3iYN"],
    ["near", "alice.testnet"], ["near", "a..near"], ["near", "-a.near"], ["near", "aurora"], ["near", "xn--e1afmkfd.near "+"x"], ["near", "аlice.near"], ["eth", "0xb9Dbe955A7384beFB90E42860B754a02102B7a0O"], ["eth", "0xB9dbe955A7384beFB90E42860B754a02102B7a00"],
    ["base", "ethereum:0xb9Dbe955A7384beFB90E42860B754a02102B7a00"], ["ton", "0QCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P"], ["ton", "Ef8zMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM0vF"], ["ton", "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1Q"],
    ["cardano", "addr_test1vz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzerspjrlsz"], ["zec", "ztestsapling1qqqq"], ["zec", "tmGys6dBuEGjch5LFnhdo5gpSa7jiNRWse6"], ["sol", "2ocS3orPq3jyszjsJ4NozKWyhdotr3csDjAizmkj65a"], ["sui", "0xE2be6eab43d91ba7bb366013ff4fe12598ac7be91cb171437d1ee6be6e79843"],
  ] as const)("%s refuses %s", (network, address) => expect(readAddress(network, address)).toBeNull());

  it("a letter that only looks right never passes on any network", () => {
    for (const [good, network] of [[friend, "base"], ["alice.near", "near"], ["UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P", "ton"]] as const) {
      expect(readAddress(network, good)).toBe(good);
      for (const [letter, twin] of [["a", "а"], ["e", "е"], ["0", "０"], ["B", "В"], ["c", "ϲ"]] as const) {
        if (good.includes(letter)) expect(networksOf(good.replace(letter, twin))).toEqual([]);
      }
      for (const hidden of ["\u200b", "\u202e", "\u00ad", "\u2060"]) expect(networksOf(good.slice(0, 5) + hidden + good.slice(5))).toEqual([]);
    }
  });
});
