import { expect, it } from "vitest";
import { bibleLink, groupWrites, readingHistory, readingUnits } from "./reading-tools";
import type { Group } from "../types";

it("opens only recognized references and supports Polish book abbreviations", () => {
  expect(bibleLink("1 Kor 13, 4–7", "2095")).toBe("https://www.bible.com/pl/bible/2095/1CO.13");
  expect(bibleLink("Łk 2", "BT")).toContain("skrot=%A3k%202");
  expect(bibleLink("Private imported label 3", "2095")).toBeUndefined();
  expect(bibleLink("J 3", "https://example.com")).toBeUndefined();
});

it("uses the current reader's original chapter dates, ignores skipped work and preserves existing marks in batches", () => {
  const group: Group = {
    id: "g", name: "test", startDate: "2026-10-10", createdAt: "2026-10-10",
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    members: [{ id: "m", name: "test", isAdmin: false, color: "red", readingStart: { skippedSegmentIds: ["skipped"] } }],
    progress: { m: { skipped: "2026-10-11T12:00:00Z", finished: "2026-10-13T12:00:00Z" } },
    chapterProgress: { m: { partial: [0] } },
    chapterCompletedAt: { m: { partial: { 0: "2026-10-12T12:00:00Z" } } },
    planDays: [{ id: "d", index: 0, date: "2026-10-10", title: "", segments: [
      { id: "partial", label: "Rdz 1–3", section: "ST" },
      { id: "finished", label: "Mt 1", section: "NT" },
      { id: "skipped", label: "Ps 1", section: "ST" },
    ] }],
  };
  const units = readingUnits(group, "m");
  expect(units.map(unit => unit.label)).toEqual(["Rdz 1", "Rdz 2", "Rdz 3", "Mt 1"]);
  expect(groupWrites(units.filter(unit => !unit.read)).map(batch => batch.map(unit => unit.index))).toEqual([[1, 2]]);
  const history = readingHistory(units);
  expect([...history.dates.keys()]).toEqual(["2026-10-12", "2026-10-13"]);
  expect(history.complete).toEqual(["Mt"]);
});
