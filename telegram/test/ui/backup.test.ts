import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WalletModel } from "../../src/ui/model";
import { BackupModel, litFor, questionsAbout } from "../../src/ui/settings/backup";
import { WalletError } from "../../src/wallet";
import { PretendNetwork } from "../pretend-network";
import { PretendPhone, tick } from "../pretend-phone";
import { firstLook, password, phraseWords } from "../support";

/** The check of the 12 words, over the real engine and without a page. */
vi.mock("../../src/ui/glide", () => ({ glide: (change: () => void) => change(), settled: () => Promise.resolve(), reducedMotion: () => true }));
vi.mock("../../src/ui/shell", async () => {
  const { Store } = await import("../../src/ui/store"), nothing = () => undefined;
  return { sight: new Store({ isAway: false, isCovered: false }), tap: nothing, pick: nothing, succeeded: nothing, warned: nothing };
});
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => void vi.useRealTimers());

async function made() {
  const phone = new PretendPhone(), { service } = new PretendNetwork().app(phone);
  await service.create(password);
  const words = await service.backupWords(password), model = new WalletModel(service), backup = new BackupModel(model);
  return { phone, service, words, model, backup };
}
/** A tap, and the moment a right word stays lit. */
async function tapOn(backup: BackupModel, word: string): Promise<void> {
  const done = backup.pick(word);
  await vi.advanceTimersByTimeAsync(litFor);
  await done;
}
const wrongOf = (backup: BackupModel) => backup.question!.choices.find((word) => word !== backup.question!.answer)!;

describe("the backup", () => {
  it("takes the password and then the face", async () => {
    const { backup, phone, words } = await made();
    expect(await backup.open("wrong horse")).toEqual({ kind: "wrongPassword" });
    expect([backup.state.step, backup.state.words]).toEqual(["closed", []]);
    expect(await backup.open(password)).toBeNull();
    expect([backup.state.step, backup.state.words, phone.face.reasons]).toEqual(["words", words, [firstLook, "Show your seed phrase", "Show your seed phrase"]]);
  });

  it("is saved after three right words and not before. A wrong one leads back to the words, and then it asks anew", async () => {
    const { backup, service, model } = await made();
    await backup.open(password);
    for (let round = 0; round < 3; round += 1) {
      backup.check();
      for (let right = 0; right < round; right += 1) await tapOn(backup, backup.question!.answer);
      const before = backup.state.questions;
      await tapOn(backup, wrongOf(backup));
      expect([backup.state.step, service.isBackedUp()]).toEqual(["wrong", false]);
      // The page of a wrong word takes no more taps.
      await tapOn(backup, before[round]!.answer);
      backup.seeAgain();
      expect(backup.state.step).toBe("words");
      backup.check();
      expect([backup.state.turn, backup.state.questions === before]).toEqual([0, false]);
    }
    for (let right = 0; right < 3; right += 1) {
      expect([backup.state.step, service.isBackedUp()]).toEqual(["ask", false]);
      await tapOn(backup, backup.question!.answer);
    }
    expect([backup.state.step, service.isBackedUp(), model.state.isBackedUp, backup.state.words, backup.state.questions]).toEqual(["done", true, true, [], []]);
  });

  it("is not saved by two taps on one right word, nor by a page that was closed while it was lit", async () => {
    const { backup, service } = await made();
    await backup.open(password);
    backup.check();
    const { answer } = backup.question!, both = [backup.pick(answer), backup.pick(answer)];
    await vi.advanceTimersByTimeAsync(litFor);
    await Promise.all(both);
    expect(backup.state.turn).toBe(1);
    // A finger that slips onto another word while the right one is lit does not undo it.
    const right = backup.pick(backup.question!.answer);
    await tapOn(backup, wrongOf(backup));
    await right;
    expect([backup.state.step, backup.state.turn]).toEqual(["ask", 2]);
    const last = backup.pick(backup.question!.answer);
    backup.close();
    await vi.advanceTimersByTimeAsync(litFor);
    await last;
    expect([backup.state.step, service.isBackedUp()]).toEqual(["closed", false]);
  });

  it("shows no words to a page that was closed, or put away, while they were read", async () => {
    const { backup } = await made();
    const late = backup.open(password);
    backup.close();
    expect(await late).toBeNull();
    for (let turn = 0; turn < 20; turn += 1) await tick();
    expect([backup.state.step, backup.state.words]).toEqual(["closed", []]);
  });

  it("asks about the paper: three places in its order, and four words from it to pick from", () => {
    const asked = new Set<number>();
    for (let turn = 0; turn < 400; turn += 1) {
      const questions = questionsAbout(phraseWords), places = questions.map(({ place }) => place);
      expect(places).toEqual([...new Set(places)].sort((a, b) => a - b));
      expect(places).toHaveLength(3);
      for (const { place, answer, choices } of questions) {
        asked.add(place);
        expect([answer, new Set(choices).size, choices.length, choices.includes(answer)]).toEqual([phraseWords[place - 1], 4, 4, true]);
        expect(choices.every((word) => phraseWords.includes(word))).toBe(true);
      }
    }
    expect(asked.size).toBe(12);
    // The same word at more than one place is still one choice.
    for (const { choices } of questionsAbout([...Array<string>(11).fill("abandon"), "about"])) expect([...choices].sort()).toEqual(["abandon", "about"]);
  });

  it("a problem keeps its name", async () => {
    const { backup, service } = await made();
    service.backupWords = () => Promise.reject(new WalletError({ kind: "keyTrouble" }));
    expect(await backup.open(password)).toEqual({ kind: "keyTrouble" });
  });
});
