import { useEffect, useRef, useState } from "react";
import { type WordList, wordList } from "../../engine";
import type { WalletProblem } from "../../wallet";
import { useApp } from "../context";
import { isMac } from "../device";
import { Button } from "../kit/Button";
import { t, tp } from "../i18n";
import { pick, sight } from "../shell";
import { useStore } from "../store";
import { reason } from "../words";
import { StepPage } from "./Start";

/** Whether it is sure that nothing of them is left there. Some Telegrams let no page write to the clipboard. */
const emptyClipboard = (): Promise<boolean> => Promise.resolve().then(() => navigator.clipboard.writeText("")).then(() => true, () => false);

/** Null until it is here. It is on its way since the app opened, and the engine reads the phrase again, so a page without it only helps less. */
function useWordList(): WordList | null {
  const [list, setList] = useState<WordList | null>(null);
  useEffect(() => {
    let isWanted = true;
    wordList().then((found) => isWanted && setList(found), () => undefined);
    return () => void (isWanted = false);
  }, []);
  return list;
}

const tidy = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");

export function Words({ words, problem, change, done, isWorking = false }: { words: string[]; problem: WalletProblem | null; change: (words: string[]) => void; done: () => void; isWorking?: boolean }) {
  const { face, model } = useApp();
  const [isCleared, setCleared] = useState(false);
  /** How many words were in a text that has more than twelve. None of them is taken: cut to twelve, they can open a wallet that nobody meant. */
  const [tooMany, setTooMany] = useState(0);
  const isCovered = useStore(sight, (s) => s.isCovered);
  const cells = useRef<(HTMLInputElement | null)[]>([]);
  const [at, setAt] = useState<number | null>(null);
  const list = useWordList();
  const isWord = (word: string) => !list || list.includes(word);
  // The one that is being typed is no mistake yet.
  const odd = words.findIndex((word, i) => word !== "" && at !== i && !isWord(word)), left = words.filter((word, i) => !word || (i === at && !isWord(word))).length;
  const typed = at === null ? "" : words[at]!;
  // On a Mac they are dots, and a guess beside them would spell them out.
  const close = !list || isMac() || !typed ? [] : list.filter((word) => word.startsWith(typed)), ideas = close.length === 1 && close[0] === typed ? [] : close.slice(0, 3);
  const wrong = problem?.kind === "unknownWord" ? problem.word : null;

  const trouble = tooMany > 0 ? t("Ryme's seed phrase has 12 words. This one has {count}.", { count: tooMany }) : problem && reason(problem, face);

  const move = (to: number) => (to < 12 ? cells.current[to]?.focus() : cells.current[11]?.blur());
  const put = (place: number, text: string) => {
    const many = text.trim().split(/\s+/).map(tidy).filter(Boolean);
    setTooMany(many.length > 12 ? many.length : 0);
    if (many.length > 12) return;
    const next = [...words];
    // All 12 pasted into one box land in their own.
    if (many.length > 1) {
      // Nobody types twelve words at once. They came from the clipboard, where every other app could read them next. A phrase that does not
      // hold stays there: it may be the only copy at hand.
      if (many.length === 12) void model.service.checkPhrase(many).then(() => emptyClipboard().then(setCleared), () => undefined);
      const start = many.length === 12 ? 0 : place;
      many.slice(0, 12 - start).forEach((word, i) => (next[start + i] = word));
      change(next);
      return move(Math.min(11, start + many.length));
    }
    next[place] = tidy(text);
    change(next);
    if (/\s$/.test(text) && next[place]) move(place + 1);
  };

  return (
    <StepPage
      key="words"
      at={null}
      title={t("Enter your seed phrase")}
      text={
        isMac()
          ? t("The one you wrote down from Ryme: all 12 words, in order. They stay hidden here, and a red box is a word to check.")
          : t("The one you wrote down from Ryme: all 12 words, in order. Use the keyboard that came with your phone: another one could send what you type to its maker.")
      }
      action={
        <>
          {/* What is wrong stands where people look for what is next: under the words it can be off the page. */}
          {trouble ? (
            <p key="trouble" className="words-left wrong" role="alert" data-testid="start-trouble">
              {trouble}
            </p>
          ) : (
            <p key="left" className="words-left" role="status">
              {left > 0
                ? tp(left, { one: "{count} word to go", other: "{count} words to go" })
                : odd >= 0
                  ? t("Check word {number}", { number: odd + 1 })
                  : isCleared
                    ? t("All 12 are in, and your clipboard is clear.")
                    : t("All 12 are in.")}
            </p>
          )}
          <Button isDisabled={left > 0 || odd >= 0} isBusy={isWorking} onClick={done} id="next">
            {t("Continue")}
          </Button>
        </>
      }
    >
      <ol className="cells" data-covered={isCovered || undefined} data-keeps-keyboard="" data-enter="rise" data-enter-wait={220} data-leave="">
        {words.map((word, i) => {
          const isOdd = word !== "" && at !== i && (!isWord(word) || word === wrong);
          return (
            <li key={i}>
              <label className="cell" data-wrong={isOdd || undefined}>
                <span aria-hidden="true">{i + 1}</span>
                <input
                  ref={(cell) => void (cells.current[i] = cell)}
                  type={isMac() ? "password" : "text"}
                  value={word}
                  aria-label={t("Word {number}", { number: i + 1 })}
                  aria-invalid={isOdd || undefined}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint={i === 11 ? "done" : "next"}
                  data-testid={`word-${i + 1}`}
                  onChange={(event) => put(i, event.target.value)}
                  onPaste={(event) => {
                    const text = event.clipboardData.getData("text");
                    if (!/\S\s+\S/.test(text)) return;
                    event.preventDefault();
                    put(i, text);
                  }}
                  onFocus={() => setAt(i)}
                  onBlur={() => setAt((now) => (now === i ? null : now))}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (ideas.length === 1) put(i, ideas[0]!);
                      move(i + 1);
                    }
                    if (event.key === "Backspace" && !word && i > 0) {
                      event.preventDefault();
                      move(i - 1);
                    }
                  }}
                />
              </label>
            </li>
          );
        })}
      </ol>
      <div className="ideas" data-covered={isCovered || undefined}>
        {ideas.map((idea) => (
          <button
            key={idea}
            type="button"
            className="idea"
            // Keeps the keyboard up: the box would lose focus before the tap counts.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              if (at === null) return;
              pick();
              put(at, idea);
              move(at + 1);
            }}
          >
            {idea}
          </button>
        ))}
      </div>
    </StepPage>
  );
}
