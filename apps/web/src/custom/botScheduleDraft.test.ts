import { expect, it } from "vite-plus/test";
import { fixedTimesForBotDraft } from "./botScheduleDraft";

it("preserves daily and weekday timing when enabling imported draft schedules", () => {
  expect(fixedTimesForBotDraft("0 9 * * *")).toEqual([{ type: "fixed_time", timeOfDay: "09:00" }]);
  expect(fixedTimesForBotDraft("5 9-17/2 * * 1-5")).toEqual(
    ["09", "11", "13", "15", "17"].map((hour) => ({
      type: "fixed_time",
      timeOfDay: `${hour}:05`,
      weekdays: [1, 2, 3, 4, 5],
    })),
  );
  expect(fixedTimesForBotDraft("0 9 * * 7")).toEqual([
    { type: "fixed_time", timeOfDay: "09:00", weekdays: [0] },
  ]);
});

it("keeps schedules paused when their recurrence cannot be represented exactly", () => {
  expect(fixedTimesForBotDraft("0 9 1 * *")).toEqual([]);
  expect(fixedTimesForBotDraft("0 9-17/0 * * 1-5")).toEqual([]);
  expect(fixedTimesForBotDraft("0 9 * * 8")).toEqual([]);
});
