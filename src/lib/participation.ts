import type { Group } from "../types";
import { personalGroup } from "./personal-schedule";
import { shiftDate, monday } from "./personal-tempo";
import { calculateProgressPercent } from "./metrics";

export function localDay(timestamp: string, timeZone?: string) {
  const d = new Date(timestamp);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone }).format(d);
}

// A completed assignment and a mark saved today answer different questions.
// Only active plan fragments count. Marks with no timestamp are not dated.
export function participation(group: Group, id: string, today: string, timeZone?: string) {
  const personal = personalGroup(group, id);
  const due = personal.planDays.filter(day => day.date === today).flatMap(day => day.segments);
  const read = personal.progress[id] ?? {};
  const partial = personal.chapterProgress?.[id] ?? {};
  const marked = (key: string) => Boolean(read[key] || partial[key]?.length);
  const completed = due.length > 0 && due.every(s => read[s.id]);
  const status = !due.length ? "Dzień wolny" : completed ? "Przeczytane"
    : due.some(s => marked(s.id)) ? "W trakcie" : "Do przeczytania";
  const original = group.personalProjection?.original ?? group;
  const segments = original.planDays.flatMap(day => day.segments);
  let latest = "", started = false, done = 0;
  for (const { id: key } of segments) {
    const full = original.progress[id]?.[key];
    const indices = original.chapterProgress?.[id]?.[key] ?? [];
    if (!full && !indices.length) continue;
    started = true;
    if (full) done++;
    const dates = original.chapterCompletedAt?.[id]?.[key];
    for (const date of [full, ...indices.map(index => dates?.[index])]) {
      if (date && Date.parse(date) > 0 && (!latest || Date.parse(latest) < Date.parse(date))) latest = date;
    }
  }
  const last = latest ? localDay(latest, timeZone) : "";
  return { status, completed, started, last, percent: calculateProgressPercent(done, segments.length) };
}

export function activityStats(group: Group, today: string) {
  const people = group.members.map(person => participation(group, person.id, today));
  const week = monday(today), from = shiftDate(today, -6);
  return [
    ["Uczestnicy", people.length],
    ["Czytali dzisiaj", people.filter(p => p.last === today).length],
    ["Od poniedziałku", people.filter(p => p.last >= week && p.last <= today).length],
    ["Bez wpisu od 7 dni", people.filter(p => p.last && p.last < from).length],
    ["Bez rozpoczęcia", people.filter(p => !p.started).length],
  ] as const;
}

// A member can see the group's daily statuses, but not another person's
// chapter history, skipped work or personal schedule. Invites see no progress.
export function groupForViewer(group: Group, viewer: string | undefined, today: string, zone: string): Group {
  const current = group.members.find(m => m.id === viewer);
  if (current?.isAdmin) return group;
  const own = <T>(values?: Record<string, T>) => current && values?.[current.id] ? { [current.id]: values[current.id] } : {};
  return { ...group, progress: own(group.progress), chapterProgress: own(group.chapterProgress),
    chapterCompletedAt: own(group.chapterCompletedAt),
    members: group.members.map(m => {
      if (current?.id === m.id) return m;
      const { id, name, color, isAdmin } = m;
      const basic = { id, name, color, isAdmin };
      if (!current) return basic;
      const { status, percent } = participation(group, id, today, zone);
      return { ...basic, dailySummary: { date: today, status, percent } };
    }),
  };
}
