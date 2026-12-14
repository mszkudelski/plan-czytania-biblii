import { personalGroup } from "./personal-schedule";
import type { Group, MemberMetrics, PlanDay } from "../types";
import { todayIso } from "./schedule";

export type PaceTone = "good" | "warning" | "danger";

export function getPaceTone(paceDays: number): PaceTone {
  if (paceDays >= 0) return "good";
  if (paceDays >= -7) return "warning";
  return "danger";
}

export function calculateProgressPercent(completed: number, total: number) {
  if (total <= 0) return 0;
  return Math.round((completed / total) * 200) / 2;
}

export function formatProgressPercent(percent: number) {
  return Number.isInteger(percent)
    ? String(percent)
    : percent.toFixed(1).replace(".", ",");
}

// A weekend start or dated CSV may put the first reading on a different
// date than the one the administrator entered in the setup form.
export function firstGroupReadingDate(group: Group) {
  const original = group.personalProjection?.original ?? group;
  return original.planDays[0]?.date ?? original.startDate;
}

export function formatMemberPace(metrics: MemberMetrics, beforeStart: boolean) {
  if (metrics.scopeComplete) return metrics.completedSegments === metrics.totalSegments
    ? "Plan ukończony" : "Zakres ukończony";
  const count = Math.abs(metrics.paceDays);
  if (!count) return beforeStart ? "Przed startem" : "Na bieżąco";
  return `${count} ${count === 1 ? "dzień" : "dni"} ${metrics.paceDays < 0 ? "zaległości" : "do przodu"}`;
}

// Both reading and group views use calendar dates, regardless of cadence.
// Today's unfinished reading is due today; future work cannot erase past debt.
export function getReadingBalance(group: Group, memberId: string, today: string) {
  group = personalGroup(group, memberId, today);
  const completed = group.progress[memberId] ?? {};
  const days = group.planDays.filter(day => day.segments.length > 0);
  const complete = (day: PlanDay) => day.segments.every(segment => completed[segment.id]);
  return {
    overdueReadings: days.filter(day => day.date < today && !complete(day)).length,
    aheadReadings: days.filter(day => day.date > today && complete(day)).length,
  };
}

export function getMemberMetrics(
  group: Group,
  memberId: string,
  today = todayIso(),
): MemberMetrics {
  const completed = group.progress[memberId] ?? {};
  const allSegments = group.planDays.flatMap((day) => day.segments);
  const projected = personalGroup(group, memberId, today);
  const expectedDays = projected.planDays.filter((day) => day.date <= today);
  const expectedSegments = expectedDays.flatMap((day) => day.segments).length;
  const completedSegments = allSegments.filter((segment) => completed[segment.id]).length;

  const completedDays = group.planDays.filter(
    (day) =>
      day.segments.length > 0 &&
      day.segments.every((segment) => completed[segment.id]),
  ).length;
  const { overdueReadings, aheadReadings } = getReadingBalance(projected, memberId, today);
  const paceDays = overdueReadings > 0 ? -overdueReadings : aheadReadings;

  return {
    completedSegments,
    totalSegments: allSegments.length,
    expectedSegments,
    progressPercent: calculateProgressPercent(
      completedSegments,
      allSegments.length,
    ),
    paceDays,
    completedDays,
    scopeComplete: projected.planDays.some(day => day.segments.length > 0) &&
      projected.planDays.every(day => day.segments.every(segment => projected.progress[memberId]?.[segment.id])),
    streak: calculateStreak(projected.planDays, projected.progress[memberId] ?? {}, today),
  };
}

function calculateStreak(
  days: PlanDay[],
  completed: Record<string, string>,
  today: string,
) {
  const pastDays = days
    .filter((day) => day.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date));
  let streak = 0;

  for (const day of pastDays) {
    if (
      day.segments.length > 0 &&
      day.segments.every((segment) => completed[segment.id])
    ) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

export function getNextDay(group: Group, memberId: string) {
  group = personalGroup(group, memberId);
  const completed = group.progress[memberId] ?? {};
  return personalGroup(group, memberId).planDays.find((day) =>
    day.segments.some((segment) => !completed[segment.id]),
  );
}
