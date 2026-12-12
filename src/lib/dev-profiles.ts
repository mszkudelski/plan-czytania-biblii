import type { Credentials } from "../types";

// Only the six named examples can be selected. No group IDs or keys in the bundle.
export const scenarios = [
  ["Administrator", "Koordynator"],
  ["Na bieżąco", "Martyna Leśna"],
  ["Z zaległościami", "Paweł Malinowski"],
  ["Z wyprzedzeniem", "Jakub Kowalczyk"],
  ["Nowy uczestnik", "Krzysztof Lis"],
  ["Po ukończeniu", "Filip Pawlak"],
] as const;

export type Demo = { profiles: Credentials[]; today: string };
export function isDemo(value: unknown): value is Demo {
  const data = value as Partial<Demo> | null;
  const profiles = data?.profiles;
  return typeof data?.today === "string" && Array.isArray(profiles) && profiles.length === scenarios.length &&
    profiles.every(c => c && typeof c.groupId === "string" && c.groupId === profiles[0].groupId &&
      typeof c.memberId === "string" && typeof c.token === "string" && c.token) &&
    new Set(profiles.map(c => c.memberId)).size === scenarios.length;
}
