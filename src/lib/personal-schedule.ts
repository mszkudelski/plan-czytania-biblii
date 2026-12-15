import { pausedCalendar, projectPersonalTempo } from "./personal-tempo";
import type { Group, Member } from "../types";
import { todayIso } from "./schedule";

export type ReadingStartChoice = "beginning" | "group";

// The UI calendar follows the participant's timezone, which can differ from the server.
export function readingStartDate(timeZone: unknown = "UTC", now = new Date()) {
  if (typeof timeZone !== "string" || timeZone.length > 100) throw new Error("Nieprawidłowa strefa czasowa.");
  try {
    const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const part = (name: string) => parts.find(part => part.type === name)!.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch { throw new Error("Nieprawidłowa strefa czasowa."); }
}

export function groupStartDay(group: Group, today = todayIso()) {
  return pausedCalendar(group, today).find(day => day.date >= today && day.segments.length > 0);
}

// Store exact fragment IDs, so the personal choice never rewrites the group calendar.
export function createReadingStart(group: Group, choice: ReadingStartChoice, today = todayIso()): Member["readingStart"] {
  const past = pausedCalendar(group, today).filter(day => day.date < today);
  if (choice === "group") {
    if (!groupStartDay(group, today)) throw new Error("Harmonogram grupy już się zakończył. Wybierz start od początku.");
    return { skippedSegmentIds: past.flatMap(day => day.segments.map(segment => segment.id)) };
  }
  return { skippedSegmentIds: [], ...(past.some(day => day.segments.length > 0) ? { autoRecoveryAt: today } : {}) };
}

export function skippedSegmentIds(group: Group, memberId: string) {
  return new Set(group.members.find(member => member.id === memberId)?.readingStart?.skippedSegmentIds ?? []);
}

export function personalGroup(group: Group, memberId: string, today?: string): Group {
  group = projectPersonalTempo(group, memberId, today);
  const skipped = skippedSegmentIds(group, memberId);
  if (!group.planDays.some(day => day.segments.some(segment => skipped.has(segment.id)))) return group;
  return { ...group, planDays: group.planDays.map(day => {
    const segments = day.segments.filter(segment => !skipped.has(segment.id));
    return segments.length === day.segments.length ? day : { ...day, segments };
  }).filter(day => day.segments.length > 0) };
}

export function initialRecoveryStart(storage: Pick<Storage, "getItem" | "setItem">, key: string, member: Member, initializedKey = `${key}:auto-initialized`) {
  const saved = storage.getItem(key);
  if (!member.readingStart?.autoRecoveryAt || storage.getItem(initializedKey)) return saved ?? "";
  storage.setItem(initializedKey, "1");
  const start = saved ?? member.readingStart?.autoRecoveryAt ?? "";
  if (start) storage.setItem(key, start);
  return start;
}

// Skip only outstanding source fragments, never completed work. Existing
// partial chapter marks stay attached to their fragment and can be reopened.
export function resumeWithGroup(group: Group, memberId: string, today: string) {
  const previous = skippedSegmentIds(group, memberId);
  if (!groupStartDay(group, today)) throw new Error("Harmonogram grupy już się zakończył.");
  const progress = group.progress[memberId] ?? {};
  for (const day of pausedCalendar(group, today)) {
    if (day.date >= today) continue;
    for (const segment of day.segments) if (!progress[segment.id]) previous.add(segment.id);
  }
  return { skippedSegmentIds: [...previous] };
}
