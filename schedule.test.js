import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS,
  buildFutureEvents,
  getBedtimeForDate,
  getNextRecommendation,
  localDateKey,
} from "./schedule.js";

const settings = {
  ...DEFAULT_SETTINGS,
  planStartDate: "2026-08-16",
};

test("bedtime moves 15 minutes earlier every two nights", () => {
  assert.equal(getBedtimeForDate(settings, new Date(2026, 7, 16, 12)).getHours(), 21);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 7, 17, 12)).getMinutes(), 0);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 7, 18, 12)).getHours(), 20);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 7, 18, 12)).getMinutes(), 45);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 7, 28, 12)).getHours(), 19);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 7, 28, 12)).getMinutes(), 30);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 8, 1, 12)).getHours(), 19);
  assert.equal(getBedtimeForDate(settings, new Date(2026, 8, 1, 12)).getMinutes(), 0);
});

test("a fresh day starts with a 1 hour 45 minute wake window", () => {
  const now = new Date(2026, 7, 16, 7, 15);
  const next = getNextRecommendation(settings, [], now);
  assert.equal(next.kind, "nap");
  assert.equal(next.napNumber, 1);
  assert.equal(next.due.getHours(), 8);
  assert.equal(next.due.getMinutes(), 45);
});

test("an actual late nap wake recalculates the next nap", () => {
  const logs = [{
    id: "nap-1",
    type: "nap",
    start: new Date(2026, 7, 16, 9, 10).toISOString(),
    end: new Date(2026, 7, 16, 10, 20).toISOString(),
  }];
  const next = getNextRecommendation(settings, logs, new Date(2026, 7, 16, 10, 30));
  assert.equal(next.napNumber, 2);
  assert.equal(next.due.getHours(), 12);
  assert.equal(next.due.getMinutes(), 35);
});

test("late transition bedtime adds a short fourth bridge nap", () => {
  const plan = buildFutureEvents(settings, [], new Date(2026, 7, 16, 7));
  assert.deepEqual(plan.map((event) => event.label), ["Nap 1", "Nap 2", "Nap 3", "Bridge nap", "Bedtime"]);
  assert.equal(plan.at(-1).due.getHours(), 21);
});

test("target bedtime settles into a three nap day", () => {
  const targetDay = new Date(2026, 8, 1, 7);
  assert.equal(localDateKey(targetDay), "2026-09-01");
  const plan = buildFutureEvents(settings, [], targetDay);
  assert.deepEqual(plan.map((event) => event.label), ["Nap 1", "Nap 2", "Nap 3", "Bedtime"]);
  assert.equal(plan.at(-1).due.getHours(), 19);
  assert.equal(plan.at(-1).due.getMinutes(), 0);
});

test("opening the tracker near bedtime does not suggest a stale nap", () => {
  const next = getNextRecommendation(settings, [], new Date(2026, 7, 16, 20, 45));
  assert.equal(next.kind, "night");
  assert.equal(next.due.getHours(), 21);
});
