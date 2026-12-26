import { type Json, num as number, text } from "../../engine/json";
import { coinsEn as written, shortAddress } from "../../ui/format";
import { has, re } from "../pattern";
import type { Web } from "../web";
import { type Chain, chainName, prettyOn } from "./chain";
import { foreignLine, foreignMethod, foreignSymbol } from "./foreign";
import { dig, hexUnits, isNone, remarkAt, rows, type Said, saidTime, textAt, unitsAt } from "./json";
import { knownTokens } from "./known";
import { type ChainPlace, ChainRead, type ChainReader, firstOf, noAnswer, notFound, orNull, type Tag, type Token, type Tokens } from "./read";

interface Node {
  readonly url: string;
  readonly spare: readonly string[];
  /** A node that also plays a transaction back, which is the only way to see coins paid out from inside a contract. */
  readonly trace?: string;
  /** The chain's coin as a token. Its contract announces wraps in a way of its own. */
  readonly wrapped: string;
  readonly id: number;
  readonly index?: string;
}

const nodes: Partial<Record<Chain, Node>> = {
  eth: { url: "https://eth.drpc.org", spare: ["https://ethereum-rpc.publicnode.com"], trace: "https://eth.drpc.org", wrapped: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", id: 1, index: "https://eth.blockscout.com" },
  base: {
    url: "https://mainnet.base.org", spare: ["https://base-rpc.publicnode.com", "https://base.drpc.org"], trace: "https://base.drpc.org", wrapped: "0x4200000000000000000000000000000000000006", id: 8453,
    index: "https://base.blockscout.com",
  },
  arb: { url: "https://arb1.arbitrum.io/rpc", spare: ["https://arbitrum.drpc.org"], wrapped: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", id: 42161, index: "https://arbitrum.blockscout.com" },
  op: { url: "https://mainnet.optimism.io", spare: ["https://optimism.drpc.org"], trace: "https://optimism.drpc.org", wrapped: "0x4200000000000000000000000000000000000006", id: 10, index: "https://explorer.optimism.io" },
  pol: {
    url: "https://polygon.drpc.org", spare: ["https://polygon-bor-rpc.publicnode.com"], trace: "https://polygon.drpc.org", wrapped: "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270", id: 137, index: "https://polygon.blockscout.com",
  },
  avax: { url: "https://api.avax.network/ext/bc/C/rpc", spare: ["https://avalanche.drpc.org"], trace: "https://avalanche.drpc.org", wrapped: "0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7", id: 43114 },
  bsc: { url: "https://bsc-dataseed.bnbchain.org", spare: ["https://bsc-rpc.publicnode.com"], trace: "https://bsc.drpc.org", wrapped: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c", id: 56 },
};
export const wrappedOn = (chain: Chain): string | undefined => nodes[chain]?.wrapped;
export const evmId = (chain: Chain): number | undefined => nodes[chain]?.id;

const topics = {
  transfer: "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", approval: "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925",
  deposit: "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c", withdrawal: "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65",
  single: "0xc3d58168c5ae7397731d063d5bbf3d657854427343f4c083240f7aacaa2d0f62",
};
const methods: ReadonlyMap<string, string> = new Map(Object.entries({
  "0xa9059cbb": "transfer", "0x23b872dd": "transferFrom", "0x095ea7b3": "approve", "0xd0e30db0": "deposit", "0x2e1a7d4d": "withdraw", "0x3593564c": "execute", "0x24856bc3": "execute", "0xac9650d8": "multicall",
  "0x5ae401dc": "multicall",
}));
const hour = 3_600_000;

/** The seven EVM chains, over their own public nodes. */
export class EvmReader implements ChainReader {
  private readonly web: Web;
  constructor(web: Web) {
    this.web = web;
  }

  // A transaction

  async transaction(hash: string, chain: Chain): Promise<ChainRead> {
    const { web } = this, node = nodes[chain]!;
    const { tx, url } = await firstOf([node.url, ...node.spare].map((url) => async () => ({ tx: (await this.call(url, "eth_getTransactionByHash", [hash])) ?? notFound(), url })), web.clock);
    const from = textAt(tx, "from") ?? noAnswer(), read = new ChainRead({ sender: from, contract: textAt(tx, "to") });
    const input = textAt(tx, "input") ?? "0x", value = unitsAt(tx, "value") ?? 0n, isPlain = input === "0x" || read.contract === null;
    const receipt = dig(tx, "blockNumber") === null ? null : await firstOf([url, ...node.spare, node.url].map((one) => async () => (await this.call(one, "eth_getTransactionReceipt", [hash])) ?? notFound()), web.clock);
    const method = isPlain ? Promise.resolve(null) : this.method(input), block = textAt(receipt, "blockNumber");
    if (receipt === null || block === null) {
      read.status = { kind: "pending" };
      if (value > 0n) read.move("", value, from, read.contract);
      read.method = await method;
      return read;
    }
    const time = orNull(this.call(url, "eth_getBlockByNumber", [block, false]));
    read.fee = (unitsAt(receipt, "gasUsed") ?? 0n) * (unitsAt(receipt, "effectiveGasPrice") ?? 0n) + (unitsAt(receipt, "l1Fee") ?? 0n);
    const logs = rows(receipt, "logs");
    if (textAt(receipt, "status") === "0x0") read.status = { kind: "failed", reason: await this.reason(tx, receipt, chain) };
    else {
      readLogs(logs, node, read);
      // Coins that a contract pays out leave no note of their own. A transaction that only sent some has no contract at work.
      if (logs.length > 0 || !isPlain) await this.readCoins(tx, value, block, node, read);
      else read.move("", value, from, read.contract);
      if (read.contract === null) read.sentence = `Put a new contract on ${chainName(chain)}.`;
      if (read.changes.length === 0 && read.sentence === null) await this.readPermission(logs, from, chain, read);
    }
    const seconds = unitsAt(await time, "timestamp");
    read.date = saidTime(seconds === null ? null : Number(seconds));
    read.method = await method;
    return read;
  }

  /** The chain's own coin, from a replay of the transaction. Without one, from what the sender had before and after. */
  private async readCoins(tx: Said, value: bigint, block: string, node: Node, read: ChainRead): Promise<void> {
    const from = read.sender!, hash = dig(tx, "hash");
    if (node.trace !== undefined && hash !== undefined) {
      const played = await orNull(this.call(node.trace, "debug_traceTransaction", [hash, { tracer: "callTracer" }]));
      if (played !== null && dig(played, "from") !== undefined) {
        let left = 4000;
        const walk = (step: Said): void => {
          left -= 1;
          const kind = textAt(step, "type");
          if (left <= 0 || dig(step, "error") !== undefined || kind === null) return;
          const units = ["CALL", "CREATE", "CREATE2", "SELFDESTRUCT"].includes(kind) ? (unitsAt(step, "value") ?? 0n) : 0n;
          if (units > 0n) read.move("", units, textAt(step, "from")?.toLowerCase() ?? null, textAt(step, "to")?.toLowerCase() ?? null);
          for (const inner of rows(step, "calls")) walk(inner);
        };
        walk(played);
        return;
      }
    }
    if (value > 0n) read.move("", value, from, read.contract);
    const height = hexUnits(block), nonce = unitsAt(tx, "nonce");
    if (height === null || height <= 0n || nonce === null) return;
    const before = `0x${(height - 1n).toString(16)}`;
    const look = await orNull(firstOf([node.url, ...node.spare].map((url) => async () => {
      const [then, now, count] = await Promise.all([this.call(url, "eth_getBalance", [from, before]), this.call(url, "eth_getBalance", [from, block]), this.call(url, "eth_getTransactionCount", [from, block])]);
      return { difference: (unitsAt(now) ?? noAnswer()) - (unitsAt(then) ?? noAnswer()), sent: unitsAt(count) ?? noAnswer() };
    }), this.web.clock));
    // Only when this was the last thing the sender did in that block, or the difference is about something else as well.
    if (look === null || look.sent !== nonce + 1n) {
      read.unknowns.push("Coins paid out from inside the contract could not be read.");
      return;
    }
    const paidOut = look.difference + (read.fee ?? 0n) + value;
    if (paidOut > 0n) read.changes.push({ owner: from, asset: "", units: paidOut });
  }

  /** Nothing moved, and yet something can have been agreed to that lets coins move later. */
  private async readPermission(logs: readonly Json[], from: string, chain: Chain, read: ChainRead): Promise<void> {
    for (const log of logs) {
      const contract = textAt(log, "address")?.toLowerCase(), marks = rows(log, "topics").map(text), units = wordAt(textAt(log, "data"), 0);
      if (contract === undefined || marks.length !== 3 || marks[0] !== topics.approval || addressOf(marks[1]) !== from || units === null) continue;
      const spender = addressOf(marks[2]);
      if (spender === null) continue;
      const token: Token | undefined = knownTokens[chain]?.get(contract) ?? (await this.tokens([contract], chain)).get(contract);
      const name = (await this.tags([spender], chain)).get(spender)?.name ?? shortAddress(prettyOn(chain, spender)), symbol = token?.symbol ?? "a token", scale = token?.decimals ?? null;
      if (units === 0n) read.sentence = `Took back ${name}'s permission to spend ${symbol}.`;
      else if (scale !== null && units < 10n ** BigInt(scale + 12)) read.sentence = `Let ${name} spend up to ${written({ units, scale })} ${symbol}. Nothing has moved yet.`;
      else read.sentence = `Let ${name} spend any amount of ${symbol}. Nothing has moved yet.`;
      return;
    }
  }

  // Why it failed

  /** The same call once more, one block earlier, for the words the contract turned it down with. */
  private async reason(tx: Said, receipt: Said, chain: Chain): Promise<string | null> {
    const node = nodes[chain]!, used = unitsAt(receipt, "gasUsed"), most = unitsAt(tx, "gas"), height = hexUnits(textAt(receipt, "blockNumber"));
    if (used !== null && most !== null && used * 100n >= most * 98n) return "It ran out of gas.";
    if (height === null || height <= 0n) return null;
    const ask: Record<string, Json> = {};
    for (const [field, name] of [["from", "from"], ["to", "to"], ["value", "value"], ["input", "data"], ["gas", "gas"]] as const) {
      const value = dig(tx, field);
      if (!isNone(value)) ask[name] = value;
    }
    for (const url of [node.url, ...(node.trace === undefined ? [] : [node.trace]), ...node.spare]) {
      const error = dig((await orNull(this.raw(url, "eth_call", [ask, `0x${(height - 1n).toString(16)}`]))) ?? undefined, "error");
      if (error === undefined) continue;
      const words = await reasonIn(textAt(error, "data") ?? textAt(error, "data.data") ?? "", (selector) => this.signature(selector));
      if (words !== null) return words;
      // A node that has forgotten the block complains about itself and not about the transaction.
      const told = remarkAt(error, "message");
      if (told !== null && /revert/i.test(told)) return foreignLine(told.replace(/^.*?execution reverted:?\s*/i, ""), 80);
    }
    return null;
  }

  // Names

  private async method(input: string): Promise<string | null> {
    if (input.length < 10) return null;
    const selector = input.slice(0, 10).toLowerCase();
    return methods.get(selector) ?? foreignMethod(await this.signature(selector));
  }

  private async signature(selector: string): Promise<string | null> {
    if (!/^0x[0-9a-f]{8}$/.test(selector)) return null;
    const page = `https://api.4byte.sourcify.dev/signature-database/v1/lookup?function=${selector}&filter=true`, found = rows((await orNull(this.web.get(page, { keep: hour, timeout: 3000 }))) ?? undefined, `result.function.${selector}`);
    // Anybody can register a name, so one that a checked contract uses comes first.
    return textAt(found.find((row) => dig(row, "hasVerifiedContract") === true) ?? found[0], "name");
  }

  /** The public name tags Blockscout keeps. "Uniswap" and not "UniversalRouter", where both are known. */
  async tags(addresses: readonly string[], chain: Chain): Promise<ReadonlyMap<string, Tag>> {
    const id = evmId(chain), asked = addresses.filter((address) => /^0x[0-9a-fA-F]{40}$/.test(address)).slice(0, 12), found = new Map<string, Tag>();
    if (asked.length === 0 || id === undefined) return found;
    const page = `https://metadata.services.blockscout.com/api/v1/metadata?addresses=${asked.join(",")}&chainId=${id}&tagsLimit=5`, answer = dig((await orNull(this.web.get(page, { keep: hour, timeout: 2500 }))) ?? undefined, "addresses");
    if (typeof answer !== "object" || answer === null) return found;
    for (const [address, row] of Object.entries(answer)) {
      const tags = rows(row as Json, "tags").map((tag) => ({ kind: textAt(tag, "tagType"), name: textAt(tag, "name") ?? "", slug: textAt(tag, "slug") ?? "" }));
      const best = tags.find((tag) => tag.kind === "protocol")?.name ?? tags.find((tag) => tag.kind === "name" && !tag.name.includes("note_"))?.name;
      const bare = best?.split(":").find((part) => part !== "")?.replace(/_0x[0-9a-fA-F]+$/, "");
      const name = bare === "LiFi Diamond" || bare === "LI.FI" ? "LI.FI" : foreignLine(bare, 24);
      found.set(address.toLowerCase(), { name, isBad: tags.some((tag) => has(`${tag.slug} ${tag.name}`, re`(?i)phish|scam|hack|exploit|drainer|heist|fake`)) });
    }
    return found;
  }

  async tokens(contracts: readonly string[], chain: Chain): Promise<Tokens> {
    const { url } = nodes[chain]!, ask = (to: string, data: string) => orNull(this.call(url, "eth_call", [{ to, data }, "latest"], hour));
    return new Map(await Promise.all(contracts.slice(0, 8).map(async (contract) => {
      const [symbol, decimals] = await Promise.all([ask(contract, "0x95d89b41"), ask(contract, "0x313ce567")]), places = hexUnits(text(decimals ?? undefined));
      return [contract, { symbol: foreignSymbol(abiText(text(symbol ?? undefined))), decimals: places !== null && places <= 36n ? Number(places) : null }] as const;
    })));
  }

  // An address

  place(address: string, chain: Chain): Promise<ChainPlace> {
    const node = nodes[chain]!, owner = address.toLowerCase(), padded = owner.slice(2).padStart(64, "0"), known = [...(knownTokens[chain] ?? [])];
    return firstOf([node.url, ...node.spare].map((url) => async () => {
      const [balance, count, code, ...held] = await Promise.all([
        this.call(url, "eth_getBalance", [owner, "latest"]), this.call(url, "eth_getTransactionCount", [owner, "latest"]), this.call(url, "eth_getCode", [owner, "latest"]),
        ...known.map(([contract]) => orNull(this.call(url, "eth_call", [{ to: contract, data: `0x70a08231${padded}` }, "latest"]))),
      ]);
      const coins = unitsAt(balance) ?? noAnswer(), holdings = known.flatMap(([contract, token], index) => {
        const units = hexUnits(text(held[index] ?? undefined));
        return units !== null && units > 0n ? [{ asset: contract, units, token }] : [];
      });
      // 0xef0100 is a wallet that lends itself a contract's abilities, and still a wallet.
      const program = text(code), isContract = program === null ? null : program !== "0x" && !program.startsWith("0xef0100");
      return { holdings: [...(coins > 0n ? [{ asset: "", units: coins }] : []), ...holdings], isContract, isNew: unitsAt(count) === 0n && coins === 0n && holdings.length === 0 && isContract !== true };
    }), this.web.clock);
  }

  async latest(address: string, chain: Chain, count: number): Promise<string[]> {
    if (chain === "avax") {
      const page = `https://data-api.avax.network/v1/chains/43114/addresses/${address}/transactions?pageSize=${count}`;
      return rows(await this.web.get(page), "transactions").flatMap((row) => textAt(row, "nativeTransaction.txHash") ?? []);
    }
    const { index } = nodes[chain]!;
    if (index === undefined) return [];
    return rows(await this.web.get(`${index}/api/v2/addresses/${address}/transactions`, { timeout: 4000 }), "items").slice(0, count).flatMap((row) => textAt(row, "hash") ?? []);
  }

  // The wire

  private raw(url: string, method: string, params: Json, keep?: number): Promise<Json> {
    return this.web.post(url, { jsonrpc: "2.0", id: number(1), method, params }, keep === undefined ? {} : { keep });
  }
  /** Null is an answer too: the node knows of nothing there. */
  private async call(url: string, method: string, params: Json, keep?: number): Promise<Json> {
    const result = dig(await this.raw(url, method, params, keep), "result");
    return result === undefined ? noAnswer() : result;
  }
}

function readLogs(logs: readonly Json[], { wrapped }: Node, read: ChainRead): void {
  const collectible = (contract: string) => read.tokens.set(contract, { ...read.tokens.get(contract), isCollectible: true });
  for (const log of logs) {
    const contract = textAt(log, "address")?.toLowerCase(), marks = rows(log, "topics").flatMap((one) => text(one) ?? []), data = textAt(log, "data");
    if (contract === undefined || marks.length === 0) continue;
    const [kind, a, b, c] = marks, units = wordAt(data, 0);
    if (kind === topics.transfer && marks.length === 3) {
      if (units !== null) read.move(contract, units, addressOf(a), addressOf(b));
    } else if (kind === topics.transfer && marks.length === 4) {
      collectible(contract);
      read.move(contract, 1n, addressOf(a), addressOf(b));
    } else if (kind === topics.single && marks.length === 4 && abiWords(data).length === 2) {
      collectible(contract);
      read.move(contract, wordAt(data, 1) ?? 1n, addressOf(b), addressOf(c));
    } else if (contract === wrapped && marks.length === 2 && units !== null) {
      // A wrapped coin is made and destroyed without a transfer.
      if (kind === topics.deposit) read.move(contract, units, null, addressOf(a));
      if (kind === topics.withdrawal) read.move(contract, units, addressOf(a), null);
    }
  }
}

const abiWords = (data: string | null): string[] => data?.slice(2).match(/.{64}/gs) ?? [];
const wordAt = (data: string | null, index: number): bigint | null => {
  const word = abiWords(data)[index];
  return word === undefined ? null : hexUnits(`0x${word}`);
};
function addressOf(topic: string | null | undefined): string | null {
  if (topic?.length !== 66) return null;
  const address = `0x${topic.slice(-40).toLowerCase()}`;
  // Coins from nowhere are new ones, and coins to nowhere are gone.
  return address === "0x0000000000000000000000000000000000000000" ? null : address;
}

const utf8 = new TextDecoder();
function bytesOf(hex: string): Uint8Array | null {
  return hex.length % 2 === 0 && /^[0-9a-fA-F]*$/.test(hex) ? Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16)) : null;
}

/** A text answer, in the form contracts use now or in the 32 bytes the oldest ones use. */
export function abiText(data: string | null): string | null {
  const words = abiWords(data), count = wordAt(data, 1);
  if (words.length >= 3 && count !== null && count >= 1n && count <= 256n) {
    const bytes = bytesOf(words.slice(2).join("").slice(0, Number(count) * 2));
    if (bytes) return utf8.decode(bytes);
  }
  const bytes = words[0] === undefined ? null : bytesOf(words[0]);
  if (!bytes) return null;
  const end = bytes.indexOf(0);
  return utf8.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

/** What a contract answers when it says no: a sentence, a number for a bug of its own, or the name of an error. */
export async function reasonIn(data: string, lookUp: (selector: string) => Promise<string | null>): Promise<string | null> {
  if (data.length < 10) return null;
  const selector = data.slice(0, 10), rest = `0x${data.slice(10)}`, words = abiWords(rest);
  if (selector === "0x08c379a0") {
    const count = wordAt(rest, 1);
    if (words.length <= 2 || count === null || count <= 0n || count >= 2000n) return null;
    const bytes = bytesOf(words.slice(2).join("").slice(0, Number(count) * 2));
    return bytes && foreignLine(utf8.decode(bytes), 80);
  }
  if (selector === "0x4e487b71") {
    const code = wordAt(rest, 0);
    return code === 0x11n ? "A number in the contract went out of range." : code === 0x12n ? "The contract divided by zero." : "The contract hit a bug of its own.";
  }
  // "InsufficientOutputAmount()" reads as "Insufficient output amount".
  const name = foreignMethod(await lookUp(selector));
  return name && capital(name.replace(/([a-z0-9])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).replaceAll("_", " "));
}
export const capital = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);
export { bytesOf };
