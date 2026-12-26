import { networkIds, networkName } from "../engine/networks";
import type { Coin, CoinId } from "../wallet";
import { intl } from "../ui/i18n/locale";
import { t } from "../ui/i18n/t";
import { type CardPart, cardParts, isMoney, missing } from "./cards";
import type { AgentCard } from "./contract";
import { ofAmount } from "./num";
import { isSameAmount, OwnWords, type Said } from "./own-words";
import { after, all, before, has, isBlank, isLetter, places, re } from "./pattern";

/**
 * What the agent says once it has put up a card with an empty part. Whoever reads "995 USDC is on the card" doesn't look at the card any more, so this is not asked of the model nicely. A
 * sentence that names a value for an empty part, or speaks of that part as if it were there, is left out. Where nobody has said that a part is empty, the app does. The lists hold the words
 * this app can read, so a word that is missing ends in the app's own line, and never in a wrong one.
 */
export class CardWords {
  private readonly coins: readonly Coin[];
  private open: CardPart[] = [];
  private said = new Set<CardPart>();
  /** Amounts on the cards, and the numbers the model was told to explain: what they hold, or their limit. */
  private filled: Said[] = [];
  private facts: Said[] = [];
  /** With a card in front of them each sentence is looked at, whole or not. */
  private hasCard = false;
  /** There is a card from before and none in this answer. Then only what it says about a card counts. */
  private isOld = true;
  private coinsThere = new Set<CoinId>();
  private held = "";
  private last = "";

  /** `standing` is the card that is there already. */
  constructor(coins: readonly Coin[], standing: AgentCard | null) {
    this.coins = coins;
    if (standing) this.put(standing);
  }

  /** `told` is what the model heard about it. */
  add(card: AgentCard, told: string): void {
    if (!isMoney(card)) return;
    if (this.isOld) [this.open, this.coinsThere, this.filled, this.isOld] = [[], new Set(), [], false];
    this.put(card);
    this.facts.push(...OwnWords.of(told).amounts.filter((amount) => !this.filled.some((one) => isSameAmount(one, amount))));
  }

  private put(card: AgentCard): void {
    this.hasCard ||= isMoney(card);
    this.open.push(...missing(card).filter((part) => !this.open.includes(part)));
    if (!isMoney(card)) return;
    // "On Arbitrum" is the network that is there, and not the coin of that name.
    const there = card.kind === "send" ? [card.draft.coin, ...this.coins.filter((coin) => coin.name === card.draft.network?.name).map((coin) => coin.id)] : [card.draft.from, card.draft.to];
    for (const id of there) if (id !== null) this.coinsThere.add(id);
    const amount = card.kind === "send" ? card.draft.amount : card.draft.pay;
    if (amount) this.filled.push({ kind: "coins", value: ofAmount(amount) });
  }

  /** Whole sentences only. The last one waits for its end. */
  take(text: string): string {
    if (!this.hasCard) return text;
    this.held += text;
    const end = endsOf(this.held).at(-1);
    if (end === undefined) return "";
    const part = this.held.slice(0, end);
    this.held = this.held.slice(end);
    return this.checked(part);
  }

  /** The rest, and at the end of the answer what nobody has said. */
  finish(isOver: boolean): string {
    if (!this.hasCard) return "";
    let text = this.checked(this.held);
    this.held = "";
    if (isOver && !this.isOld && this.open.some((part) => !this.said.has(part))) {
      const line = t("Still open on the card: {parts}.", { parts: listed(cardParts.filter((part) => this.open.includes(part)).map(shown)) });
      text += (this.last !== "" && !isBlank(this.last) ? " " : "") + line;
      this.said = new Set(this.open);
    }
    return text;
  }

  private checked(text: string): string {
    let shown = "", start = 0;
    for (const end of [...endsOf(text), text.length]) {
      if (end <= start) continue;
      const sentence = text.slice(start, end);
      if (!this.isClaim(sentence)) shown += sentence;
      start = end;
    }
    this.last = shown.at(-1) ?? this.last;
    return shown;
  }

  // One sentence

  /** Clause by clause: "25 USDC to that address, just pick the network" is right about the network and wrong about the address. */
  private isClaim(sentence: string): boolean {
    const plain = sentence.normalize("NFC").replaceAll("*", "").toLowerCase().replaceAll("\u2019", "'");
    if (has(plain, deed)) return true;
    if (this.open.length === 0 || has(plain, warning) || (this.isOld && !has(plain, cardWord))) return false;
    // "You only hold 1,000 USDC, so 5,000 won't fit."
    const explains = OwnWords.of(plain).amounts.some((amount) => this.facts.some((fact) => isSameAmount(fact, amount))), told = new Set<CardPart>();
    for (const clause of plain.split(clauseEnd).filter(Boolean)) {
      const asks = has(clause, filling);
      for (const part of this.open) {
        if (!(explains && part === "amount") && this.names(part, clause, asks)) return true;
        if (!has(clause, partWords[part])) continue;
        if (!asks) return true;
        told.add(part);
      }
    }
    for (const part of told) this.said.add(part);
    return false;
  }

  /** Whether there is a value for it in here. */
  private names(part: CardPart, clause: string, asks: boolean): boolean {
    if (part === "amount") {
      const words = OwnWords.of(clause), amounts = words.clearAmounts(this.coins);
      return (words.isUnclear || amounts.length > 0) && !amounts.some((amount) => this.filled.some((one) => isSameAmount(one, amount)));
    }
    if (part === "address") return has(clause, addressWord);
    // "Pick another one, like Ethereum" is advice.
    if (part === "network") return !asks && networks.some((name) => places(clause, name).some(([start, end]) => !isLetter(before(clause, start)) && !isLetter(after(clause, end))));
    return !asks && OwnWords.of(clause).named(this.coins).some((coin) => !this.coinsThere.has(coin.id));
  }
}

/** For the person, in their language: the parts in a list the way it is written there, "the coin, how much, and the network". */
const shown = (part: CardPart): string =>
  ({ coin: () => t("the coin"), amount: () => t("how much"), address: () => t("who gets it"), network: () => t("the network"), goal: () => t("the coin you get") })[part]();
const lists = new Map<string, Intl.ListFormat>();
const listed = (names: string[]): string => {
  let format = lists.get(intl());
  if (!format) lists.set(intl(), (format = new Intl.ListFormat(intl(), { type: "conjunction" })));
  return format.format(names);
};

const sentenceEnd = re`[.!?]["*)\u{201D}]*\s+|\n+|[\u{3002}\u{FF01}\u{FF1F}]`;
const endsOf = (text: string): number[] => all(text, sentenceEnd).map((found) => found.index + found[0].length);
const clauseEnd = /[,;:]\p{White_Space}(?!like|such)|\p{White_Space}\(|\)/u;
const networks = networkIds.map((id) => networkName(id).toLowerCase());

// The words it can read

const addressWord = re`0x[0-9a-f]{3,}|[0-9a-z]{4,}(?:\.{2,3}|\u{2026})[0-9a-z]{3,}|[0-9a-z]{26,}|\ba[1-6]\b|\.near\b`;
const coinWords = re`\bcoins?\b|\btokens?\b|moneda|münze|monnaie|moneta|moeda|\bmunt|монет|币|コイン|코인`;
const partWords: Record<CardPart, RegExp> = {
  coin: coinWords, goal: coinWords,
  amount: re`\bamount|how much|cantidad|importe|monto|cu[aá]nto|montant|combien|betrag|wie ?viel|importo|quant[ioa]|\bvalor\b|bedrag|hoeveel|kwot|сумм|сколько|miktar|tutar|jumlah|s[oố] ti[eề]n|金额|金額|数量|금액`,
  address: re`address|recipient|\bwho(?:m|se)?\b|direcci|destinat|adres|indirizz|endere|адрес|получател|одержувач|alamat|penerima|[dđ]ịa chỉ|người nhận|地址|アドレス|宛先|주소`,
  network: re`network|\bchain\b|\bred\b|réseau|netzwerk|\brete\b|\brede\b|netwerk|\bsie[cć]|сеть|сети|мереж|\ba[gğ][ıi]?\b|jaringan|mạng|网络|ネットワーク|네트워크`,
};
const cardWord = re`\bcards?\b|tarjeta|karte\b|\bcarte\b|\bcarta\b|cartão|kaart|\bkart[aey]?\b|карт|kartu|thẻ|卡|カード|카드`;

/** Doing it, and not having done it: "add", and never "added". */
const filling = re`\b(?:add|fill|paste|enter|type|tap|pick|choose|select|scan|missing|empty|blank|open|añade|agrega|pega|elige|elijas|escoge|rellena|falta|faltan|escribe|introduce|pon|ajoute[rz]?|rempli[rs]?|collez?|choisi[rs]|choisissez|saisi[rs]|manque|trage?|f[uü]lle?|f[uü]ge?|w[aä]hle?|erg[aä]nze?|fehlt|fehlen|gib|offen|aggiungi|inserisci|compila|incolla|scegli|manca|mancano|adicione|preencha|cole|escolha|insira|coloque|vul|plak|kies|voeg|ontbreekt|dodaj|wklej|wybierz|uzupełnij|wpisz|brakuje|ekle|yapıştır|seç|gir|doldur|eksik|tambahkan|tempel|pilih|isi|masukkan|thêm|dán|chọn|điền|nhập)\b|добавь|вставь|выбер|вибер|укаж|вкаж|впиш|заполн|заповн|填|选|選|粘|输入|入力|貼|입력|선택|붙여`;

/** It moves nothing and takes nothing back, so this is never so. "You sent 40 USDC yesterday" and "once it's sent" are. */
const deed = re`\bi(?:'ve| have)?(?: just| already| now| also)* (?:sent|swapped|moved|transferred|paid|converted|bought|sold|cancell?ed)\b|^\W*(?:(?:done|ok|okay|all set|great)\W+)?(?:it's|it is|it has been|it's been|that's) (?:now |all |already )*(?:sent|gone|paid|cancell?ed)\b`;

/** Nobody is kept from a warning, whatever it names. */
const warning = re`\bscam|\bfraud|phishing|suspicious|red flag|(?:don't|do not|never|wouldn't) (?:send|pay|approve)|estafa|fraude|cuidado con|betrug|arnaque|truffa|\bgolpe|oplicht|oszust|мошен|шахрай|dolandır|penipu|lừa đảo|诈骗|骗|詐欺|사기`;
