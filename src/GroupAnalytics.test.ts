import { expect, it } from "vitest";
import { summarizeGroup } from "./GroupAnalytics";
import type { Group } from "./types";

it("counts each active person once and uses only current-plan completions", () => {
  const group: Group = {
    id: "g", name: "Przykład", createdAt: "", startDate: "2026-06-01",
    frequency: { kind: "daily", days: [] },
    planDays: [{ id: "d", index: 0, date: "2026-06-01", title: "", segments:
      ["a", "b", "c"].map(id => ({ id, label: "Rdz 1", section: "ST" })) }],
    members: ["x", "y"].map(id => ({ id, name: id, color: "", isAdmin: false })),
    progress: { x: { a: "2026-06-22", b: "2026-06-16", c: "2026-06-15" }, y: { removed: "2026-06-22" } },
  };
  const week = summarizeGroup(group, "2026-06-22", 7);
  expect(week).toMatchObject({ fragments: 2, active: 1, average: 50 });
  expect(week.people.map(person => [person.percent, person.latest])).toEqual([[100, "2026-06-22"], [0, ""]]);
  const month = summarizeGroup(group, "2026-06-22", 30);
  expect(month).toMatchObject({ fragments: 3, active: 1, average: 50 });
  expect(month.buckets).toHaveLength(6);
});
