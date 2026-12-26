import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { models } from "../src/agent/sealed/near-door";
import { usualLimits } from "../src/agent/settings";
import { mostDepositLoss } from "../src/engine/deposit";
import { asked, referral, rymeFee } from "../src/engine/fee";
import { reserve } from "../src/engine/near-deposit";
import { exchangeNames, needsMemo, networkIds, networkName, paysOut } from "../src/engine/networks";
import { mostLoss } from "../src/engine/offer";
import { wordsFor } from "../src/ui/points/tasks";
import { full, one, smallest } from "../src/ui/points/units";

/** What the iPhone app and the server write down for themselves as well. The file is changed first, then each side that turns red. */
const shared = JSON.parse(readFileSync(new URL("../../RymeTests/Fixtures/rules.json", import.meta.url), "utf8"));

test("the fee", () => expect({ name: referral, share: rymeFee!.share, asked: asked(rymeFee!) }).toEqual({ name: shared.fee.name, share: shared.fee.share, asked: shared.fee.asked }));

test("the points", () => expect([one, smallest, full]).toEqual([shared.points.one, shared.points.least, shared.points.fullDay]));

test.each(shared.tasks as { id: string; units: number; goal: number; measure: string }[])("the task $id has its words", (task) => {
  expect(wordsFor({ ...task, reached: 0, isDone: false } as never)).not.toBeNull();
});

test("the limits", () =>
  expect({ mostLoss, mostLossOfADeposit: mostDepositLoss, nearReserve: String(reserve), agentStartsAtDollars: usualLimits.mostPerMove }).toEqual(shared.limits));

test("the models", () => expect(models.map(({ name }) => name)).toEqual(shared.models));

test("the networks", () =>
  expect(networkIds.map((id) => ({ id, name: networkName(id), atExchange: exchangeNames[id] ?? networkName(id), canSend: paysOut(id) || id === "ton", needsMemo: needsMemo(id) })).toSorted((a, b) => a.id.localeCompare(b.id))).toEqual(
    shared.networks.toSorted((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)),
  ));
