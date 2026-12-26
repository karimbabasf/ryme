import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stateIn } from "../src/engine/points";
import { WalletModel } from "../src/ui/model";
import { PointsModel } from "../src/ui/points/model";
import { wordsFor } from "../src/ui/points/tasks";
import { full, one } from "../src/ui/points/units";
import { type PointsAsk, PointsError, type PointsState, type PointsTrouble, type WalletService } from "../src/wallet";
import { PretendBook } from "./pretend-book";
import { PretendNetwork, usdcNear } from "./pretend-network";
import { PretendPhone, tick } from "./pretend-phone";
import { good, PretendPoints, server } from "./pretend-points";
import { password, phraseWords } from "./support";

vi.mock("../src/ui/glide", () => ({ glide: (change: () => void) => change(), settled: () => Promise.resolve(), reducedMotion: () => true }));
vi.mock("../src/ui/shell", async () => {
  const { Store } = await import("../src/ui/store"), nothing = () => undefined;
  return { sight: new Store({ isAway: false, isCovered: false }), tap: nothing, pick: nothing, succeeded: nothing, warned: nothing };
});

/** A wallet that answers as the test says, one question after the other. */
class Still {
  hasPoints = true;
  readonly asked: PointsAsk["kind"][] = [];
  note: string | null = null;
  openings = 0;
  answer: () => Promise<PointsState> = async () => this.state;
  state: PointsState = stateIn(good())!;
  points = (ask: PointsAsk) => (this.asked.push(ask.kind), this.answer());
  pointsNote = async () => this.note;
  notePoints = async (text: string | null) => void (this.note = text);
  noteOpening = async () => void (this.openings += 1);
  fail = (trouble: PointsTrouble) => (this.answer = () => Promise.reject(new PointsError(trouble)));
}
const model = (still = new Still()) => ({ still, points: new PointsModel(still as unknown as WalletService) });
const state = (more: Partial<PointsState>): PointsState => ({ ...stateIn(good())!, ...more });

describe("the yes", () => {
  it("comes before anything is asked", async () => {
    const { still, points } = model();
    expect(points.state.isOn).toBeNull();
    await points.load();
    expect(points.state.isOn).toBe(false);
    await points.sayHello();
    await points.visit();
    await points.countMoves();
    await points.check("swap");
    points.noteOpening();
    expect(await points.claim()).toBeNull();
    expect([still.asked, still.openings, still.note]).toEqual([[], 0, null]);
    points.turn(true);
    await points.visit();
    points.noteOpening();
    expect([still.asked, still.openings]).toEqual([["visit"], 1]);
  });

  it("is followed by one hello, and nothing else is", async () => {
    const { still, points } = model();
    points.turn(true);
    await points.sayHello();
    await points.sayHello();
    expect(still.asked).toEqual(["hello"]);
    // A new start has had the yes before.
    const again = model(still).points;
    await again.load();
    expect(again.state.isOn).toBe(true);
    await again.sayHello();
    expect(still.asked).toEqual(["hello"]);
  });

  it("taken back stops everything at once, also what is on its way", async () => {
    const { still, points } = model();
    points.turn(true);
    still.state = state({ balance: one });
    await points.visit();
    expect(points.state.state?.balance).toBe(one);
    let let_ = (_: PointsState): void => undefined;
    still.answer = () => new Promise((resolve) => (let_ = resolve));
    const late = points.visit();
    await tick();
    points.turn(false);
    let_(state({ balance: 2 * one }));
    await late;
    expect([points.state.state, points.state.came, points.ready, points.hasNews, still.note]).toEqual([null, null, 0, false, null]);
    await points.visit();
    expect(still.asked).toEqual(["visit", "visit"]);
  });

  it("without a server asks nobody, also after a yes", async () => {
    const { still, points } = model();
    still.hasPoints = false;
    points.turn(true);
    await points.sayHello();
    await points.visit();
    points.noteOpening();
    expect([still.asked, still.openings]).toEqual([[], 0]);
  });

  it("is not there until the phone has said so, and a damaged note is none", async () => {
    const { still, points } = model();
    still.pointsNote = () => Promise.reject(new Error("SILENT"));
    await points.load();
    expect(points.state.isOn).toBeNull();
    still.pointsNote = async () => '{"isOn":"yes"}';
    await points.load();
    expect(points.state.isOn).toBe(false);
  });
});

describe("the numbers", () => {
  it("run on this phone's clock from the server's answer, and stop after a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { still, points } = model();
    points.turn(true);
    still.state = state({ dripped: 100, fromSwaps: 12_960 });
    await points.visit();
    expect([points.drip, points.ready]).toEqual([500, 13_460]);
    vi.setSystemTime(Date.now() + 10_000);
    expect(points.drip).toBe(550);
    vi.setSystemTime(Date.now() + 100_000_000);
    expect(points.drip).toBe(full);
    vi.useRealTimers();
  });

  it("of a claim show only when the page says so", async () => {
    const { still, points } = model();
    points.turn(true);
    still.state = state({ fromSwaps: one });
    await points.visit();
    still.state = state({ balance: one, claimed: one });
    const claimed = await points.claim();
    expect([points.state.state?.balance, points.extra]).toEqual([0, one]);
    points.show(claimed!);
    expect([points.state.state?.balance, points.extra]).toEqual([one, 0]);
  });

  it("of a late answer never take a claim back", async () => {
    const { still, points } = model();
    points.turn(true);
    let let_ = (_: PointsState): void => undefined;
    still.answer = () => new Promise((resolve) => (let_ = resolve));
    const visit = points.visit();
    await tick();
    still.answer = async () => state({ balance: one, claimed: one });
    points.show((await points.claim())!);
    let_(state({ balance: 0, fromSwaps: one }));
    await visit;
    expect([points.state.state?.balance, points.extra]).toEqual([one, 0]);
  });

  it("stay while nobody answers, and the trouble has its name", async () => {
    const { still, points } = model();
    points.turn(true);
    still.state = state({ balance: one });
    await points.visit();
    for (const [trouble, shown] of [["offline", "offline"], ["refused", "refused"], ["tomorrow", "tomorrow"], ["locked", "locked"], ["closed", "offline"], ["nothing", null]] as const) {
      still.fail(trouble);
      await points.visit();
      expect([points.state.trouble, points.state.state?.balance, points.state.isAsking]).toEqual([shown, one, false]);
    }
    still.answer = async () => still.state;
    await points.visit();
    expect(points.state.trouble).toBeNull();
  });

  it("make a dot when something is there to claim, also after a new start and without asking", async () => {
    const { still, points } = model();
    points.turn(true);
    const dot = async (more: Partial<PointsState>) => {
      still.state = state(more);
      await points.visit();
      return points.hasNews;
    };
    expect(await dot({ dripped: 3600 })).toBe(false);
    expect(await dot({ dripped: 86_400 })).toBe(true);
    expect(await dot({ dripped: 10, fromTasks: 12_960 })).toBe(true);
    expect(await dot({ dripped: 80_000 })).toBe(false);
    const asked = still.asked.length, later = model(still).points;
    await later.load();
    expect([later.hasNews, later.drip]).toEqual([false, 0]);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 10_000_000 });
    expect(later.hasNews).toBe(true);
    vi.useRealTimers();
    expect(still.asked).toHaveLength(asked);
  });
});

describe("what a task says", () => {
  const task = { id: "swap", points: one, goal: 5, reached: 0, measure: "dollars", isDone: false } as const;
  it("is the hint, then the count, then done", () => {
    expect(wordsFor(task)!.note).toBe("Any coin but GRAM");
    expect(wordsFor(task, true)!.note).toBe("$0 of $5");
    expect(wordsFor({ ...task, reached: 3.2 })!.note).toBe("$3.20 of $5");
    expect(wordsFor({ ...task, reached: 5, isDone: true })!.note).toBe("Done");
    expect(wordsFor({ ...task, id: "coins", measure: "coins", goal: 3, reached: 2 })).toMatchObject({ note: "2 of 3", parts: 3 });
    expect(wordsFor({ ...task, id: "hold", measure: "days", goal: 30, reached: 12 })).toMatchObject({ note: "12 of 30 days", parts: 1 });
    // The server may know one this app has no words for.
    expect(wordsFor({ ...task, id: "dance" })).toBeNull();
    expect(wordsFor({ ...task, id: "toString" })).toBeNull();
  });
});

describe("in the whole app", () => {
  // The book of moves goes to the same server, and needs no yes: what it sends can't be read there (docs/book-sync.md). It has a pretend server of its own.
  const wire = { now: new PretendPoints(), book: new PretendBook() };
  let net: PretendNetwork, phone: PretendPhone;
  beforeEach(() => {
    [net, phone, wire.now, wire.book] = [new PretendNetwork(), new PretendPhone(), new PretendPoints(), new PretendBook()];
    net.holdings.set(usdcNear, 100_000_000n);
  });
  afterEach(() => vi.useRealTimers());

  function app() {
    const http: typeof net.http = wire.book.wrap((request) => (request.url.startsWith(server) ? wire.now.http(request) : net.http(request)));
    const { service } = net.app(phone, { http, server, who: () => "user=1&hash=ab" });
    return { service, model: new WalletModel(service) };
  }
  /** The way in that makes a wallet, with the tick on the page of risks or without. */
  async function made(isAgreed: boolean) {
    const { service, model } = app();
    await service.open();
    await service.restore([...phraseWords], password);
    if (isAgreed) model.points.turn(true);
    return { service, model };
  }
  const settle = async () => {
    for (let turn = 0; turn < 60; turn += 1) await tick();
  };

  it("a yes on the way in is told once, with one opening that day", async () => {
    const { model } = await made(true);
    model.enter();
    await settle();
    expect(wire.now.paths.toSorted()).toEqual(["/device/open", "/points/code", "/points/hello"]);
    model.lock();
    model.enter();
    await settle();
    expect(wire.now.paths).toHaveLength(3);
  });

  it("without a yes nothing is sent at all", async () => {
    const { model } = await made(false);
    model.enter();
    await settle();
    model.lock();
    model.enter();
    await settle();
    expect(wire.now.requests).toEqual([]);
    expect(phone.notes.items.has("ryme.points")).toBe(false);
    // The sealed book of moves did go, as it does with a yes too, and never with who is asking.
    expect(wire.book.actions).toContain("since");
    expect(wire.book.requests.every(({ headers }) => headers?.["X-Ryme-Telegram"] === undefined)).toBe(true);
  });

  it("opening the app asks for no points, and the yes is still there", async () => {
    (await made(true)).model.enter();
    await settle();
    const before = wire.now.requests.length, { service, model } = app();
    await service.open();
    model.enter();
    await settle();
    expect(model.points.state.isOn).toBe(true);
    expect(wire.now.requests).toHaveLength(before);
  });

  it("a log out takes the yes, the numbers and the key along", async () => {
    const { service, model } = await made(true);
    model.enter();
    await settle();
    wire.now.answers.push([200, good({ told: ["address"] })]);
    await model.points.visit();
    expect([...phone.notes.items.keys()]).toEqual(expect.arrayContaining(["ryme.points", "ryme.told"]));
    expect(await service.chatKey()).not.toBeNull();
    // The agent's own addresses: the NEAR account and the TON one, and none once logged out.
    expect(service.ownAddresses()).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^UQ[\w-]{46}$/)]);
    expect(await model.logOut(password)).toBeNull();
    expect(model.points.state).toMatchObject({ isOn: null, state: null });
    expect(service.ownAddresses()).toEqual([]);
    // The day of the last opening stays. It is one date, and the next wallet on this phone is not a second opening.
    expect([...phone.notes.items.keys()].toSorted()).toEqual(["ryme.left", "ryme.moves", "ryme.opened"].filter((name) => phone.notes.items.has(name)));
    expect([...phone.secrets.items]).toEqual([]);
    await expect(service.points({ kind: "visit" })).rejects.toMatchObject({ trouble: "offline" });
  });

  it("an answer that comes after a log out is nobody's, and writes nothing down", async () => {
    const { service, model } = await made(true);
    model.enter();
    await settle();
    let let_ = (): void => undefined;
    const { http } = wire.now;
    Object.assign(wire.now, { http: async (request: Parameters<typeof http>[0]) => (await new Promise<void>((resolve) => (let_ = resolve)), http(request)) });
    wire.now.answers.push([200, good({ told: ["address"], balance: "5" })]);
    const late = service.points({ kind: "visit" });
    await settle();
    await service.logOut(password);
    let_();
    await expect(late).rejects.toMatchObject({ trouble: "offline" });
    expect(phone.notes.items.has("ryme.told")).toBe(false);
  });

  it("and a question whose wallet was logged out of while it was put together is never sent", async () => {
    const { service, model } = await made(true);
    model.enter();
    await settle();
    let let_ = (): void => undefined, isArmed = true;
    const { get } = phone.notes;
    phone.notes.get = async (key: string) => {
      // Only the read of the moves that goes with the question, and not a refresh that runs beside it.
      if (key === "ryme.moves" && isArmed && /\.points \(/.test(new Error().stack ?? "")) (isArmed = false), await new Promise<void>((resolve) => (let_ = resolve));
      return get.call(phone.notes, key);
    };
    const before = wire.now.requests.length, late = service.points({ kind: "visit" });
    await settle();
    expect(isArmed).toBe(false);
    await service.logOut(password);
    let_();
    await expect(late).rejects.toMatchObject({ trouble: "offline" });
    expect(wire.now.requests).toHaveLength(before);
  });

  it("a wallet that was only ever opened with a face says that it needs the password once", async () => {
    const { service, model } = await made(true);
    for (const [name, text] of phone.secrets.items) phone.secrets.items.set(name, JSON.stringify({ ...JSON.parse(text), points: undefined }));
    model.enter();
    await settle();
    expect(model.points.state.trouble).toBe("locked");
    expect(await service.chatKey()).toBeNull();
    await service.unlock({ kind: "face" });
    await model.points.visit();
    expect(model.points.state.trouble).toBe("locked");
    expect(wire.now.paths.filter((path) => path !== "/device/open")).toEqual([]);
    await service.unlock({ kind: "password", password });
    await model.points.visit();
    expect(model.points.state.trouble).toBeNull();
    expect(wire.now.paths).toContain("/points/visit");
  });

  it("the phone-only book of an older version goes", async () => {
    const { service, model } = await made(false), id = [...phone.secrets.items.values()].map((text) => JSON.parse(text) as { account?: string }).find(({ account }) => account)!.account!;
    phone.notes.items.set("ryme.points", JSON.stringify({ account: id, points: '{"balance":1100}' }));
    await model.points.load();
    expect(model.points.state.isOn).toBe(false);
    expect(phone.notes.items.has("ryme.points")).toBe(false);
    // Another wallet's is left alone, because another copy of the app may be open on it.
    const other = JSON.stringify({ account: "f".repeat(64), kept: "{}" });
    phone.notes.items.set("ryme.points", other);
    expect(await service.pointsNote()).toBeNull();
    expect(phone.notes.items.get("ryme.points")).toBe(other);
  });
});
