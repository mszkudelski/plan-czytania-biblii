import { useState, type ReactNode } from "react";
import { personalGroup } from "./lib/personal-schedule";
import { readingChapters } from "./lib/reading-parts";
import { formatPolishDate } from "./lib/schedule";
import { activityStats, participation } from "./lib/participation";
import { formatProgressPercent, formatMemberPace, getMemberMetrics, firstGroupReadingDate } from "./lib/metrics";
import type { Group, Member } from "./types";

export type Shortcut = "transfer" | "members" | "groupPlan" | "plan" | "reminders";
type Props = { group: Group; member: Member; open: (target: Shortcut) => void };

export function AccessChecklist({ group, member, open, sync, linked, invite }: Props & {
  sync?: () => void; linked?: boolean; invite: () => void;
}) {
  const key = `reading-backup-checked:${group.id}:${member.id}`;
  const [checked, setChecked] = useState(() => localStorage.getItem(key) === "yes");
  const second = group.members.some(m => m.id !== member.id && m.isAdmin);
  if (!member.isAdmin) return null;
  return <details className="ux-box ux-security" open={!checked && !second && group.members.length === 1}>
    <summary>{second ? "Drugi administrator może pomóc" : checked ? "Potwierdzono dostęp na drugim urządzeniu" : "Zabezpiecz dostęp do grupy"}</summary>
    <p>{second ? "W razie utraty dostępu poproś drugiego administratora o link." :
      "Jesteś jedynym administratorem. Po utracie telefonu samo imię nie przywróci profilu."}</p>
    <div className="ux-links">
      <button onClick={() => open("transfer")}>Połącz drugie urządzenie <span>›</span></button>
      {sync && <button onClick={sync}>{linked ? "Sprawdź synchronizację profilu" : "Synchronizuj wszystkie plany"} <span>›</span></button>}
      {!second && (group.members.length > 1 ?
        <button onClick={() => open("members")}>Wyznacz drugiego administratora <span>›</span></button> :
        <button onClick={invite}>Zaproś zaufaną osobę do grupy <span>›</span></button>)}
    </div>
    <label><input type="checkbox" checked={checked} onChange={event => {
      const confirmed = event.target.checked;
      setChecked(confirmed);
      if (confirmed) localStorage.setItem(key, "yes"); else localStorage.removeItem(key);
    }} />Mam dostęp do tego planu na drugim urządzeniu</label>
    <small>Potwierdzasz to samodzielnie po sprawdzeniu profilu. Wybór zapisze się na tym urządzeniu.</small>
  </details>;
}

export function AdminOverview({ group, member, open, today }: Props & { today: string }) {
  if (!member.isAdmin) return null;
  return <section className="ux-box ux-admin" aria-label="Centrum administratora">
    <h2>Centrum administratora</h2>
    <dl>{activityStats(group, today).map(([label, count]) =>
      <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
    <p>Aktywność liczymy według dat zapisanych oznaczeń w bieżącym planie. Dziś i w tym tygodniu uwzględniamy też częściowe czytania.</p>
    <div className="ux-links">
      <button onClick={() => open("members")}>Uczestnicy i przywracanie dostępu <span>›</span></button>
      <button onClick={() => open("plan")}>Harmonogram grupy <span>›</span></button>
      <button onClick={() => open("groupPlan")}>Zmień plan <span>›</span></button>
    </div>
  </section>;
}

export function Community({ group, member, today }: Pick<Props, "group" | "member"> & { today: string }) {
  const people = group.members.map(person => {
    const summary = person.dailySummary;
    const status = summary ? (summary.date === today ? summary.status : "Odśwież dane")
      : participation(group, person.id, today).status;
    const metrics = member.isAdmin ? getMemberMetrics(group, person.id, today) : undefined;
    return { person, status, metrics };
  }).sort((a,b) => a.person.name.localeCompare(b.person.name, "pl"));
  const count = people.filter(p => p.status === "Przeczytane").length;
  const total = people.filter(p => p.status !== "Dzień wolny" && p.status !== "Odśwież dane").length;
  const before = today < firstGroupReadingDate(group);
  const result = total === 1 ? (count ? "Dzisiejsza porcja jest przeczytana" : "Dziś czyta jedna osoba") :
    `Dzisiejszą porcję przeczytało ${count} z ${total} osób`;
  const ended = today > (group.planDays.at(-1)?.date ?? today);
  return <section className="ux-community" aria-label="Postęp grupy">
    <h2>{total ? result :
      before ? "Przed startem" : ended ? "Po ostatnim terminie grupy" : "Dziś bez zaplanowanych czytań"}</h2>
    <p>Grupa widzi dzienny status i może sprawdzić procent planu. Szczegóły czytań widzi administrator.</p>
    <div className="simple-list">{people.map(({ person, status, metrics }) =>
      <MemberRow key={person.id} group={group} member={member} person={person} today={today}>
        <span className="simple-avatar" style={{ background: person.color }}>{person.name.trim().split(/\s+/).slice(0,2).map(s => s[0]).join("").toUpperCase()}</span>
        <div><strong>{person.name}{member.id === person.id && <small>Ty</small>}</strong>
          {metrics && <span>{formatMemberPace(metrics, before)}</span>}</div>
        <b data-done={status === "Przeczytane"}>{status === "Dzień wolny" && (before || ended) ? "Bez porcji" : status}</b>
      </MemberRow>)}</div>
  </section>;
}

type ReadingProps = Pick<Props, "group" | "member"> & { person: Member; today: string };

export function MemberRow({ children, ...props }: ReadingProps & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { person, member } = props;
  const allowed = member.isAdmin && !person.dailySummary;
  return <div className="member-row">
    {children}
    {allowed && <button className="reading-details-trigger" aria-haspopup="dialog"
      aria-label={`Szczegóły czytania: ${person.name}`} onClick={() => setOpen(true)}>›</button>}
    {allowed && open && <dialog className="reading-details" aria-label={`Postęp: ${person.name}`}
      ref={node => { if (node && !node.open) node.showModal(); }} onClose={() => setOpen(false)}>
      <form method="dialog"><button aria-label="Zamknij">×</button></form>
      <ReadingDetails {...props} />
    </dialog>}
  </div>;
}

export function ReadingDetails({ group, member, person, today }: ReadingProps) {
  if (!member.isAdmin || person.dailySummary) return null;
  const { id } = person;
  const plan = personalGroup(group, id, today);
  const progress = plan.progress[id] ?? {};
  const metrics = getMemberMetrics(group, id, today);
  function section(ahead: boolean) {
    const rows = plan.planDays.flatMap(day => {
      if (ahead ? day.date <= today : day.date >= today) return [];
      const labels = day.segments.flatMap(segment => {
        if (progress[segment.id]) return ahead ? [segment.label] : [];
        const marks = plan.chapterProgress?.[id]?.[segment.id];
        if (!marks?.length) return ahead ? [] : [segment.label];
        return readingChapters(segment).filter((_, index) => marks.includes(index) === ahead);
      });
      return labels.length ? [{ day, labels }] : [];
    });
    return <section>
      <h3>{ahead ? "Przeczytane z wyprzedzeniem" : "Zaległości"} <em>{rows.length}</em></h3>
      {rows.length ? <ul>{rows.map(({day, labels}) => <li key={day.id}>
        <time dateTime={day.date}>{formatPolishDate(day.date, "shortYear")}</time>
        {labels.join(" · ")}
      </li>)}</ul> : <p>{ahead ? "Brak czytań z wyprzedzeniem." : "Brak zaległości."}</p>}
    </section>;
  }
  return <>
    <h2>{person.name}</h2>
    <p>{formatProgressPercent(metrics.progressPercent)}% planu · {metrics.completedSegments} z {metrics.totalSegments} fragmentów</p>
    {section(false)}
    {section(true)}
    <footer>Daty według osobistego planu. Czytanie z wyprzedzeniem zwiększa procent planu, ale nie zmniejsza zaległości.</footer>
  </>;
}
