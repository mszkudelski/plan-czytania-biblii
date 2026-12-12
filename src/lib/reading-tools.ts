import type { Group } from "../types";
import { personalGroup } from "./personal-schedule";
import { readingChapters } from "./reading-parts";
import { localDay } from "./participation";

const books = new Map(`Rdz:GEN Wj:EXO Kpł:LEV Lb:NUM Pwt:DEU Joz:JOS Sdz:JDG Rt:RUT 1Sm:1SA 2Sm:2SA
1Krl:1KI 2Krl:2KI 1Krn:1CH 2Krn:2CH Ezd:EZR Ne:NEH Est:EST Hi:JOB Ps:PSA Prz:PRO Koh:ECC Pnp:SNG
Iz:ISA Jr:JER Lm:LAM Ez:EZK Dn:DAN Oz:HOS Jl:JOL Am:AMO Ab:OBA Jon:JON Mi:MIC Na:NAM Ha:HAB So:ZEP Ag:HAG Za:ZEC Ml:MAL
Mt:MAT Mk:MRK Łk:LUK J:JHN Dz:ACT Rz:ROM 1Kor:1CO 2Kor:2CO Ga:GAL Ef:EPH Flp:PHP Kol:COL 1Tes:1TH 2Tes:2TH
1Tm:1TI 2Tm:2TI Tt:TIT Flm:PHM Hbr:HEB Jk:JAS 1P:1PE 2P:2PE 1J:1JN 2J:2JN 3J:3JN Jud:JUD Ap:REV`
  .split(/\s+/).map(pair => pair.split(":") as [string, string]));

export const editions = {
  BT: "DEON · Biblia Tysiąclecia", "2095": "YouVersion · SNP",
  "138": "YouVersion · UBG", "3490": "YouVersion · Biblia Warszawska",
};

export const defaultBibleEdition = "138";
export const bibleEditionKey = "reading-bible-edition";

export function readBibleEdition() {
  try {
    const saved = localStorage.getItem(bibleEditionKey);
    if (saved && Object.hasOwn(editions, saved)) return saved;
  } catch { /* The default remains available without local storage. */ }
  return defaultBibleEdition;
}

function reference(label: string) {
  const match = label.trim().match(/^([1-3]?\s*\p{L}+)\s+(\d{1,3})(?:[,:]\s*\d+[a-c]?(?:[-–]\d+[a-c]?)?)?$/u);
  if (!match || !Number(match[2]) || +match[2] > 150) return;
  const book = match[1].replace(/\s/g, "");
  const code = books.get(book);
  if (code) return { book, code, chapter: match[2] };
}

// Never forward arbitrary labels from a custom CSV to a third party.
export function bibleLink(label: string, version: string) {
  const ref = reference(label);
  if (!ref || !Object.hasOwn(editions, version)) return;
  if (version === "BT") {
    // DEON expects spaces after ordinals and ISO-8859-2 in the query.
    const book = ref.book.replace(/^(\d)/, "$1%20").replace("Ł", "%A3").replace("ł", "%B3");
    return "https://biblia.deon.pl/otworz.php?skrot=" + book + "%20" + ref.chapter;
  }
  return "https://www.bible.com/pl/bible/" + version + "/" + ref.code + "." + ref.chapter;
}

export type Unit = {
  id: string; index: number; key: string; label: string; day: string;
  date: string; read: boolean; stamp: string;
};

export function readingUnits(group: Group, member: string): Unit[] {
  const source = group.personalProjection?.original ?? group;
  return personalGroup(group, member).planDays.flatMap(day => day.segments.flatMap(segment =>
    readingChapters(segment).map((label, index) => {
      const id = segment.personalSource?.segmentId ?? segment.id;
      const i = segment.personalSource?.chapterIndex ?? index;
      const full = source.progress[member]?.[id];
      const read = Boolean(full || source.chapterProgress?.[member]?.[id]?.includes(i));
      return { id: segment.id, index, key: JSON.stringify([id, i]), label, day: day.id, date: day.date, read,
        stamp: read ? source.chapterCompletedAt?.[member]?.[id]?.[i] ?? full ?? "" : "" };
    })));
}

export function readingHistory(units: Unit[]) {
  const dates = new Map<string, string[]>(), books = new Map<string, boolean>();
  for (const unit of units) {
    const book = reference(unit.label)?.book;
    if (book) books.set(book, (books.get(book) ?? true) && unit.read);
    const date = unit.stamp && localDay(unit.stamp);
    if (!date) continue;
    if (!dates.has(date)) dates.set(date, []);
    dates.get(date)!.push(unit.label);
  }
  return { dates, complete: [...books].filter(([, done]) => done).map(([name]) => name) };
}

export function groupWrites(units: Unit[]) {
  const groups = new Map<string, Unit[]>();
  for (const unit of units) {
    if (!groups.has(unit.id)) groups.set(unit.id, []);
    groups.get(unit.id)!.push(unit);
  }
  return [...groups.values()];
}

// DEV only. Fixed event names, no identifiers, references, notes or network calls.
export const events = ["reading_viewed", "reading_navigation_used", "portion_completed",
  "catchup_enabled", "catchup_disabled", "bible_opened", "history_opened", "note_saved",
  "batch_saved", "batch_undone", "progress_save_failed"] as const;
type Metric = typeof events[number];
const prefix = "reading-dev-count:";
export function eventCount(event: Metric) {
  try { return Number(sessionStorage.getItem(prefix + event)) || 0; } catch { return 0; }
}
export function countEvent(event: Metric) {
  try { sessionStorage.setItem(prefix + event, String(eventCount(event) + 1)); } catch { /* Optional diagnostic. */ }
}
export function resetEvents() {
  try { events.forEach(event => sessionStorage.removeItem(prefix + event)); } catch { /* Storage disabled. */ }
}
