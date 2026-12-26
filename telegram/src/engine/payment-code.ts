/** An address, with what a scanned or pasted code said beside it. */
export interface PaymentCode {
  readonly address: string;
  /** This app's name for the network. A chain the app does not know keeps its number, and matches nothing. */
  readonly network?: string;
  /** What the other side wants beside the money. Lost, an exchange may not know whose it is. */
  readonly comment?: string;
  /** It asks for a memo, a tag or a reference that can't go along. Without it the money could be nobody's, so it is never left out in silence. */
  readonly hasMemo?: true;
}

const chains: Record<string, string> = { "1": "eth", "10": "op", "56": "bsc", "137": "pol", "8453": "base", "42161": "arb", "43114": "avax" };

/** `label` and `message` are for the payer's own eyes. What begins with `req-` has to be understood, or the code is not to be paid (BIP21). */
const memo = /^(?:memo(?:[_-]?(?:id|text|hash))?|reference|dt|tag|dest(?:ination)?[_-]?tag|(?:tx[_-]?)?payment[_-]?id|text|bin|comment|req-.*)$/i;
const asksForMemo = (text: string): boolean => {
  const start = text.indexOf("?");
  return start >= 0 && [...new URLSearchParams(text.slice(start + 1).replace(/[?;]/g, "&"))].some(([name, value]) => value !== "" && memo.test(name));
};

/**
 * The address in a payment code. In `ethereum:<contract>@8453/transfer?address=<person>` the first address is the coin's
 * contract, and money sent there is gone. An amount in a code is never read: the person types it.
 */
export function readPaymentCode(raw: string): PaymentCode {
  const text = raw.replace(/\s+/g, "");
  const ton = /^ton:\/\/transfer\/([^?]+)(?:\?(.*))?$/i.exec(raw.trim());
  if (ton) {
    const asked = new URLSearchParams(ton[2] ?? ""), comment = asked.get("text");
    // A code for a token, or with a message of its own, is not a plain payment to somebody.
    if (asked.has("jetton") || asked.has("bin") || asked.has("init")) return { address: text, network: "ton" };
    return { address: ton[1]!, network: "ton", ...(comment ? { comment } : {}) };
  }
  const extra = asksForMemo(text) ? { hasMemo: true as const } : {};
  // QR codes often wrap the address: `bitcoin:bc1...?amount=1` becomes `bc1...`. Wallets write the form of `ethereum:` under other names too.
  const [path = "", query = ""] = text.replace(/^[^:]*:\/*/, "").split("?", 2);
  const [target = "", action] = path.split("/", 2), [first = "", chain] = target.split("@", 2);
  const network = chain === undefined ? {} : { network: chains[chain] ?? chain };
  // This calls a contract, so the address in it is the contract's. The form then says that it is not an address.
  if (/(?:^|&)(?:data|function|bytecode)=/i.test(query)) return { address: text, ...network };
  if (action === undefined) return { address: first.replace(/^pay-/, ""), ...network, ...extra };
  const person = query.split("&").find((one) => one.startsWith("address="))?.slice("address=".length);
  return { address: action === "transfer" && person ? person : text, ...network, ...extra };
}
