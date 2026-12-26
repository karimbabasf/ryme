import { sha256 } from "@noble/hashes/sha2.js";
import { base32, base58, base58xrp, base64url, base64urlnopad, bech32, bech32m, createBase58check } from "@scure/base";
import { initWasm, type WalletCore } from "@trustwallet/wallet-core";
import { beforeAll, describe, expect, it, test } from "vitest";
import { crc16, readAddress, readTon, writeTon } from "../src/engine/addresses";
import { canSend, coin, coins, decimalsOf, offered } from "../src/engine/coins";
import { type NetworkId, networkIds, networksOf, paysOut } from "../src/engine/networks";
import { readPaymentCode } from "../src/engine/payment-code";
import { friend, goodAddresses } from "./support";
import iphoneCoins from "../../Ryme/Resources/coins.json";

const random = (size: number): Uint8Array => crypto.getRandomValues(new Uint8Array(size));
const below = (top: number): number => Math.floor(Math.random() * top);
const pick = <T>(from: readonly T[]): T => from[below(from.length)]!;

let core: WalletCore;
/** Its web build cannot catch its own exceptions: on some broken text it stops for good. Then the next one takes over. */
const spare: WalletCore[] = [];
beforeAll(async () => {
  for (let count = 0; count < 12; count += 1) spare.push((await initWasm()) as WalletCore);
  core = spare.pop()!;
});

const coinNames: Record<NetworkId, string> = {
  eth: "ethereum", base: "base", arb: "arbitrum", op: "optimism", pol: "polygon", avax: "avalancheCChain", bsc: "smartChain", sol: "solana", near: "near", btc: "bitcoin",
  ltc: "litecoin", doge: "dogecoin", bch: "bitcoinCash", zec: "zcash", tron: "tron", cardano: "cardano", sui: "sui", aptos: "aptos", xrp: "xrp", ton: "ton", stellar: "stellar",
};
const typeOf = (network: NetworkId) => (core.CoinType as unknown as Record<string, never>)[coinNames[network]]!;

const forms: Partial<Record<NetworkId, RegExp>> = {
  btc: /^(?:[13].+|bc1q.+|bc1p.{58})$/, ltc: /^(?:[LM].+|ltc1q.+|ltc1p.{58})$/, bch: /^(?:bitcoincash:)?[qp].+$/, zec: /^t[13].+$/, cardano: /^addr1[qzyxvw].+$/, xrp: /^r.+$/,
  ton: /^[A-Za-z0-9_-]{48}$/, sui: /^0x[0-9a-fA-F]{64}$/, aptos: /^0x[0-9a-fA-F]{64}$/,
  near: /^(?:[0-9a-f]{64}|(?=.{1,64}$)[a-z0-9]+(?:[-_.][a-z0-9]+)*\.(?:near|tg))$/,
};
const nobody = ["0x0000000000000000000000000000000000000000", "0x000000000000000000000000000000000000dead", "11111111111111111111111111111111", "intents.near"];

function cardanoBytes(text: string): Uint8Array | null {
  const read = bech32.decodeUnsafe(text.toLowerCase(), 200);
  return read ? (bech32.fromWordsUnsafe(read.words) ?? null) : null;
}

/** What the iPhone app says about an address: Network.swift, word for word, on the same wallet-core. */
function iphone(network: NetworkId, typed: string): string | null {
  let text = typed.trim();
  if (!/^[\x21-\x7e]+$/.test(text)) return null;
  if (["btc", "ltc", "bch", "cardano"].includes(network) && text === text.toUpperCase()) text = text.toLowerCase();
  if (!(forms[network] ?? /^.+$/).test(text) || nobody.includes(text.toLowerCase())) return null;
  if (["near", "sui", "aptos"].includes(network)) return text;
  // These stop it every time: a Zcash or Cardano address of another length or another chain. The iPhone's build says no.
  if (network === "zec" && core.Base58.decode(text)?.length !== 22) return null;
  const ada = network === "cardano" ? cardanoBytes(text) : null;
  if (network === "cardano" && (!ada || ![29, 57].includes(ada.length) || (ada[0]! & 15) !== 1)) return null;
  let known: ReturnType<typeof core.AnyAddress.createWithString>;
  try {
    known = core.AnyAddress.createWithString(text, typeOf(network));
  } catch {
    core = spare.pop()!;
    return null;
  }
  if (!known) return null;
  const spelled = known.description();
  known.delete();
  return networkIds.indexOf(network) < 7 && text !== text.toLowerCase() && text !== spelled ? null : text;
}

/** Worked out here, apart from the library the app asks: there is a point with this y when its x squared is a square. */
const prime = 2n ** 255n - 19n, curve = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
function isPoint(bytes: Uint8Array): boolean {
  const power = (base: bigint, by: bigint): bigint => {
    let result = 1n;
    for (let square = base; by > 0n; by >>= 1n, square = (square * square) % prime) if (by & 1n) result = (result * square) % prime;
    return result;
  };
  const y = bytes.toReversed().reduce((sum, byte) => (sum << 8n) | BigInt(byte), 0n) & (2n ** 255n - 1n), ySquared = (y * y) % prime;
  const xSquared = ((ySquared + prime - 1n) * power((curve * ySquared + 1n) % prime, prime - 2n)) % prime;
  return y < prime && (xSquared === 0n || power(xSquared, (prime - 1n) / 2n) === 1n);
}

/**
 * Three places where this app is stricter. TON: mainnet, the everyday chain, and not the address of nobody. Cardano: a length
 * that fits the kind of address, which wallet-core does not look at. Solana: a wallet, and not an account that a program owns.
 */
const isStricter = (network: NetworkId, text: string): boolean => {
  if (network === "sol") return iphone(network, text) !== null && !isPoint(base58.decode(text));
  if (network === "cardano") {
    const bytes = cardanoBytes(text);
    return bytes !== null && bytes.length > 0 && bytes.length !== (bytes[0]! >> 4 <= 3 ? 57 : 29);
  }
  if (network !== "ton" || !/^[A-Za-z0-9_-]{48}$/.test(text)) return false;
  const bytes = base64urlnopad.decode(text);
  return (bytes[0]! & 0x80) !== 0 || bytes[1] !== 0 || bytes.subarray(2, 34).every((byte) => byte === 0);
};

function agree(network: NetworkId, text: string): boolean {
  const ours = readAddress(network, text), theirs = iphone(network, text);
  if (isStricter(network, text)) expect(ours, `${network} ${text}`).toBeNull();
  else expect(ours, `${network} ${text}`).toBe(theirs);
  return ours !== null;
}

const letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
function mistype(address: string): string {
  const at = below(address.length), wrong = [...address];
  switch (below(5)) {
    case 0: return address.slice(0, at) + address.slice(at + 1);
    case 1: return address.slice(0, at) + pick([...letters]) + address.slice(at);
    case 2: [wrong[at], wrong[(at + 1) % wrong.length]] = [wrong[(at + 1) % wrong.length]!, wrong[at]!]; return wrong.join("");
    case 3: wrong[at] = /[a-z]/.test(wrong[at]!) ? wrong[at]!.toUpperCase() : wrong[at]!.toLowerCase(); return wrong.join("");
    default: wrong[at] = pick([...letters]); return wrong.join("");
  }
}

describe("addresses beside wallet-core", () => {
  it("agree on 400 random wallets per network, and on 10 slips in each", () => {
    let checked = 0, good = 0;
    for (let round = 0; round < 400; round += 1) {
      const wallet = core.HDWallet.create(128, "")!, made = networkIds.map((network) => [network, wallet.getAddressForCoin(typeOf(network))!] as const);
      wallet.delete();
      for (const [network, address] of made) {
        const ours = network === "ton" ? address.replaceAll("+", "-").replaceAll("/", "_") : address;
        expect(agree(network, ours), `${network} ${ours}`).toBe(true);
        good += 1;
        for (let slip = 0; slip < 10; slip += 1) {
          agree(network, mistype(ours));
          checked += 1;
        }
      }
    }
    console.log(`addresses: ${good} good ones and ${checked} mistyped ones, the same answer as wallet-core`);
  }, 120_000);

  /** Good checksums over the wrong thing: other versions, lengths, prefixes and variants. */
  it("agree on 60,000 made-up ones with a right checksum", () => {
    const check58 = createBase58check(sha256), sizes = [19, 20, 20, 20, 21, 32, 33];
    const versions = [0x00, 0x05, 0x16, 0x1e, 0x30, 0x32, 0x41, 0x6f, 0xc4, 0x80];
    const makers: ((network: NetworkId) => string)[] = [
      () => check58.encode(Uint8Array.of(pick([...versions, below(256)]), ...random(pick(sizes)))),
      () => check58.encode(Uint8Array.of(0x1c, pick([0xb8, 0xbd, 0xba, 0x25]), ...random(pick(sizes)))),
      () => {
        const body = Uint8Array.of(pick([0x00, 0x00, 0x05]), ...random(pick(sizes)));
        return base58xrp.encode(Uint8Array.of(...body, ...sha256(sha256(body)).subarray(0, 4)));
      },
      () => pick([bech32, bech32m]).encode(pick(["bc", "ltc", "tb", "addr", "addr_test", "stake"]), [pick([0, 0, 1, 1, 2, 16]), ...bech32.toWords(random(pick([2, 20, 20, 32, 32, 40])))], 200),
      () => bech32.encode(pick(["addr", "addr", "addr", "addr_test", "stake"]), bech32.toWords(Uint8Array.of((below(16) << 4) | pick([0, 1, 1, 1, 2]), ...random(pick([28, 28, 56, 56, 57, 29])))), 200),
      () => base58.encode(random(pick([31, 32, 32, 33]))),
      () => {
        const body = Uint8Array.of(pick([0x30, 0x30, 0x60, 0x90]), ...random(32)), sum = crc16(body);
        return base32.encode(Uint8Array.of(...body, sum & 255, sum >> 8)).replace(/=+$/, "");
      },
      () => {
        const body = Uint8Array.of(pick([0x11, 0x51, 0x91, 0xd1, below(256)]), pick([0, 0, 0xff, 1]), ...random(32)), sum = crc16(body);
        return base64url.encode(Uint8Array.of(...body, sum >> 8, sum & 255));
      },
    ];
    let accepted = 0;
    for (let round = 0; round < 60_000; round += 1) {
      const network = pick(["btc", "ltc", "doge", "bch", "zec", "tron", "cardano", "xrp", "ton", "stellar", "sol"] as const);
      const fitting: Partial<Record<NetworkId, number[]>> = { btc: [0, 3], ltc: [0, 3], doge: [0], bch: [0], zec: [1], tron: [0], cardano: [4], xrp: [2], ton: [7], stellar: [6], sol: [5] };
      if (agree(network, makers[Math.random() < 0.9 ? pick(fitting[network]!) : below(makers.length)]!(network))) accepted += 1;
    }
    console.log(`addresses: 60000 made-up ones, ${accepted} of them good, the same answer as wallet-core`);
    expect(accepted).toBeGreaterThan(5_000);
  });

  test.each(goodAddresses)("%s takes %s", (network, address) => {
    expect(readAddress(network, `  ${address}\n`)).toBe(address);
    expect(agree(network, address)).toBe(true);
    // Nothing hides behind a good address. wallet-core reads text up to the first NUL and calls what it saw good.
    for (const tail of ["\0", "\0evil", " x", "\nx", "é", "?amount=1", "\u202e", "\u200b"]) expect(readAddress(network, address + tail), JSON.stringify(tail)).toBeNull();
  });

  /** 1Click prices a send to a mistyped Dogecoin address as if it were fine, so this is the only check there is. */
  test.each(goodAddresses.filter(([network]) => !["base", "sol", "near", "sui", "aptos"].includes(network)))("%s catches every wrong letter of %s", (network, address) => {
    const body = address.startsWith("bitcoincash:") ? 12 : address.startsWith("addr1") ? 5 : 1;
    for (let index = body; index < address.length; index += 1) {
      for (const swap of /[A-Z]/.test(address[index]!) ? "QPZ" : "qpz7") {
        if (swap !== address[index]) expect(readAddress(network, address.slice(0, index) + swap + address.slice(index + 1)), `${index} ${swap}`).toBeNull();
      }
    }
  });
});

describe("addresses", () => {
  /** The four addresses EIP-55 publishes. */
  test.each(["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb"])(
    "%s carries its EIP-55 checksum", (good) => {
      expect(readAddress("eth", good)).toBe(good);
      expect(readAddress("eth", good.toLowerCase())).toBe(good.toLowerCase());
      expect(readAddress("eth", good.replaceAll("a", "A"))).toBeNull();
    });

  test.each<[NetworkId, string]>([
    ["eth", "5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"], ["eth", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAe"], ["eth", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAedd"], ["eth", "0xg"],
    ["eth", "0X5aaeb6053f3e94c9b9a09f33669435e7ef1beaed"], ["sol", "So1111111111111111111111111111111111111111"], ["sol", friend], ["near", "bob.testnet"], ["near", "Bob.near"], ["near", "bob"],
    ["near", "0xb9dbe955a7384befb90e42860b754a02102b7a00"], ["near", ".near"], ["btc", "bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y"],
    ["btc", "tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx"], ["btc", "LbP9x7rQ9bMSLpCmwbRAhTgjdCiBd6bckX"], ["bch", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"], ["doge", "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"],
    ["sui", "0xe2be6e"], ["eth", ""], ["eth", "0x".padEnd(5000, "a")],
  ])("of another network, or broken, are refused: %s %s", (network, address) => expect(readAddress(network, address)).toBeNull());

  /** wallet-core takes every one of these on the network beside it. Money sent there is lost, or anyone's. */
  test.each<[NetworkId, string]>([
    ["btc", "bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs"], ["btc", "bc1sw50qgdz25j"], ["btc", "bc1pfeessrawgf"], ["bch", "1BpEi6DfDAUFd7GtittLSdBeYJvcoaVggu"], ["bch", "3CWFddi6m4ndiGyKqzYvsFYagqDLPVMTzC"],
    ["bch", "bitcoincash:zpm2qsznhks23z7629mms6s4cwef74vcwvrqekrq9w"], ["cardano", "stake1uyehkck0lajq8gr28t9uxnuvgcqrc6070x3k9r8048z8y5gh6ffgw"],
    ["cardano", "addr1gx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer5pnz75xxcrzqf96k"], ["cardano", "Ae2tdPwUPEZ4YjgvykNpoFeYUxoyhNj2kg8KfKWN2FizsSpLUPv68MpTVDo"],
    ["zec", "tex1s2rt77ggv6q989lr49rkgzmh5slsksa9khdgte"], ["aptos", "0x1"], ["aptos", "0x2"], ["sui", "7d76635fd72cf746499a75f690f55b61c7f4d8b0133ea6e68d38349790247109"],
    ["near", "0xe2be6eab43d91ba7bb366013ff4fe12598ac7be91cb171437d1ee6be6e79843b"], ["near", "7D76635FD72CF746499A75F690F55B61C7F4D8B0133EA6E68D38349790247109"],
    ["near", "NEAR8ySFFoCcoLdfiUkvbMxpBWLFp4cYbbbkgpyDSPYFyLqV3VSk9u"], ["eth", "0x5AAEB6053F3E94C9B9A09F33669435E7EF1BEAED"], ["eth", "0x0000000000000000000000000000000000000000"],
    ["base", "0x000000000000000000000000000000000000dEaD"], ["sol", "11111111111111111111111111111111"], ["near", "intents.near"], ["xrp", "X7AcgcsBL6XDcUb289X4mJ8djcdyKaB5hJDWMArnXr61cqZ"],
  ])("in forms that lose money are refused: %s %s", (network, address) => expect(readAddress(network, address)).toBeNull());

  it("in a QR code's capitals mean the same", () => {
    expect(readAddress("btc", "BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4")).toBe("bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4");
    expect(readAddress("bch", "BITCOINCASH:QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A")).toBe("bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a");
    expect(readAddress("bch", "bitcoincash:QPM2QSZNHKS23Z7629MMS6S4CWEF74VCWVY22GDX6A")).toBeNull();
  });

  it("narrow the networks", () => {
    expect(networksOf(friend)).toEqual(["eth", "base", "arb", "op", "pol", "avax", "bsc"]);
    expect(networksOf("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).toEqual(["btc"]);
    expect(networksOf("DthyUX7rv21PviTywBahMQFQU3kPPNqh6JF9a59zuNVu")).toEqual(["sol"]);
    expect(networksOf("root.near")).toEqual(["near"]);
    expect(networksOf("rhw3JrnNFwXK1W3GYwewHr3ukCYGiBh9Sa")).toEqual(["xrp"]);
    expect(networksOf("hello")).toEqual([]);
  });
});

describe("a TON address", () => {
  const mainnet = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P";
  const tagged = (tag: number, chain = 0) => {
    const body = Uint8Array.of(tag, chain, ...base64urlnopad.decode(mainnet).subarray(2, 34)), sum = crc16(body);
    return base64urlnopad.encode(Uint8Array.of(...body, sum >> 8, sum & 255));
  };

  it("is one place under two spellings", () => {
    const bounceable = tagged(0x11);
    expect(bounceable.startsWith("EQ")).toBe(true);
    expect(readTon(bounceable)).toEqual({ raw: readTon(mainnet)!.raw, bounceable: true });
    expect(readTon(mainnet)!.bounceable).toBe(false);
    expect(writeTon(readTon(bounceable)!.raw)).toBe(mainnet);
  });

  it("for the testnet is refused, and so are the masterchain, the address of nobody and the raw form", () => {
    for (const bad of [tagged(0x91), tagged(0xd1), tagged(0x11, 0xff), tagged(0x12), readTon(mainnet)!.raw, "UQ".padEnd(48, "A")]) expect(readAddress("ton", bad), bad).toBeNull();
    expect(readAddress("ton", "EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c")).toBeNull();
  });
});

describe("a payment code", () => {
  const contract = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  it("for a token gives the person and never the contract", () => {
    expect(readPaymentCode(`ethereum:${contract}@8453/transfer?address=${friend}&uint256=25000000`)).toEqual({ address: friend, network: "base" });
    expect(readPaymentCode(`ethereum:${friend}@8453?value=1`)).toEqual({ address: friend, network: "base" });
    expect(readPaymentCode(`ethereum:pay-${friend}`)).toEqual({ address: friend });
  });

  test.each([`ethereum:${contract}@8453/approve?address=${friend}&uint256=1`, `ethereum:${contract}@8453/transfer?uint256=25000000`])("this app cannot do is no address: %s", (code) => {
    expect(networksOf(readPaymentCode(code).address)).toEqual([]);
  });

  it("says so when a code asks for a memo that can't go along, and never drops it", () => {
    const xrp = "rPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY", sol = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
    for (const code of [
      `xrpl:${xrp}?dt=12345`, `${xrp}?dt=12345`, `ripple:${xrp}?amount=5&DT=1`, `xrp:${xrp}?destination_tag=7`, `xrp:${xrp}?destinationTag=7`, `xrp:${xrp}?tag=7`,
      `solana:${sol}?amount=1&reference=${sol}`, `solana:${sol}?memo=order%20551`, `solana:${sol}?%6demo=5`, `solana:${sol}?amount=1?memo=5`, `solana:${sol}?amount=1;memo=5`,
      `bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?req-somethingnew=50`, `stellar:GA5XIGA5C7QTPTWXQHY6MCJRMTRZDOSHR6EFIBNDQTCQHG262N4GGKTM?memo_id=4`, `ethereum:${friend}@1?payment_id=77`,
      `ethereum:${contract}@8453/transfer?address=${friend}&uint256=1&reference=9`, "ton:UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_t4v?text=551",
    ]) expect(readPaymentCode(code).hasMemo, code).toBe(true);
    // What only the payer reads never travels, and an empty memo asks for nothing.
    for (const code of [`solana:${sol}?amount=1&label=Shop&message=Thanks`, `xrpl:${xrp}?dt=`, `solana:${sol}`, sol, "bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=1&label=memo"]) expect(readPaymentCode(code).hasMemo, code).toBeUndefined();
  });

  it("names a network the app does not know, which matches nothing", () => expect(readPaymentCode(`ethereum:${friend}@99999`)).toEqual({ address: friend, network: "99999" }));

  it("on TON keeps the comment an exchange needs, and is no address when it is for a token", () => {
    const place = "UQCQWe8txoUHU0psTzbpjg_oVMiHQGgqX7-XbYNRVJRtLE1P";
    expect(readPaymentCode(`ton://transfer/${place}?amount=1000000000&text=memo%20123`)).toEqual({ address: place, network: "ton", comment: "memo 123" });
    expect(readPaymentCode(`ton://transfer/${place}`)).toEqual({ address: place, network: "ton" });
    expect(networksOf(readPaymentCode(`ton://transfer/${place}?jetton=EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs&amount=1`).address)).toEqual([]);
  });

  it("wraps other addresses, and a plain one stays as it is", () => {
    expect(readPaymentCode("bitcoin:bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq?amount=1").address).toBe("bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq");
    for (const [, address] of goodAddresses) expect(readPaymentCode(address.replace("bitcoincash:", "")).address).toBe(address.replace("bitcoincash:", ""));
  });
});

describe("the coin table", () => {
  it("is the iPhone app's, with GRAM kept on its own chain", () => {
    expect(coins.map((one) => ({ ...one, assets: one.assets.map(({ native: _, ...asset }) => asset) }))).toEqual(iphoneCoins);
    expect(coins.flatMap((one) => one.assets).filter((asset) => asset.native).map((asset) => asset.network)).toEqual(["ton"]);
  });

  it("is whole", () => {
    expect(coins).toHaveLength(25);
    const ids = coins.flatMap((one) => one.assets.map((asset) => asset.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const one of coins) {
      const networks = offered(one).map((asset) => asset.network);
      expect(new Set(networks).size).toBe(networks.length);
      expect(networks.length).toBeGreaterThan(0);
      expect(one.assets.some((asset) => asset.id === one.receives)).toBe(true);
      expect(one.market === undefined).toBe(["USDC", "USDT"].includes(one.symbol));
      for (const asset of one.assets) {
        expect(asset.id).toMatch(/^nep(141|245):/);
        if (asset.credits) expect(one.assets.some((other) => other.id === asset.credits && other.decimals === asset.decimals)).toBe(true);
      }
    }
    expect(decimalsOf(coin("USDC")!)).toBe(18);
  });

  it("sends nothing where a memo would be lost, except GRAM, which leaves from the wallet's own address", () => {
    for (const symbol of ["XRP", "XLM"]) expect(offered(coin(symbol)!).filter(canSend)).toEqual([]);
    expect(offered(coin("USDT")!).filter(canSend).map((asset) => asset.network)).not.toContain("ton");
    expect(offered(coin("GRAM")!).filter(canSend).map((asset) => asset.network)).toEqual(["ton"]);
    expect(networkIds.filter((id) => !paysOut(id))).toEqual(["xrp", "ton", "stellar"]);
  });
});
