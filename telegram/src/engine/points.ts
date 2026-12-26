import { PointsError, type PointsAsk, type PointsState, type PointsTask } from "../wallet";
import type { Move } from "./activity";
import { type Clock, minutes, type Moment, moment, since } from "./clock";
import { type Http, post } from "./http";
import { at, digits, flag, type Json, type JsonObject, list, number, stableText, text, tryParse, units } from "./json";
import type { PointsPass } from "./points-key";
import { isOwnPayment, isReference } from "./trail";

export interface PointsParts {
  /** ".../functions/v1" */
  readonly url: string;
  readonly http: Http;
  readonly clock: Clock;
  /** What Telegram signed about who is asking. */
  readonly who: () => string | null;
}

/** Moves the server has a last word on. They are never sent again. */
export interface Told {
  read(): Promise<string[]>;
  write(told: string[]): Promise<void>;
}

/** A move that is over on this phone, by the address 1Click knows it by. */
export interface Countable {
  readonly address: string;
  readonly memo?: string;
}

const codeLife = minutes(4), most = 20;

/**
 * The points server as the phone sees it. What goes out is the wallet's public address, the one-time addresses of its finished moves, the signature of a key
 * that moves nothing, and who Telegram says is asking. No amounts and no clock: the server counts by itself.
 */
export class PointsServer {
  private readonly parts: PointsParts;
  /** The code the last answer brought, so the next request needs no extra trip. */
  private code: { text: string; came: Moment } | null = null;
  /** Telegram signs who somebody is once, when the app opens. Too old is too old until it is opened again, and points go on without it. */
  private isTooOld = false;

  constructor(parts: PointsParts) {
    this.parts = parts;
  }

  /** Everything that is new goes along, twenty at a time. */
  async ask(ask: PointsAsk, pass: PointsPass, moves: readonly Countable[], book: Told): Promise<PointsState> {
    const told = new Set(await book.read());
    let left = moves.filter(({ address }) => !told.has(address)), batch = left.slice(0, most);
    // A claim takes what is there. The rest of a long past is counted around it.
    let state = await this.once(ask, pass, batch, told, book);
    // Until everything is through, or the server settles nothing more: 1Click is away, or it was asked enough for today.
    while (left.length > most && batch.some(({ address }) => told.has(address))) {
      left = left.slice(most);
      batch = left.slice(0, most);
      const next = await this.once({ kind: "hello" }, pass, batch, told, book).catch(() => null);
      if (!next) break;
      state = { ...next, claimed: state.claimed };
    }
    return state;
  }

  private async once(ask: PointsAsk, pass: PointsPass, moves: readonly Countable[], told: Set<string>, book: Told): Promise<PointsState> {
    const { url, http, clock, who } = this.parts, path = `/points/${ask.kind}`;
    // One more try each for a code that got too old on the way, and for a name that did.
    for (const isLast of [false, false, true]) {
      const body: JsonObject = {
        wallet: pass.wallet, key: pass.key.name, link: pass.link, code: await this.freshCode(), ...(ask.kind === "check" ? { task: ask.task } : {}),
        ...(moves.length > 0 ? { moves: moves.map(({ address, memo }) => ({ address, ...(memo === undefined ? {} : { memo }) })) } : {}),
      };
      const name = this.isTooOld ? null : who(), signature = pass.key.sign(path, new TextEncoder().encode(stableText(body)));
      const answer = await post(http, url + path, body, 20_000, { "X-Ryme-Signature": signature, ...(name === null ? {} : { "X-Ryme-Telegram": name }) }).catch(() => null);
      const said = answer ? tryParse(answer.body) : undefined;
      if (!answer || said === undefined) throw new PointsError("offline");
      if (answer.status === 200) {
        const state = stateIn(said), code = text(at(said, "code"));
        if (!state) throw new PointsError("offline");
        this.code = code === null ? null : { text: code, came: moment(clock) };
        for (const one of list(at(said, "told")) ?? []) if (typeof one === "string") told.add(one);
        await book.write([...told]).catch(() => undefined);
        return state;
      }
      const error = text(at(said, "error"));
      if (error === "nothing") throw new PointsError("nothing");
      if (error === "wallets") throw new PointsError("tomorrow");
      if (error === "code" && !isLast) continue;
      if (error === "device" && !isLast && name !== null) this.isTooOld = true;
      else throw new PointsError(answer.status === 429 || answer.status >= 500 ? "offline" : "refused");
    }
    throw new PointsError("offline");
  }

  private async freshCode(): Promise<string> {
    const { url, http, clock } = this.parts, kept = this.code;
    this.code = null;
    if (kept && since(kept.came, clock) < codeLife) return kept.text;
    const answer = await post(http, `${url}/points/code`, {}).catch(() => null), fresh = answer?.status === 200 ? text(at(tryParse(answer.body), "code")) : null;
    if (fresh === null) throw new PointsError("offline");
    return fresh;
  }
}

/**
 * The one-time addresses of the parts of a move that are over, which the server can look up. NEAR that was brought in has none. GRAM that was sent went to
 * somebody's own address, and that is nobody's business. The server refuses a whole request for one address it can't read, so such a one stays here.
 */
export const countable = ({ kind, legs }: Move): Countable[] =>
  kind === "nearDeposit"
    ? []
    : legs.filter((leg) => ["done", "returned", "held"].includes(leg.state) && !isOwnPayment(leg) && isReference(leg)).map(({ address, memo }) => ({ address, ...(memo === undefined ? {} : { memo }) }));

const measures: readonly PointsTask["measure"][] = ["dollars", "coins", "weeks", "days"];

/** Null when anything is missing or odd, because half an answer would show as lost points. */
export function stateIn(said: Json): PointsState | null {
  const whole = (value: bigint | null): number | null => (value !== null && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null);
  const points = (from: Json, field: string) => whole(digits(text(at(from, field)) ?? "")), seconds = (field: string) => whole(units(at(said, field)));
  const balance = points(said, "balance"), fromSwaps = points(said, "swaps"), fromTasks = points(said, "tasks_ready"), swapped = number(at(said, "swapped"));
  const now = seconds("now"), since = seconds("drip_from"), rows = list(at(said, "tasks"));
  if (balance === null || fromSwaps === null || fromTasks === null || swapped === null || now === null || !rows) return null;
  const tasks = rows.flatMap((row): PointsTask[] => {
    const id = text(at(row, "id")), worth = points(row, "units"), goal = number(at(row, "goal")), reached = number(at(row, "reached")), isDone = flag(at(row, "done"));
    const measure = measures.find((one) => one === at(row, "measure"));
    return id === null || worth === null || goal === null || goal <= 0 || reached === null || !measure || isDone === null ? [] : [{ id, points: worth, goal, reached, measure, isDone }];
  });
  return { balance, fromSwaps, fromTasks, swapped, tasks, dripped: since === null ? null : Math.max(0, now - since), claimed: points(said, "claimed") };
}
