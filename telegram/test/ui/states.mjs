import { agentStates } from "./agent-states.mjs";

const swap = [["click", "coin-ETH"], ["wait", 700], ["click", "coin-swap"], ["wait", 700], ["type", "amount", "0.5"], ["wait", 1000]];
const none = [["click", "coin-USDC"], ["wait", 700], ["click", "coin-swap"], ["wait", 700]];
const toGet = [["click", "coin-USDT"], ["wait", 700], ["click", "coin-swap"], ["wait", 700]];
const how = [["click", "create"], ["wait", 700]];
const risks = [...how, ["click", "next"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quiet words"], ["click", "next"], ["wait", 700], ["run", "document.querySelector('[data-testid=agree]').click()"]];
const without = [["click", "shut-other"], ["wait", 700]];
const eth = "0x52908400098527886E0F7030069857D2E4169EE7";
const send = [["click", "send"], ["wait", 600]];
const usdc = [["click", "coin-USDC"], ["wait", 600], ["click", "coin-send"], ["wait", 600], ["type", "address", eth], ["wait", 200], ["press", "Base"], ["wait", 300], ["type", "amount", "250"], ["wait", 200]];
const review = [...usdc, ["click", "review"], ["wait", 1200]];
const receive = (coin, network) => [["click", "receive"], ["wait", 600], ["click", `pick-${coin}`], ["wait", 600], ...(network ? [["click", `network-${network}`]] : []), ["wait", 1300]];
const backup = [["click", "settings"], ["wait", 600], ["click", "settings-backup"], ["wait", 600]];
const words = [...backup, ["click", "show-words"], ["wait", 600], ["type", "password", "plain sample"], ["click", "password-approve"], ["wait", 1400]];
/** Finds out what is asked from the words themselves, and taps the right one or a wrong one. */
const read = ["run", "window.kept = [...document.querySelectorAll('[data-testid=words] li')].map((li) => li.lastChild.textContent)"];
const answer = (isRight) => ["run", `{ const place = +document.querySelector('[data-testid=question]').textContent.match(/\\d+/)[0]; [...document.querySelectorAll('[data-testid=choice]')].find((one) => (one.textContent === window.kept[place - 1]) === ${isRight}).click(); }`];
const asked = [...words, read, ["click", "wrote"], ["wait", 800]];
const leave = [["click", "settings"], ["wait", 600], ["click", "settings-log"], ["wait", 1300]];
const go = [...swap, ["click", "approve"]];

/** [name, query, steps]. The first number keeps them in the order of a walk. */
export const states = [
  ["01-welcome", "sample=new"],
  ["02-how", "sample=new", how],
  ["03-password", "sample=new", [...how, ["click", "next"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quiet words"]]],
  ["04-password-differs", "sample=new", [...how, ["click", "next"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quite wordss"]]],
  ["05-risks", "sample=new", risks],
  ["06-words", "sample=new", [["click", "restore"], ["wait", 600], ...["orbit", "canvas", "maple", "brisk", "tunnel", "velvet", "harbor"].map((word, i) => ["type", `word-${i + 1}`, word]), ["type", "word-8", "or"], ["wait", 300]]],
  ["07-words-do-not-fit", "sample=new", [["click", "restore"], ["wait", 600], ["type", "word-1", "orbit canvas maple brisk tunnel velvet harbor orange silent pepper cotton orbit"], ["click", "next"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quiet words"], ["click", "next"], ["wait", 1800]]],
  ["08-unlock", "sample=face-slow"],
  ["09-unlock-refused", "sample=refused", [["wait", 1200]]],
  ["10-key-gone", "sample=key-gone"],
  ["15-left-behind", "sample=left-behind"],
  ["16-left-behind-without", "sample=left-behind", without],
  ["17-left-behind-close-old", "sample=left-behind", [...without, ["click", "restore"], ["wait", 600], ["type", "word-1", "gentle ripple canvas orbit maple ladder velvet harbor pencil sunset cotton anchor"], ["click", "next"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quiet words"], ["click", "next"], ["wait", 1600]]],
  ["18-left-behind-risks", "sample=left-behind", [...without, ...risks]],
  ["11-unreadable", "sample=unreadable"],
  ["12-unsupported", "sample=unsupported"],
  ["13-unlock-forgot", "sample=refused", [["wait", 1200], ["type", "password", "not it at all"], ["click", "password-approve"], ["wait", 900]]],
  ["14-forgot-words", "sample=refused", [["wait", 1200], ["type", "password", "not it at all"], ["click", "password-approve"], ["wait", 900], ["click", "forgot"], ["wait", 700]]],
  ["20-home", "sample=full&open"],
  ["21-home-loading", "sample=loading&open"],
  ["22-home-offline", "sample=offline&open"],
  ["23-home-offline-cold", "sample=offline-cold&open"],
  ["24-home-first-time", "sample=empty&open"],
  ["24-home-first-time-offline", "sample=offline-empty&open"],
  ["24-receive-before-first-read", "sample=loading&open", [["click", "receive"], ["wait", 700]]],
  ["25-home-near-arrived", "sample=arrived&open"],
  ["26-home-unpriced", "sample=unpriced&open"],
  ["27-home-big", "sample=big&open"],
  ["28-home-moves", "sample=moves&open"],
  ["28-home-landed", "sample=landed&open"],
  ["28-home-unlisted", "sample=unlisted&open", [["run", "document.querySelector('.scroller').scrollTop = 9999"]]],
  ["29-move", "sample=moves&open", [["run", "document.querySelectorAll('[data-testid=move]')[1].click()"], ["wait", 900]]],
  ["29-move-done", "sample=landed&open", [["click", "move"], ["wait", 900]]],
  ["30-coin-chart", "sample=full&open", [["click", "coin-ETH"], ["wait", 900]]],
  ["31-coin-activity", "sample=full&open", [["click", "coin-ETH"], ["wait", 700], ["click", "turn"], ["wait", 800]]],
  ["80-tab-activity", "sample=full&open", [["click", "tab-activity"], ["wait", 700]]],
  ["81-tab-activity-moves", "sample=moves&open", [["click", "tab-activity"], ["wait", 700]]],
  ["82-tab-activity-swaps", "sample=full&open", [["click", "tab-activity"], ["wait", 700], ["run", "document.querySelectorAll('.filters input')[3].click()"], ["wait", 700]]],
  ["83-tab-activity-search", "sample=full&open", [["click", "tab-activity"], ["wait", 700], ["click", "activity-look"], ["type", "activity-search", "7xKX"]]],
  ["84-tab-activity-nothing-found", "sample=full&open", [["click", "tab-activity"], ["wait", 700], ["click", "activity-look"], ["type", "activity-search", "zzz"]]],
  ["85-tab-activity-empty", "sample=empty&open", [["click", "tab-activity"], ["wait", 700]]],
  ["86-tab-activity-offline", "sample=offline-cold&open", [["click", "tab-activity"], ["wait", 700]]],
  ["87-tab-on-its-way", "sample=full&open", [["run", "document.querySelector('[data-testid=tab-points]').click(); document.getAnimations().filter((one) => one.effect.target?.className === 'tab-puck').forEach((one) => { one.pause(); one.currentTime = 90; })"]]],
  ["32-coin-no-chart", "sample=offline&open", [["click", "coin-ETH"], ["wait", 900]]],
  ["33-coin-not-held", "sample=empty&open", [["click", "coin-SOL"], ["wait", 900]]],
  ["33-coin-on-its-way", "sample=coming&open", [["click", "coin-USDT"], ["wait", 900]]],
  ["33-coin-stranger", "sample=stranger&open", [["click", "coin-JUNK"], ["wait", 900]]],
  ["34-coin-activity-none", "sample=full&open", [["click", "coin-LINK"], ["wait", 700], ["click", "turn"], ["wait", 800]]],
  ["40-swap-empty", "sample=full&open", swap.slice(0, 4)],
  ["40-swap-none", "sample=empty&open", none],
  ["40-swap-none-typed", "sample=empty&open", [...none, ["type", "amount", "25"], ["wait", 500]]],
  ["40-swap-none-offline", "sample=offline-empty&open", none],
  ["40-swap-to-get", "sample=coming&open", toGet],
  ["40-swap-to-get-price", "sample=coming&open", [...toGet, ["click", "share-25"], ["wait", 1100]]],
  ["40-swap-to-get-picker", "sample=coming&open", [...toGet, ["click", "get-coin"], ["wait", 700]]],
  ["41-swap", "sample=full&open", swap],
  ["42-swap-details", "sample=full&open", [...swap, ["click", "details"], ["wait", 600]]],
  ["43-swap-picker", "sample=full&open", [...swap, ["click", "get-coin"], ["wait", 700]]],
  ["44-swap-picker-none", "sample=full&open", [...swap, ["click", "get-coin"], ["wait", 700], ["type", "search", "zzz"]]],
  ["45-swap-not-enough", "sample=full&open", [...swap, ["type", "amount", "2"], ["wait", 600]]],
  ["46-swap-too-small", "sample=full&open", [...swap, ["type", "amount", "0.0001"], ["wait", 900]]],
  ["47-swap-costly", "sample=costly&open", swap],
  ["48-swap-still-checking", "sample=still-checking&open", [...go, ["wait", 1600]]],
  ["50-swap-waiting-face", "sample=face-slow&open", go],
  ["51-swap-face-refused", "sample=refused&open", [...go, ["wait", 1500]]],
  ["52-swap-wrong-password", "sample=refused&open", [...go, ["wait", 1500], ["type", "password", "not it at all"], ["click", "password-approve"], ["wait", 900]]],
  ["53-swap-price-moved", "sample=moved&open", [...go, ["wait", 2200]]],
  ["54-swap-checking", "sample=checking&open", [...go, ["wait", 1600]]],
  ["55-swap-swapping", "sample=full&open", [...go, ["wait", 2200]]],
  ["56-swap-done", "sample=full&open", [...go, ["wait", 5600]]],
  ["57-swap-refunded", "sample=refunded&open", [...go, ["wait", 5600]]],
  ["58-swap-held", "sample=held&open", [...go, ["wait", 5600]]],
  ["59-swap-never-left", "sample=never-left&open", [...go, ["wait", 5600]]],
  ["60-send-empty", "sample=full&open", send],
  ["60-send-none", "sample=empty&open", send],
  ["60-send-none-typed", "sample=empty&open", [...send, ["type", "address", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"], ["type", "amount", "2"], ["wait", 300]]],
  ["60-send-none-offline", "sample=offline-empty&open", send],
  ["60-send-none-to-receive", "sample=empty&open", [...send, ["click", "receive-first"], ["wait", 1300]]],
  ["60-send-none-picker", "sample=empty&open", [...send, ["type", "address", eth], ["click", "send-coin"], ["wait", 700]]],
  ["61-send-networks", "sample=full&open", usdc.slice(0, 6)],
  ["62-send", "sample=full&open", usdc],
  ["63-send-wrong-coin", "sample=full&open", [...send, ["type", "address", eth], ["wait", 300]]],
  ["64-send-unknown", "sample=full&open", [...send, ["type", "address", "hello there"], ["wait", 300]]],
  ["65-send-too-much", "sample=full&open", [...usdc, ["type", "amount", "5000"], ["wait", 300]]],
  ["66-send-picker", "sample=full&open", [...send, ["click", "send-coin"], ["wait", 600]]],
  ["67-send-comment", "sample=gram&open", [["click", "coin-GRAM"], ["wait", 600], ["click", "coin-send"], ["wait", 600], ["type", "address", "UQDrjaLahLkMB-hMCmkzOyBuHJ139ZUYmPHu6RRBKnbdLIYI"], ["wait", 300], ["type", "amount", "20"], ["type", "comment", "104826615"], ["wait", 200]]],
  ["70-review", "sample=full&open", review],
  ["71-review-two-payments", "sample=two-payments&open", review],
  ["72-review-comment", "sample=gram&open", [["click", "coin-GRAM"], ["wait", 600], ["click", "coin-send"], ["wait", 600], ["type", "address", "UQDrjaLahLkMB-hMCmkzOyBuHJ139ZUYmPHu6RRBKnbdLIYI"], ["wait", 300], ["type", "amount", "20"], ["type", "comment", "104826615"], ["wait", 200], ["click", "review"], ["wait", 1200]]],
  ["73-review-moved", "sample=moved&open", [...review, ["click", "approve"], ["wait", 2200]]],
  ["74-review-still-checking", "sample=still-checking&open", [...review, ["click", "approve"], ["wait", 1500]]],
  ["75-review-password", "sample=refused&open", [...review, ["click", "approve"], ["wait", 1500]]],
  ["76-send-moving", "sample=full&open", [...review, ["click", "approve"], ["wait", 2200]]],
  ["77-send-done", "sample=full&open", [...review, ["click", "approve"], ["wait", 5600]]],
  ["80-receive-picker", "sample=full&open", [["click", "receive"], ["wait", 700]]],
  ["81-receive-networks", "sample=full&open", receive("USDC").slice(0, 4)],
  ["82-receive", "sample=full&open", receive("USDC", "base")],
  ["83-receive-gram", "sample=full&open", receive("GRAM")],
  ["84-receive-memo", "sample=full&open", receive("XLM")],
  ["85-receive-not-backed-up", "sample=not-backed-up&open", receive("BTC")],
  ["86-receive-near-waiting", "sample=arrived&open", [["click", "waiting-near"], ["wait", 1500]]],
  ["87-receive-short", "sample=short&open", [...receive("BTC"), ["wait", 1800]]],
  ["88-receive-found", "sample=arrived&open", [...receive("BTC"), ["wait", 1500]]],
  ["88-receive-confirmed", "sample=arrived&open", [...receive("BTC"), ["wait", 3800]]],
  ["89-receive-done", "sample=arrived&open", [...receive("BTC"), ["wait", 6400]]],
  ["90-settings", "sample=not-backed-up&open", [["click", "settings"], ["wait", 600]]],
  ["91-settings-no-face", "sample=no-face&open", [["click", "settings"], ["wait", 600]]],
  ["92-settings-turn-on-face", "sample=no-face&open", [["click", "settings"], ["wait", 600], ["click", "settings-turn"], ["wait", 600]]],
  ["93-backup", "sample=not-backed-up&open", backup],
  ["93-backup-good-to-know", "sample=not-backed-up&open", [...backup, ["click", "good-to-know"], ["wait", 600]]],
  ["93-backup-password", "sample=not-backed-up&open", words.slice(0, 6)],
  ["94-backup-words", "sample=not-backed-up&open", words],
  ["94-backup-ask", "sample=not-backed-up&open", asked],
  ["94-backup-ask-right", "sample=not-backed-up&open", [...asked, ["run", "window.setTimeout = new Proxy(window.setTimeout, { apply: (real, self, [run, wait]) => real(run, wait === 450 ? 9000 : wait) })"], answer(true)]],
  ["94-backup-wrong", "sample=not-backed-up&open", [...asked, answer(false), ["wait", 700]]],
  ["94-backup-done", "sample=not-backed-up&open", [...asked, answer(true), ["wait", 1200], answer(true), ["wait", 1200], answer(true), ["wait", 1200]]],
  ["94-backup-saved", "sample=full&open", backup],
  ["97-log-out-saved", "sample=full&open", leave],
  ["97-log-out-empty", "sample=empty&open", leave],
  ["97-log-out-1", "sample=not-backed-up&open", leave],
  ["97-log-out-2", "sample=not-backed-up&open", [...leave, ["click", "log-out-anyway"], ["wait", 600]]],
  ["97-log-out-2-moving", "sample=moves&open", [...leave, ["click", "log-out-anyway"], ["wait", 600]]],
  ["97-log-out-3", "sample=not-backed-up&open", [...leave, ["click", "log-out-anyway"], ["wait", 600], ["click", "log-out-sure"], ["wait", 600]]],
  ["97-log-out-3-held", "sample=not-backed-up&open", [...leave, ["click", "log-out-anyway"], ["wait", 600], ["click", "log-out-sure"], ["wait", 600], ["hold", "log-out-hold", 500]]],
  ["97-log-out-could-not", "sample=stuck&open", [...leave, ["click", "log-out-anyway"], ["wait", 600], ["click", "log-out-sure"], ["wait", 600], ["hold", "log-out-hold", 2400], ["up"], ["wait", 600], ["type", "password", "plain sample"], ["click", "log-out-approve"], ["wait", 1200]]],
  ["98-logged-out", "sample=full&open", [...leave, ["click", "log-out"], ["wait", 600], ["type", "password", "plain sample"], ["click", "log-out-approve"], ["wait", 2000]]],
  ["98-logged-out-owed", "sample=owed&open", [...leave, ["click", "log-out-anyway"], ["wait", 600], ["click", "log-out-sure"], ["wait", 600], ["hold", "log-out-hold", 2400], ["up"], ["wait", 600], ["type", "password", "plain sample"], ["click", "log-out-approve"], ["wait", 2000]]],
  ["98-logged-out-older", "sample=older&open", [...leave, ["click", "log-out-anyway"], ["wait", 600], ["click", "log-out-sure"], ["wait", 600], ["hold", "log-out-hold", 2400], ["up"], ["wait", 600], ["type", "password", "plain sample"], ["click", "log-out-approve"], ["wait", 2000]]],
  ["95-change-password", "sample=full&open", [["click", "settings"], ["wait", 600], ["click", "settings-change"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quiet words"]]],
  ["95-change-password-old", "sample=not-backed-up&open", [["click", "settings"], ["wait", 600], ["click", "settings-change"], ["wait", 600], ["type", "new-password", "three quiet words"], ["type", "new-password-again", "three quiet words"], ["click", "change-password"], ["wait", 700]]],
  ["96-terms", "sample=full&open", [["click", "settings"], ["wait", 600], ["click", "settings-terms"], ["wait", 600]]],
];
states.push(["78-review-long", "sample=big&open", [["click", "coin-SHIB"], ["wait", 600], ["click", "coin-send"], ["wait", 600], ["type", "address", eth], ["wait", 300], ["click", "max"], ["wait", 200], ["click", "review"], ["wait", 1200]]]);
states.push(["60-swap-long", "sample=big&open", [["click", "coin-SHIB"], ["wait", 600], ["click", "coin-swap"], ["wait", 600], ["click", "max"], ["wait", 1200]]]);
states.push(["41-open-usdc", "sample=full&open", [["click", "coin-USDC"], ["wait", 1500]]]);
states.push(["90-password", "sample=full&open", [["click", "settings"], ["wait", 600], ["click", "settings-change"], ["wait", 900]]]);
states.push(["90-password-by-words", "sample=full&open", [["click", "settings"], ["wait", 600], ["click", "settings-change"], ["wait", 600], ["click", "by-words"], ["wait", 900]]]);
states.push(...[["35-move-swap", 1], ["35-move-sent", 2]].map(([name, row]) => [name, "sample=full&open", [["click", "coin-ETH"], ["wait", 700], ["click", "turn"], ["wait", 800], ["run", `document.querySelectorAll("[data-testid=activity-row]")[${row}].click()`], ["wait", 900], ["click", "details"], ["wait", 700]]]));
states.push(["99-locked-out", "sample=face-slow", [["wait", 700], ["click", "locked-out"], ["wait", 700]]]);
states.push(["99-locked-by-hand", "sample=full&open", [["click", "settings"], ["wait", 600], ["click", "settings-lock"], ["wait", 900]]]);
states.push(["97-log-out-approve", "sample=full&open", [...leave, ["click", "log-out"], ["wait", 700]]]);
states.push(["97-log-out-wrong", "sample=full&open", [...leave, ["click", "log-out"], ["wait", 700], ["type", "password", "no"], ["click", "log-out-approve"], ["wait", 1200]]]);
for (const tab of ["wallet", "agent", "activity", "points"]) states.push([`10-tab-${tab}`, "sample=full&open", [["click", `tab-${tab}`], ["wait", 1800]]]);

// What came from the iPhone on 2026-12-20.
const points = (name, query = "", steps = []) => [`100-points-${name}`, `sample=full&open${query}`, [["click", "tab-points"], ["wait", 1900], ...steps]];
states.push(
  points("full"), points("new", "&points=new"), points("unasked", "&points=unasked"), points("closed", "&points=closed"), points("offline", "&points=offline"), points("refused", "&points=refused"),
  points("tomorrow", "&points=tomorrow"), points("locked", "&points=locked"), points("password", "&points=locked", [["click", "points-password"]]), points("dropped", "&points=dropped", [["click", "claim"], ["wait", 900]]),
  points("claimed", "", [["click", "claim"], ["wait", 3200]]), points("rest", "", [["click", "more-tasks"], ["run", "document.querySelector('.points-page').scrollTo(0, 560)"]]),
  points("rules", "", [["click", "rules"], ["wait", 900]]), points("checking", "", [["run", "document.querySelector('.points-page').scrollTo(0, 400)"], ["click", "check-coins"]]),
  ["101-settings-points", "sample=full&open", [["click", "settings"]]], ["101-settings-points-off", "sample=full&open", [["click", "settings"], ["click", "settings-points"]]],
  ["102-risks", "sample=new&fast", [["click", "create"], ["click", "next"], ["type", "new-password", "gentle ripple canvas"], ["type", "new-password-again", "gentle ripple canvas"], ["click", "next"]]],
  ["103-swap-fee", "sample=full&open", [["click", "coin-ETH"], ["click", "coin-swap"], ["type", "amount", "0.5"], ["wait", 1400], ["click", "details"]]],
  ["104-send-lookalike", "sample=full&open", [["click", "send"], ["type", "address", "0x5290f00dbeef27886e0f7030069857d2beef9ee7"]]],
  ["105-receive-usdc", "sample=full&open", [["click", "receive"], ["click", "pick-USDC"], ["click", "network-base"], ["wait", 900]]],
  ["105-receive-near", "sample=full&open", [["click", "receive"], ["click", "pick-NEAR"], ["wait", 900]]], ["105-receive-memo", "sample=full&open", [["click", "receive"], ["click", "pick-XLM"], ["wait", 900]]],
  ["106-coin-activity", "sample=full&open", [["click", "coin-ETH"], ["wait", 500], ["click", "turn"]]], ["107-terms", "sample=full&open", [["click", "settings"], ["click", "settings-terms"]]],
  ["108-cover", "sample=full&open", [["run", "Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))"]]],
);
states.push(...agentStates);
