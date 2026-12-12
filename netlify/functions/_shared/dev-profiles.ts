import { scenarios } from "../../../src/lib/dev-profiles";
import { applyChapterProgress } from "../../../src/lib/chapter-progress";
import { createReadingStart } from "../../../src/lib/personal-schedule";
import { shiftDate } from "../../../src/lib/personal-tempo";
import { buildSchedule } from "../../../src/lib/schedule";
import type { Group } from "../../../src/types";

const titles = [
  "Zapowiedź i obietnica", "Narodzenie Jezusa", "Głos na pustyni", "Początek misji",
  "Pierwsi uczniowie", "Miłość nieprzyjaciół", "Wiara setnika", "Siewca",
  "Rozmnożenie chleba", "Miłosierny Samarytanin", "Nauka modlitwy", "Gdzie jest twój skarb?",
  "Ziarnko gorczycy", "Zaproszenie na ucztę", "Zagubiona owca", "Bogacz i Łazarz",
  "Wdzięczność", "Wytrwała modlitwa", "Zacheusz", "Czuwajcie",
  "Znaki czasu", "Ostatnia Wieczerza", "Krzyż", "Droga do Emaus",
];
const psalms = [25,96,51,91,8,37,103,65,23,41,5,62,1,34,32,49,116,130,24,118,46,22,31,16];

type Reader = { name: string; done: number; partial?: number; late?: boolean; gaps?: number[] };
const readers: Reader[] = [
  { name: scenarios[0][1], done: 11, partial: 0 },
  { name: scenarios[1][1], done: 11, partial: 1 },
  { name: scenarios[2][1], done: 10, partial: 0 },
  { name: scenarios[3][1], done: 15 },
  { name: scenarios[4][1], done: 0, late: true },
  { name: scenarios[5][1], done: 24 },
  { name: "Anna Maj", done: 12 }, { name: "Barbara Nowak", done: 12, gaps: [8] },
  { name: "Tomasz Zając", done: 7 }, { name: "Katarzyna Kaczmarek", done: 11 },
  { name: "Piotr Wilk", done: 4, partial: 0 }, { name: "Joanna Dąbrowska", done: 13 },
  { name: "Wojciech Sikora", done: 2 }, { name: "Magda Baran", done: 12, gaps: [3,5,9] },
  { name: "Agnieszka Król", done: 12, late: true }, { name: "Jan Wójcik", done: 11, partial: 0, late: true },
  { name: "Marta Wysocka", done: 6, partial: 1 }, { name: "Ola Urban", done: 0 },
];

export function newDemoGroup(today: string, colors: string[]): Group {
  const startDate = shiftDate(today, -11);
  const frequency = { kind: "daily" as const, days: [] };
  const planDays = buildSchedule(titles.map((title, i) => ({
    title, segments: [{ label: `Łk ${i + 1} · Ps ${psalms[i]}`, section: "Ewangelia i psalm" }],
  })), startDate, frequency);
  const members = readers.map(({ name }, i) => ({
    id: crypto.randomUUID(), name, color: colors[i % colors.length], isAdmin: i === 0,
  }));
  let group: Group = {
    id: crypto.randomUUID(), name: "Adwent z Łukaszem · 24 dni (DEV)", analyticsDisabled: true,
    analyticsPlanId: crypto.randomUUID(), createdAt: startDate + "T00:00:00Z",
    startDate, frequency, planDays, members, progress: Object.fromEntries(members.map(m => [m.id, {}])),
  };
  readers.forEach(({ done, late, partial, gaps }, i) => {
    const member = group.members[i];
    member.readingStart = createReadingStart(group, late ? "group" : "beginning", today);
    for (const day of planDays) {
      if ((late && day.date < today) || gaps?.includes(day.index + 1)) continue;
      const full = day.index < done;
      if (!full && !(day.index === done && partial !== undefined)) continue;
      // Faster readers complete multiple portions in one day, never in the future.
      const date = shiftDate(startDate, Math.floor(day.index * 12 / Math.max(12, done)));
      const timestamp = date >= today ? new Date().toISOString() : date + "T10:00:00Z";
      group = applyChapterProgress(group, member.id, day.segments[0].id, true, full ? undefined : [partial!], timestamp);
    }
  });
  return group;
}
