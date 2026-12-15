import type { Frequency, Group, Member, PlanDay, PlanSegment } from "../types";
import { planTemplate } from "./plan-template";
import { readingChapters } from "./reading-parts";
import { buildSchedule } from "./schedule";

export type PlanReplacementInput = {
  planDays: PlanDay[];
  startDate: string;
  frequency: Frequency;
  expectedRevision: string;
};

export type PlanResetInput = Pick<PlanReplacementInput, "startDate" | "expectedRevision">;

export function isPlanDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function replacementPlanError(planDays: PlanDay[]) {
  if (!planDays.length || planDays.length > 5000) return "Plan musi zawierać od 1 do 5000 dni czytania.";
  if (planDays.some(day => !isPlanDate(day.date))) return "Sprawdź daty w nowym planie.";
  if (planDays.some(day => day.title.length > 120 || !day.segments.length || day.segments.length > 20 ||
    day.segments.some(segment => !segment.label.trim() || segment.label.length > 180 || segment.section.length > 80))) {
    return "Każdy dzień może mieć 1–20 fragmentów. Maksymalna długość fragmentu to 180 znaków, tytułu dnia 120, a nagłówka kolumny 80.";
  }
  return "";
}

function readingKey(label: string) {
  return label.normalize("NFC").toLocaleLowerCase("pl")
    .replace(/[–—−]/g, "-").replace(/\s+/g, " ").trim()
    .replace(/\s*([,:;-])\s*/g, "$1");
}

// Match occurrences one-to-one. Dates, titles and CSV column headings can change.
// Different abbreviations or split/merged passages are intentionally not guessed.
export function matchPlanSegments(group: Group, planDays: PlanDay[]) {
  const old = new Map<string, { segments: PlanSegment[]; next: number }>();
  for (const segment of group.planDays.flatMap(day => day.segments)) {
    const key = readingKey(segment.label);
    const bucket = old.get(key) ?? { segments: [], next: 0 };
    bucket.segments.push(segment);
    old.set(key, bucket);
  }
  return planDays.flatMap(day => day.segments).map(segment => {
    const bucket = old.get(readingKey(segment.label));
    return { segment, previous: bucket?.segments[bucket.next++] };
  });
}

export function replacementSummary(group: Group, planDays: PlanDay[]) {
  const matches = matchPlanSegments(group, planDays);
  const retainedIds = new Set(matches.flatMap(match => match.previous ? [match.previous.id] : []));
  const oldIds = new Set(group.planDays.flatMap(day => day.segments.map(segment => segment.id)));
  let index = 0;
  const dayMatches = planDays.map(day => {
    const start = index;
    index += day.segments.length;
    return matches.slice(start, index);
  });
  return {
    matched: retainedIds.size,
    total: matches.length,
    members: group.members.map(member => {
      const completed = Object.keys(group.progress[member.id] ?? {}).filter(id => oldIds.has(id));
      const retained = completed.filter(id => retainedIds.has(id)).length;
      const completedIds = new Set(completed);
      const completedDays = dayMatches.filter(day => day.length > 0 &&
        day.every(match => match.previous && completedIds.has(match.previous.id))).length;
      return { memberId: member.id, name: member.name, retained, unmatched: completed.length - retained, completedDays };
    }),
  };
}

export const PLAN_RESTORE_TTL = 7 * 24 * 60 * 60 * 1000;
export type SavedPlan = Pick<Group, "planPause" | "planDays" | "startDate" | "frequency" | "progress" | "chapterProgress" | "chapterCompletedAt" | "planTemplate"> & {
  personalTempos?: Record<string, Member["personalTempo"]>;
  readingStarts?: Record<string, Member["readingStart"]>;
  savedAt: string;
  expiresAt: string;
};
export type RestorableGroup = Group & { previousPlan?: SavedPlan };

export function planRestoreAvailable(restore: Group["planRestore"], now = Date.now()) {
  return Boolean(restore && Date.parse(restore.expiresAt) > now);
}

export function replaceGroupPlan<T extends Group>(group: T, input: PlanReplacementInput,
  revision: string = crypto.randomUUID(), now = Date.now()): T & { previousPlan: SavedPlan } {
  if ((group.planRevision ?? "") !== input.expectedRevision) {
    throw new Error("Plan został już podmieniony. Odśwież plan i sprawdź podgląd ponownie.");
  }
  return changeGroupPlan(group, input, revision, now, false);
}

export function resetGroupPlan<T extends Group>(group: T, input: PlanResetInput,
  revision: string = crypto.randomUUID(), now = Date.now()): T & { previousPlan: SavedPlan } {
  if ((group.planRevision ?? "") !== input.expectedRevision) {
    throw new Error("Plan został już zmieniony. Odśwież plan i spróbuj ponownie.");
  }
  if (!isPlanDate(input.startDate)) throw new Error("Nieprawidłowa data rozpoczęcia.");
  // Older CSV plans could have explicit dates and an empty custom cadence.
  const cadence = group.frequency.kind === "custom" && !group.frequency.days.length
    ? { kind: "daily" as const, days: [] } : group.frequency;
  const schedule = buildSchedule(group.planDays.map(({ title, segments }) => ({ title, segments })), input.startDate, cadence);
  if (schedule.some(day => !isPlanDate(day.date))) throw new RangeError("Nowy harmonogram wykracza poza zakres obsługiwanych dat.");
  const planDays = group.planDays.map((day, index) => ({ ...day, date: schedule[index].date }));
  return changeGroupPlan(group, { ...input, planDays, frequency: group.frequency }, revision, now, true);
}

function changeGroupPlan<T extends Group>(group: T, input: PlanReplacementInput, revision: string, now: number,
  reset: boolean): T & { previousPlan: SavedPlan } {
  const savedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + PLAN_RESTORE_TTL).toISOString();
  const previousPlan: SavedPlan = structuredClone({ planPause: group.planPause, planDays: group.planDays, startDate: group.startDate,
    frequency: group.frequency, progress: group.progress, chapterProgress: group.chapterProgress, chapterCompletedAt: group.chapterCompletedAt, planTemplate: group.planTemplate, readingStarts: Object.fromEntries(group.members.map(member => [member.id, member.readingStart])), savedAt, expiresAt });
  if (reset) previousPlan.personalTempos = structuredClone(Object.fromEntries(
    group.members.map(member => [member.id, member.personalTempo]),
  ));
  const matches = reset ? [] : matchPlanSegments(group, input.planDays);
  const progressSegmentIds = [...(group.progressSegmentIds ?? group.planDays.flatMap(day => day.segments.map(segment => segment.id)))];
  let index = 0;
  const planDays = input.planDays.map((day, dayIndex) => ({
    ...day, id: `plan-${revision}-day-${dayIndex + 1}`, index: dayIndex,
    segments: day.segments.map(segment => {
      const previous = matches[index++]?.previous;
      const id = previous?.id ?? `plan-${revision}-segment-${index}`;
      if (!previous) progressSegmentIds.push(id);
      // Reusing an ID also reuses immutable progress logs with the old indices.
      const referenceVersion = previous ? previous.referenceVersion : segment.referenceVersion;
      const changesIndices = previous && readingChapters({ ...segment, referenceVersion }).length !== readingChapters(previous).length;
      return { ...segment, id, referenceVersion, label: changesIndices ? previous.label : segment.label };
    }),
  }));
  const activeIds = new Set(planDays.flatMap(day => day.segments.map(segment => segment.id)));
  return {
    ...group, planPause: undefined, members: group.members.map(member => ({ ...member, personalTempo: undefined, readingStart: !reset && member.readingStart ? {
      ...member.readingStart, skippedSegmentIds: member.readingStart.skippedSegmentIds.filter(id => activeIds.has(id)),
    } : undefined })), previousPlan, planRestore: { savedAt, expiresAt }, planDays, startDate: input.startDate, frequency: input.frequency,
    planTemplate: reset ? group.planTemplate : planTemplate(input.planDays),
    planRevision: revision, planVersion: (group.planVersion ?? 0) + 1, progressSegmentIds,
    chapterProgress: Object.fromEntries(group.members.map(member => [member.id,
      Object.fromEntries(Object.entries(group.chapterProgress?.[member.id] ?? {}).filter(([id]) => activeIds.has(id))),
    ])),
    chapterCompletedAt: Object.fromEntries(group.members.map(member => [member.id,
      Object.fromEntries(Object.entries(group.chapterCompletedAt?.[member.id] ?? {}).filter(([id]) => activeIds.has(id))),
    ])),
    progress: Object.fromEntries(group.members.map(member => [member.id,
      Object.fromEntries(Object.entries(group.progress[member.id] ?? {}).filter(([id]) => activeIds.has(id))),
    ])),
  };
}

// Fresh IDs isolate the saved snapshot from every old or in-flight progress log.
// Membership, roles and credentials always come from the current group.
export function restoreGroupPlan<T extends RestorableGroup>(group: T, expectedRevision: string,
  revision: string = crypto.randomUUID(), now = Date.now()): T {
  if ((group.planRevision ?? "") !== expectedRevision) {
    throw new Error("Plan został już zmieniony. Odśwież plan i spróbuj ponownie.");
  }
  const saved = group.previousPlan;
  if (!saved) throw new Error("Brak poprzedniego planu do przywrócenia.");
  if (!planRestoreAvailable(saved, now)) throw new Error("Minęło 7 dni. Przywrócenie poprzedniego planu nie jest już dostępne.");
  const progressSegmentIds = [...(group.progressSegmentIds ?? group.planDays.flatMap(day => day.segments.map(segment => segment.id)))];
  const restoredIds = new Map<string, string>();
  const planDays = saved.planDays.map((day, index) => ({
    ...day, id: `plan-${revision}-day-${index + 1}`, index,
    segments: day.segments.map(segment => {
      const id = `plan-${revision}-segment-${restoredIds.size + 1}`;
      restoredIds.set(segment.id, id);
      progressSegmentIds.push(id);
      return { ...segment, id };
    }),
  }));
  return {
    ...group,
    members: group.members.map(member => {
      const tempo = saved.personalTempos?.[member.id];
      const start = saved.readingStarts?.[member.id];
      return {
        ...member,
        personalTempo: tempo ? { ...tempo, planRevision: revision } : undefined,
        readingStart: start ? {
          ...start,
          skippedSegmentIds: start.skippedSegmentIds.flatMap(id => restoredIds.has(id) ? [restoredIds.get(id)!] : []),
        } : undefined,
      };
    }),
    planPause: saved.planPause, planDays, startDate: saved.startDate, frequency: structuredClone(saved.frequency),
    planTemplate: saved.planTemplate ?? "unknown",
    planRevision: revision, planVersion: (group.planVersion ?? 0) + 1, progressSegmentIds,
    previousPlan: undefined, planRestore: undefined,
    chapterProgress: Object.fromEntries(group.members.map(member => [member.id,
      Object.fromEntries(Object.entries(saved.chapterProgress?.[member.id] ?? {})
        .flatMap(([id, indices]) => restoredIds.has(id) ? [[restoredIds.get(id)!, indices]] : [])),
    ])),
    chapterCompletedAt: Object.fromEntries(group.members.map(member => [member.id,
      Object.fromEntries(Object.entries(saved.chapterCompletedAt?.[member.id] ?? {})
        .flatMap(([id, dates]) => restoredIds.has(id) ? [[restoredIds.get(id)!, dates]] : [])),
    ])),
    progress: Object.fromEntries(group.members.map(member => [member.id,
      Object.fromEntries(Object.entries(saved.progress[member.id] ?? {})
        .flatMap(([id, timestamp]) => restoredIds.has(id) ? [[restoredIds.get(id)!, timestamp]] : [])),
    ])),
  };
}
