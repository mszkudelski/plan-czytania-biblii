import { describe, expect, it } from "vitest";
import type { Group } from "../types";
import { activePause, changePause, monday, nextTempo, projectPersonalTempo, tempoEffectiveFrom, validTempoDays } from "./personal-tempo";
import { todaysReminder } from "./notifications";
import { getReadingBalance, getNextDay } from "./metrics";
import { getReadingHomeSummary, getReadingWeekSummary } from "./reading-home";
import { applyChapterProgress } from "./chapter-progress";
import { parseRecoverySchedule, projectRecoveryPortions } from "./recovery";
import { applyProgressLog, chapterProgressLogKey } from "./progress-log";
import { replaceGroupPlan, restoreGroupPlan } from "./plan-replacement";
const member = { id: "m", name: "Tester", color: "green", isAdmin: true };
function group(): Group {
  return { id: "g", name: "Synthetic", createdAt: "2026-11-01", startDate: "2026-11-09",
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] }, members: [member, { ...member, id: "other" }],
    planDays: ["2026-11-09", "2026-11-16", "2026-11-23"].map((date, i) => ({ id: `d${i}`, index: i, date, title: "Czytanie", segments: [{ id: `s${i}`, section: "Tekst", label: `Rdz ${i * 12 + 1}–${i * 12 + 12}`, referenceVersion: 1 }] })), progress: { m: {}, other: {} } };
}
function choose(g: Group, days: number[], today = "2026-11-08", version = 0) {
  const personalTempo = nextTempo(g, "m", days, today, version, g.planRevision ?? "");
  return { ...g, members: g.members.map(m => m.id === "m" ? { ...m, personalTempo } : m) };
}
describe("personal cadence projection", () => {
  it("keeps repeated pre-start choices at the Wednesday plan boundary", () => {
    const base = group(); base.startDate = "2026-12-02";
    base.planDays = [{ ...base.planDays[0], date: "2026-12-02" }];
    const first = choose(base, [1, 3, 5], "2026-11-12");
    const second = choose(first, [1, 3, 5], "2026-11-12", 1);
    expect(second.members[0].personalTempo?.changes).toEqual([{ days: [1, 3, 5], effectiveFrom: "2026-12-02" }]);
    expect(projectPersonalTempo(second, "m").planDays.map(d => d.date)).toEqual(["2026-12-02", "2026-12-04"]);
    const ahead = applyChapterProgress(base, "m", "s0", true, [0], "2026-11-12T12:00:00Z");
    expect(tempoEffectiveFrom(ahead, "m", "2026-11-12")).toBe("2026-12-07");
  });
  it("uses personal Saturdays and a later cadence change for recovery dates", () => {
    const saturday = choose(group(), [6]);
    expect(projectRecoveryPortions(saturday, "m", "2026-12-05", {}, "").map(p => p.day.date))
      .toEqual(["2026-12-05", "2026-12-12", "2026-12-19"]);
    const schedule = projectRecoveryPortions(saturday, "m", "2026-12-05", {}, "");
    expect(parseRecoverySchedule(saturday, "m", "2026-12-05", {}, {}, JSON.stringify(schedule))).toEqual(schedule);
    const stale = structuredClone(schedule); stale[1].day.date = "2026-12-06"; stale[1].day.id = "recovery:2026-12-06";
    expect(parseRecoverySchedule(saturday, "m", "2026-12-05", {}, {}, JSON.stringify(stale))).toBeUndefined();
    const changed = choose(saturday, [1, 3, 5], "2026-12-05", 1);
    expect(projectRecoveryPortions(changed, "m", "2026-12-05", {}, "").map(p => p.day.date))
      .toEqual(["2026-12-05", "2026-12-07", "2026-12-09"]);
  });
  it("counts an overdue personal portion completed this week using replayed chapter dates", () => {
    const g = choose(group(), [1, 3, 5]);
    const timestamp = "2026-11-17T12:00:00.000Z";
    const done = applyProgressLog(g, [chapterProgressLogKey(g.id, "m", 0, true, [0,1,2,3], false, Date.parse(timestamp), "aaaaaaaa-bbbb")]);
    expect(done.progress.m.s0).toBeUndefined();
    expect(done.chapterCompletedAt?.m.s0[3]).toBe(timestamp);
    expect(getReadingWeekSummary(done, "m", "2026-11-17").weeklyCompleted).toBe(1);
    const all = applyChapterProgress(done, "m", "s0", true, [4,5,6,7,8,9,10,11], "2026-11-24T12:00:00.000Z");
    expect(projectPersonalTempo(all, "m").progress.m['tempo:s0:0']).toBe(timestamp);
    expect(getReadingWeekSummary(all, "m", "2026-11-24").weeklyCompleted).toBe(2);
    const undone = applyChapterProgress(done, "m", "s0", false, [3], "2026-11-18T12:00:00.000Z");
    expect(undone.chapterCompletedAt?.m.s0[3]).toBeUndefined();
    expect(getReadingWeekSummary(undone, "m", "2026-11-18").weeklyCompleted).toBe(0);
  });
  it("retains chapter completion dates across matching replacement and snapshot restore", () => {
    const done = applyChapterProgress(group(), "m", "s0", true, [0,1,2,3], "2026-11-17T12:00:00.000Z");
    const replaced = replaceGroupPlan(done, { planDays: done.planDays, startDate: done.startDate, frequency: done.frequency, expectedRevision: "" }, "new", Date.parse("2026-11-18T12:00:00Z"));
    expect(replaced.chapterCompletedAt?.m.s0).toEqual(done.chapterCompletedAt?.m.s0);
    const restored = restoreGroupPlan(replaced, "new", "restored", Date.parse("2026-11-19T12:00:00Z"));
    const id = restored.planDays[0].segments[0].id;
    expect(restored.chapterCompletedAt?.m[id]).toEqual(done.chapterCompletedAt?.m.s0);
    expect(restored.chapterCompletedAt?.m.s0).toBeUndefined();
  });
  it.each([[6], [1, 3, 5], [1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5, 6], [2, 4], [0, 2, 4, 6], [0, 1, 2, 3, 4, 5]])("preserves weekly material, order and chosen days: %j", (...days) => {
    // Each row supplies its weekday values as arguments.
    const selected = days as number[];
    const base = group(); const projected = projectPersonalTempo(choose(base, selected), "m");
    const first = projected.planDays.filter(day => monday(day.date) === "2026-11-09");
    expect(first.every(day => selected.includes(new Date(day.date).getUTCDay()))).toBe(true);
    expect(first.flatMap(d => d.segments.map(s => s.label))).toEqual(Array.from({ length: 12 }, (_, i) => `Rdz ${i + 1}`));
    expect(new Set(projected.planDays.flatMap(d => d.segments.map(s => s.id))).size).toBe(36);
    const sizes = first.map(d => d.segments.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
    expect(base.members[0].personalTempo).toBeUndefined();
    expect(projectPersonalTempo(projected, "m")).toBe(projected);
    expect(projectPersonalTempo(projected, "other")).toBe(base === projected ? base : projected.personalProjection!.original);
  });
  it("retains old cadence and overdue dates when a midweek change becomes effective", () => {
    let g = choose(group(), [1, 3, 5]);
    const before = projectPersonalTempo(g, "m").planDays.filter(d => d.date < "2026-11-16");
    g = choose(g, [6], "2026-11-11", 1);
    const projected = projectPersonalTempo(g, "m");
    expect(projected.planDays.filter(d => d.date < "2026-11-16")).toEqual(before);
    expect(projected.planDays.filter(d => monday(d.date) === "2026-11-16").map(d => d.date)).toEqual(["2026-11-21"]);
    expect(getReadingBalance(projected, "m", "2026-11-17").overdueReadings).toBe(3);
  });
  it("projects partial marks without rewriting source IDs, and full completion survives any cadence", () => {
    const g = applyChapterProgress(choose(group(), [1, 3, 5]), "m", "s0", true, [0, 4]);
    const projected = projectPersonalTempo(g, "m");
    const units = projected.planDays.flatMap(d => d.segments);
    expect(units.filter(s => projected.progress.m[s.id]).map(s => s.label)).toEqual(["Rdz 1", "Rdz 5"]);
    expect(units.find(s => s.label === "Rdz 5")?.personalSource).toEqual({ segmentId: "s0", chapterIndex: 4, dayId: "d0" });
    const done = projectPersonalTempo(applyChapterProgress(choose(group(), [6]), "m", "s0", true), "m");
    expect(done.planDays[0].segments.every(s => done.progress.m[s.id])).toBe(true);
    expect(getNextDay(done, "m")?.date).toBe("2026-11-21");
  });
  it("does not split arbitrary CSV or create empty fake portions", () => {
    const g = group(); g.planDays = [{ ...g.planDays[0], segments: [{ id: "s0", label: "Przeczytaj wybrany tekst", section: "CSV" }] }];
    const projected = projectPersonalTempo(choose(g, [0, 1, 2, 3, 4, 5, 6]), "m");
    expect(projected.planDays).toHaveLength(1);
    expect(projected.planDays[0].segments[0].label).toBe("Przeczytaj wybrany tekst");
  });
  it("cancels only pending history and rejects stale writes and replaced plans", () => {
    let g = choose(group(), [1, 3, 5]); g = choose(g, [6], "2026-11-11", 1);
    const cancelled = nextTempo(g, "m", null, "2026-11-11", 2, "");
    expect(cancelled.changes).toHaveLength(1); expect(cancelled.changes[0].days).toEqual([1, 3, 5]);
    expect(() => nextTempo(g, "m", [1], "2026-11-11", 1, "")).toThrow(/innym urządzeniu/);
    expect(() => nextTempo(g, "m", [1], "2026-11-11", 2, "changed")).toThrow(/Plan/);
    const replaced = { ...g, planRevision: "replacement" };
    expect(projectPersonalTempo(replaced, "m")).toBe(replaced);
  });
  it("defers a first choice after start or a midweek join to the next full week", () => {
    expect(tempoEffectiveFrom(group(), "m", "2026-11-11")).toBe("2026-11-16");
    const g = group(); g.members[0] = { ...member, readingStart: { skippedSegmentIds: ["s0"] } };
    expect(tempoEffectiveFrom(g, "m", "2026-11-09")).toBe("2026-11-16");
    const projected = projectPersonalTempo(choose(g, [6], "2026-11-09"), "m");
    expect(projected.planDays.flatMap(d => d.segments).filter(s => s.personalSource?.segmentId === "s0")).toHaveLength(0);
  });
  it("uses the same projection for rest days, reminders, completion and backlog", () => {
    const g = choose(group(), [1, 3, 5]);
    expect(todaysReminder(g, "m", new Date("2026-11-10T12:00:00Z"), "UTC")).toBeNull();
    expect(getReadingHomeSummary(g, "m", "2026-11-10").restDay).toBe(true);
    const payload = todaysReminder(g, "m", new Date("2026-11-11T12:00:00Z"), "UTC");
    expect(payload?.body).toContain("Rdz 5"); expect(payload?.body).not.toContain("Rdz 1 ·");
    let done = g; for (const i of [4, 5, 6, 7]) done = applyChapterProgress(done, "m", "s0", true, [i]);
    expect(todaysReminder(done, "m", new Date("2026-11-11T12:00:00Z"), "UTC")).toBeNull();
    expect(getReadingBalance(done, "m", "2026-11-12").overdueReadings).toBe(1);
  });
  it("validates unique weekdays without accepting empty or nonnumeric input", () => {
    for (const value of [[], [0, 0], [7], [-1], ["1"], null, {}]) expect(validTempoDays(value)).toBe(false);
    expect(validTempoDays([2, 4, 6])).toBe(true);
    expect(() => nextTempo(group(), "m", [], "2026-11-08", 0, "")).toThrow();
  });
});

describe("group pauses", () => {
  function daily() {
    const g = structuredClone(group());
    g.planDays.forEach((day, i) => { day.date = ["2026-11-09", "2026-11-10", "2026-11-11"][i]; });
    return g;
  }
  it("preserves debt and source ids, suppresses reminders and automatically resumes", () => {
    const g = daily();
    g.planPause = changePause(g, 2, "2026-11-10", 0, "");
    expect(projectPersonalTempo(g, "m").planDays.map(d => d.date)).toEqual(["2026-11-09", "2026-11-12", "2026-11-13"]);
    expect(projectPersonalTempo(g, "other").planDays).toEqual(projectPersonalTempo(g, "m").planDays);
    expect(todaysReminder(g, "other", new Date("2026-11-10T12:00Z"), "UTC")).toBeNull();
    expect(getReadingBalance(g, "m", "2026-11-12").overdueReadings).toBe(1);
    expect(todaysReminder(g, "m", new Date("2026-11-10T12:00Z"), "UTC")).toBeNull();
    expect(todaysReminder(g, "m", new Date("2026-11-12T12:00Z"), "UTC")?.url).toContain("day=d1");
    expect(activePause(g, "2026-11-12")).toBeUndefined();
  });
  it("keeps completed work in place and resumes an indefinite pause on chosen weekdays", () => {
    const g = choose(structuredClone(group()), [1,3,5]);
    g.progress.m.s0 = "2026-11-09T08:00Z";
    g.progress.other.s0 = "2026-11-09T08:00Z";
    g.planPause = changePause(g, null, "2026-11-09", 0, "");
    expect(getReadingBalance(g, "m", "2027-01-01").overdueReadings).toBe(0);
    g.planPause = changePause(g, "resume", "2026-11-14", 1, "");
    expect(projectPersonalTempo(g, "m").planDays.slice(0, 3).map(d => d.date))
      .toEqual(["2026-11-09", "2026-11-16", "2026-11-18"]);
    g.members[0].personalTempo = nextTempo(g, "m", [2], "2026-11-16", 1, "");
    expect(g.planPause.pauses[0].until).toBe("2026-11-14");
  });
});
