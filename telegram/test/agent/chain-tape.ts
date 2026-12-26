import { allowed , readsOnly } from "../../../server/supabase/functions/look/hosts";
import type { Clock } from "../../src/engine/clock";
import { NoAnswer } from "../../src/engine/http";
import type { Chain } from "../../src/agent/chains/chain";
import { Web } from "../../src/agent/web";
import { fixtureJson } from "./support";

export interface Asked {
  readonly url: string;
  readonly body: string;
  /** Through Ryme's server, and not by the page itself. */
  readonly isLook: boolean;
}
/** What a service says, as text and with its status. Throws when it says nothing. */
export type Says = (question: Asked) => readonly [text: string, status: number];
export const nobody: Says = () => { throw new NoAnswer(); };

/** Every look at it is ten seconds later, so nobody waits for a turn. What is waited for besides takes as long as it says. */
export class Ticks implements Clock {
  private time = 0;
  now(): number {
    return Date.parse("2026-12-21T12:00:00Z");
  }
  steady(): number {
    return (this.time += 10_000);
  }
  pause(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds).unref());
  }
}

/** Every question that was asked, and what Ryme's server would not let through. The twin of `Ear`. */
export class Ear {
  readonly asked: Asked[] = [];
  readonly refused: string[] = [];
  readonly web: Web;

  constructor(says: Says = nobody, clock: Clock = new Ticks()) {
    const utf8 = new TextEncoder();
    const answer = async (question: Asked) => {
      this.asked.push(question);
      await Promise.resolve();
      const [text, status] = says(question);
      return { status, body: utf8.encode(text) };
    };
    this.web = new Web(({ url, body }) => answer({ url, body: body ?? "", isLook: false }), ({ to, path, body }) => {
      if (!allowed(to, body === null ? "GET" : "POST", path, body === null ? 0 : utf8.encode(body).length) || !readsOnly(to, body)) this.refused.push(`${to}${path} ${body ?? ""}`);
      return answer({ url: `https://${to}${path}`, body: body ?? "", isLook: true });
    }, clock);
  }
  get hosts(): string[] {
    return [...new Set(this.asked.map(({ url }) => new URL(url).host))];
  }
}

/** By the first of these that is in the question. Anything else gets no answer. */
export const saying = (answers: Readonly<Record<string, string>>): Says => ({ url, body }) => {
  const found = Object.entries(answers).find(([part]) => `${url} ${body}`.includes(part));
  return found ? [found[1], 200] : nobody({ url, body, isLook: false });
};

/** Swift writes a long question over several lines and leaves more signs of a link as they are, and the address of a node has no path. Both ask the same. */
const plainly = (question: string): string => decodeURIComponent(question.replace(/%(?![0-9A-F]{2})/g, "%25")).replace(/(?:\\n)?\s+/g, " ").replace(/^(https:\/\/[^/ ]+) /, "$1/ ").trim();

/** What the real services answered on 2026-12-19 and 20, word for word. What was not asked back then gets no answer. */
export function replay(name: string): Ear {
  const rows = new Map(Object.entries(fixtureJson<Record<string, { status: string | number; body: string }>>(`chains/${name}.json`)).map(([key, row]) => [plainly(key), row]));
  return new Ear((question) => {
    const row = rows.get(plainly(`${question.url} ${question.body}`));
    return row ? [row.body, Number(row.status)] : nobody(question);
  });
}

/** The twin of the list in ChainLiveTests.swift. */
export const samples: readonly (readonly [name: string, chain: Chain, hash: string])[] = [
  ["eth-swap", "eth", "0x07baeb3ba642ada81b149234ac6a88cbce5688e36bc17de8ee816ead5ca8690e"], ["eth-native-swap", "eth", "0x3e247947141e89d17dcd81de169b4ce981d16b1184c3b7e3a0bb9b888e634d68"],
  ["eth-plain", "eth", "0x84cef2c943885362c54a668e849d04a6952ad1c75db2bf620e3b85a3155bfa83"], ["eth-failed", "eth", "0x6714fd76db7e013037c83c000c77c8c8c58b72992ab1003f0803a5abf4aac43b"],
  ["eth-send", "eth", "0x94049b0195328ab50ac7b6f0795fde41b605e3bcbaf52c1ae1d017fd20172880"], ["eth-approve", "eth", "0xe08650f4edbb7499e8a5c345c350f34b3724f95ea060e1f5710a9fa85aed3bab"],
  ["base-swap", "base", "0x2a6f3a00d20ff827fbaaf9b737eb8e91036423a1615f9a77f541dc54a4929275"], ["base-failed", "base", "0x81ec52a16fc03593db0f6a55bd3ad0d88ce9b7b5e38e0163f142f6363fd52717"],
  ["arb-swap", "arb", "0x4b165558c210d3e632950220cd6fc2e0cc9030581d55a9ee79b55e6dce97e234"], ["arb-native-swap", "arb", "0xdef2e803d2ab7d1e2900fbf6161ea6abfd6e2b7a444d9af606471c7d5a2f06cb"],
  ["op-swap", "op", "0x44ece3bb83d6e465c104889948dc1a3509fb2ff2dbebb5aa88e356bb7f6a4e96"], ["op-failed", "op", "0x15076ab0e12893801569648cc27a24786e819896908fff4122fa66000e098a83"],
  ["pol-swap", "pol", "0x7c46d33445174ac3cf2ab9e9d93f6048d3e0ea34d109636952e5a31a190add5b"], ["pol-send", "pol", "0xd9c7a48b6a0c82c047492e3fa8e48981965fbd3eb0917fbed9f8e421d118f7e3"],
  ["avax-swap", "avax", "0x04768c0366ceed17fe2a8ef3131b24ada5c22d00c9832a9cd36302e66e39ce1c"], ["avax-failed", "avax", "0x1d51cca7479bf00c88b914fbd1b82ceda59b470b9fdd934f6f37c158c8c9603a"],
  ["bsc-swap", "bsc", "0xf3ed077dc253240862c97437726e98984b53bc0de200b3949ef19c11d048b381"], ["bsc-plain", "bsc", "0x2c947c1e6235cee680eb0445830774959afefcdc609f101fbbc5dca98a1e5277"],
  ["sol-swap", "sol", "3pDzUKsQ1WgZwNmH6meNsZGR8k65BWvMgH8Jh7xUJHhCxcQh1bRwYcemcxgpDrnYcYTAvNcT5bFQkwuxz3RWspk9"],
  ["sol-pump", "sol", "5XoCadoL86ERjadJUriNtKs8XXUYKNuVNEdNgzjgdHZoD1MZ8o9WNRzHUwS5eSZhxteDDYbKF8fbFVx7GSZoLZbv"],
  ["sol-failed", "sol", "3tpvKpPd3MpnvEEDefvLki7WuhK3ZFPtDJikRnEKaouXLkHERpCq1DCeB5bPFvBSyoBzdCkieXHSCXuMgtpAyC3S"], ["near-intents", "near", "Aorhm6evzvqmh4AGQaX6AuaJSyFuiVP5TVeT34AX1Fun"],
  ["btc", "btc", "b444f27967ec94929b5097a334a61e33f2637f115fc480174b93ce1d06c2ed23"], ["ltc", "ltc", "56fc991ec58461e4cbdf23120200dc5bcc14de611dcc794870bd545a503b49fb"],
  ["doge", "doge", "c6e151ca49de894321d4c8f8ebe37122de40085302ced253eda21610347c4869"], ["bch", "bch", "f8fb999a1d00c0eb4af365075e5ea6e54a86f5187b2259fea5eb8f224d0e92d2"],
  ["zec-open", "zec", "416b504f3a58c87638ab49bc6d202ab37338c13ff2bbb8a9eddf7aa2f9fdac7a"], ["zec-hidden", "zec", "07ce28d0dd177adef365838559972866c4b481fbf75b3717aa09fe13bcba7bf4"],
  ["zec-half", "zec", "f257bf9b2f52fe8ce40c6b463a187ae503e645d0ba9b59db8cc77b54ffbbf5a9"], ["cardano", "cardano", "305fcf427d4ec7d5cf5970039b876486fd9e2b85a2bf3415d1870d681b05c901"],
  ["tron-usdt", "tron", "35cc53dc081614f45493ae590675a14422ec4d00346c43b05a08aa1b2814732b"], ["tron-plain", "tron", "e92c7763794db20e9f83f835c22932295bc84d66786d06e5dc5bb74954ff5304"],
  ["tron-failed", "tron", "65150d5ce3c4c11dce898d5a7f8d6ecf557ab1ed05fdfdcbde1069a604bc1c32"], ["xrp-payment", "xrp", "76DA8A4E0A74A5A25F49E7699B037B09176C619D80F12708F2B281E326A959E8"],
  ["xrp-offer", "xrp", "0986884DC81F028A4B9416FF882DD55D352EC3B8DA58B68B326CE0D0DDF7FCF7"], ["ton-swap", "ton", "d2294f4a0fcc7d04b64a94502d192a90a5d1c581b5ec92102f3427c368f58069"],
  ["stellar-path", "stellar", "3d198d042dae33f8c6b94c54a369fe59ea4d6c29a4a993201698d26f962820c6"],
  ["stellar-payment", "stellar", "bdcf5dd1a2b1d35d18442c35397c46d3bb965a7fe01958b4c40aa13bc7171d53"], ["sui", "sui", "AVJyMi33NzawTsyvdBk3VQKf2AN6nRFUYNSHkKLBTebm"],
  ["sui-failed", "sui", "BxQ3udPtGRewK9oapBA6rALVXqmFCMcssnrNLm2gH3Bb"], ["aptos", "aptos", "0xc2bb40a9c52f584df9b32200bd3eb735f6909be1a8cd0ef9f47056fb4a2c44e0"],
  ["hyperliquid-order", "hyperliquid", "0x127b21e7f8c1183313f4044b5b21bd0201d300cd93c43705b643cd3ab7c4f21d"],
];
