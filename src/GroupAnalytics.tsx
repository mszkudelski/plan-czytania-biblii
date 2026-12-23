import { useState } from "react";
import type { Group } from "./types";
import { calculateProgressPercent, formatProgressPercent, getMemberMetrics } from "./lib/metrics";
import { formatPolishDate } from "./lib/schedule";
import { trackGroupAnalytics } from "./lib/analytics";

const dayFormat = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit" });

export function summarizeGroup(group: Group, today: string, range: number) {
  const end = new Date(today + "T12:00:00Z");
  const dates = Array.from({ length: range }, (_, i) =>
    new Date(end.getTime() - (range - 1 - i) * 86400000).toISOString().slice(0, 10));
  const counts = new Map(dates.map(date => [date, 0]));
  const segments = group.planDays.flatMap(day => day.segments);
  let active = 0;
  let completed = 0;
  const people = group.members.map(member => {
    let count = 0;
    let recent = false;
    let latest = "";
    for (const segment of segments) {
      const timestamp = group.progress[member.id]?.[segment.id];
      if (!timestamp) continue;
      count++;
      const parsed = new Date(timestamp);
      if (!Number.isFinite(parsed.getTime())) continue;
      const date = timestamp.length === 10 ? timestamp : dayFormat.format(parsed);
      if (date > latest) latest = date;
      const current = counts.get(date);
      if (current !== undefined) {
        counts.set(date, current + 1);
        recent = true;
      }
    }
    if (recent) active++;
    completed += count;
    return { member, latest, percent: calculateProgressPercent(count, segments.length),
      pace: getMemberMetrics(group, member.id, today).paceDays };
  });
  const size = range === 30 ? 5 : 1;
  const buckets = dates.filter((_, i) => i % size === 0).map((start, i) => {
    const days = dates.slice(i * size, (i + 1) * size);
    return { start, end: days[days.length - 1], count: days.reduce((sum, date) => sum + (counts.get(date) ?? 0), 0) };
  });
  return { people, active, dates, buckets,
    fragments: buckets.reduce((sum, bucket) => sum + bucket.count, 0),
    average: calculateProgressPercent(completed, segments.length * people.length) };
}

const paces = [
  { id: "ahead", label: "Przed planem" },
  { id: "on-time", label: "Zgodnie z planem" },
  { id: "behind", label: "Z zaległościami" },
] as const;
const paceOf = (days: number) => days > 0 ? "ahead" : days < 0 ? "behind" : "on-time";

export function GroupAnalytics({ group, today }: { group: Group; today: string }) {
  const [range, setRange] = useState<7 | 30>(7);
  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const report = summarizeGroup(group, today, range);
  const selectedIndex = selected ?? report.buckets.length - 1;
  const selectedBucket = report.buckets[selectedIndex];
  const max = Math.max(1, ...report.buckets.map(bucket => bucket.count));
  const date = (value: string) => formatPolishDate(value, "short");
  const interval = (start: string, end: string) => start === end ? date(start) : `${date(start)} – ${date(end)}`;
  const shown = report.people.filter(person => !filter || paceOf(person.pace) === filter);
  const cards = [
    { id: "active", label: "Aktywni uczestnicy", value: `${report.active} z ${report.people.length}`,
      help: "Liczymy każdą osobę z grupy raz, jeśli ma co najmniej jeden fragment nadal oznaczony jako przeczytany, z datą zapisu w wybranym okresie." },
    { id: "fragments", label: "Zapisane fragmenty", value: report.fragments,
      help: "Sumujemy fragmenty nadal oznaczone jako przeczytane, których data zapisu przypada w wybranym okresie. Ten sam fragment liczymy osobno dla każdej osoby. Odznaczone fragmenty wypadają z wyniku." },
    { id: "average", label: "Średni postęp planu", value: formatProgressPercent(report.average) + "%",
      help: "Dla każdej osoby dzielimy liczbę ukończonych fragmentów przez liczbę wszystkich fragmentów bieżącego planu. Następnie uśredniamy wyniki wszystkich osób, także tych z 0%. Wybór okresu nie wpływa na tę średnią." },
  ] as const;

  return <section className="group-analytics" aria-label="Analityka planu">
    <div className="group-analytics-heading">
      <div><h2>Analityka planu</h2><p>{interval(report.dates[0], today)}</p></div>
      <div className="group-analytics-controls" role="group" aria-label="Okres aktywności">
        {([7, 30] as const).map(days => <button key={days} type="button" className="small-button"
          aria-pressed={range === days} onClick={() => {
            if (range === days) return;
            setRange(days);
            setSelected(null);
            trackGroupAnalytics(group, "range", String(days));
          }}>{days} dni</button>)}
      </div>
    </div>
    <div className="group-analytics-stats">
      {cards.map(card => <div className="group-analytics-card" key={card.id}>
        <h3>{card.label}</h3>
        <strong>{card.value}</strong>
        <details name="group-analytics-help" onToggle={event => {
          if (event.currentTarget.open) trackGroupAnalytics(group, "help", card.id);
        }} onKeyDown={event => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary aria-label={`Jak liczymy: ${card.label}`}>?</summary>
          <p>{card.help}</p>
        </details>
      </div>)}
    </div>
    <div className="group-analytics-charts">
      <section className="group-analytics-card">
        <h3>Aktywność czytania</h3>
        <p>{range === 7 ? "Zapisane fragmenty według dni" : "Zapisane fragmenty w okresach 5-dniowych"}</p>
        <div className="group-analytics-bars">
          {report.buckets.map((bucket, i) => <button key={bucket.start} type="button" aria-pressed={selectedIndex === i}
            aria-label={`${interval(bucket.start, bucket.end)}, liczba fragmentów: ${bucket.count}`}
            onClick={() => {
              setSelected(i);
              if (i !== selectedIndex) trackGroupAnalytics(group, "bucket");
            }}>
            <span className="group-analytics-bar-track"><span style={{ height: `${bucket.count / max * 100}%` }} /></span>
            <span>{bucket.start.slice(8)}.{bucket.start.slice(5, 7)}</span>
          </button>)}
        </div>
        <p aria-live="polite">{interval(selectedBucket.start, selectedBucket.end)} · {selectedBucket.count} fragm.</p>
      </section>
      <section className="group-analytics-card">
        <h3>Tempo grupy</h3><p>Względem harmonogramu każdej osoby</p>
        <div className="group-analytics-meter" aria-hidden="true">
          {paces.map(pace => <span key={pace.id} data-pace={pace.id} style={{ flex: report.people.filter(person => paceOf(person.pace) === pace.id).length }} />)}
        </div>
        {paces.map(pace => <button key={pace.id} type="button" className="group-analytics-filter" data-pace={pace.id}
          aria-pressed={filter === pace.id} onClick={() => {
            const next = filter === pace.id ? null : pace.id;
            setFilter(next);
            trackGroupAnalytics(group, "pace", next ?? "all");
          }}><span>{pace.label}</span><strong>{report.people.filter(person => paceOf(person.pace) === pace.id).length}</strong></button>)}
      </section>
    </div>
    <section className="group-analytics-card">
      <h3>Postęp uczestników</h3>
      <p aria-live="polite">Wyświetlono {shown.length} z {report.people.length}</p>
      <ul className="group-analytics-people">
        {shown.map(({ member, percent, pace, latest }) => <li key={member.id}>
          <div><strong>{member.name}</strong><p>{latest ? `Ostatni zapis ${date(latest)}` : "Brak zapisów"}</p></div>
          <div><strong>{formatProgressPercent(percent)}%</strong><span data-pace={paceOf(pace)}>{pace === 0 ? "Na bieżąco" : `${pace > 0 ? "+" : "−"}${Math.abs(pace)} d.`}</span></div>
        </li>)}
      </ul>
    </section>
  </section>;
}
