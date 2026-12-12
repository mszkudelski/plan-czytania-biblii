import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bibleLink, editions, eventCount, events, groupWrites, readingHistory, resetEvents, type Unit, countEvent } from "./lib/reading-tools";
import { shiftDate } from "./lib/personal-tempo";
import { formatPolishDate } from "./lib/schedule";
import type { Flags } from "./UxSwitches";
import type { Group } from "./types";
import { readingUnits } from "./lib/reading-tools";

type Track = (event: Parameters<typeof countEvent>[0]) => void;

export function BibleDialog({ labels, track, close }: { labels: string[]; track: Track; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ux-panel bible-dialog" aria-labelledby="bible-dialog-title" onClose={close}>
    <header className="ux-line">
      <h2 id="bible-dialog-title">Otwórz Biblię</h2>
      <button type="button" className="small-button" onClick={() => dialog.current?.close()}>Zamknij</button>
    </header>
    <BibleLinks labels={labels} track={track} />
  </dialog>;
}

function BibleLinks({ labels, track }: { labels: string[]; track: Track }) {
  const [version, setVersion] = useState(() => {
    try { return localStorage.getItem("reading-bible-edition") || "2095"; } catch { return "2095"; }
  });
  const [message, setMessage] = useState("");
  return <section className="reading-tool" aria-label="Otwórz Biblię">
    <label>Przekład <select value={version} onChange={event => {
      const next = event.target.value;
      setVersion(next);
      try { localStorage.setItem("reading-bible-edition", next); } catch { /* The in-memory choice still works. */ }
    }}>{Object.entries(editions).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
    <ul>{[...new Set(labels)].map(label => {
      const href = bibleLink(label, version);
      return <li key={label}>
        {href ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => track("bible_opened")}>{label} ↗</a> : <span>{label}</span>}
        <button className="link-button" aria-label={"Kopiuj " + label} onClick={async () => {
          try { await navigator.clipboard.writeText(label); setMessage("Skopiowano " + label); }
          catch { setMessage("Zaznacz i skopiuj oznaczenie ręcznie."); }
        }}>Kopiuj</button>
      </li>;
    })}</ul>
    <span role="status">{message}</span>
  </section>;
}

export function BatchProgress({ units, disabled, save, track }: {
  units: Unit[]; disabled: boolean;
  save: (id: string, complete: boolean, indices: number[]) => Promise<void>; track: Track;
}) {
  const days = [...new Map(units.map(unit => [unit.day, unit.date]))];
  const [day, setDay] = useState("");
  const current = days.some(([id]) => id === day) ? day : units.find(unit => !unit.read)?.day ?? days[0]?.[0];
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<Unit[]>([]);
  const [undo, setUndo] = useState<Unit[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const active = useRef(true);
  const writing = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const here = days.findIndex(([id]) => id === current);
  const unread = units.filter(unit => !unit.read);
  const [through, setThrough] = useState("");
  const throughIndex = units.findIndex(unit => unit.key === through);
  const currentUnits = units.filter(unit => unit.day === current);
  const prior = new Set(days.slice(0, here + 1).map(([id]) => id));
  const unreadKeys = new Set(unread.map(unit => unit.key));
  const candidateDays = new Set(unread.map(unit => unit.day));
  const candidates = preview.filter(unit => unreadKeys.has(unit.key));
  async function apply(items: Unit[], complete: boolean) {
    if (writing.current || !items.length) return;
    writing.current = true;
    setBusy(true);
    setResult("");
    const saved: Unit[] = [];
    let failed = false;
    try {
      for (const batch of groupWrites(items)) {
        if (!active.current) break;
        await save(batch[0].id, complete, batch.map(unit => unit.index));
        saved.push(...batch);
      }
    } catch { failed = true; }
    finally {
      writing.current = false;
    }
    if (!active.current) return;
    if (complete) {
      setPreview([]);
      if (saved.length) setUndo(saved);
    } else {
      const undone = new Set(saved.map(unit => unit.key));
      setUndo(items.filter(unit => !undone.has(unit.key)));
    }
    if (saved.length) track(complete ? "batch_saved" : "batch_undone");
    setResult(failed ? "Liczba zapisanych zmian przed przerwaniem: " + saved.length + "."
      : (complete ? "Zapisane zaznaczenia: " : "Cofnięte zaznaczenia: ") + saved.length + ".");
    setBusy(false);
  }
  return <details className="reading-tool">
    <summary>Szybkie uzupełnianie postępu</summary>
    <fieldset disabled={disabled || busy}>
      <label>Porcja <select value={current ?? ""} onChange={event => {
        setDay(event.target.value);
        setThrough("");
        setPreview([]);
      }}>
        {days.map(([id, date]) => <option key={id} value={id}>{formatPolishDate(date)}</option>)}
      </select></label>
      <div className="ux-actions">
        <button className="small-button" disabled={!unread.some(u => u.day === current)}
          onClick={() => setPreview(unread.filter(u => u.day === current))}>Zaznacz całą porcję</button>
      </div>
      {currentUnits.length > 0 && <div className="ux-actions">
        <label>Ostatni przeczytany fragment <select value={through} onChange={e => setThrough(e.target.value)}>
          <option value="">Wybierz fragment</option>
          {currentUnits.map(unit => <option key={unit.key} value={unit.key}>{unit.label}</option>)}
        </select></label>
        <button className="small-button" disabled={throughIndex < 0 || !currentUnits.some(unit => unit.key === through)}
          onClick={() => setPreview(units.slice(0, throughIndex + 1).filter(u => !u.read && prior.has(u.day)))}>Przeczytałem do tego miejsca</button>
      </div>}
      <label>Wybierz kilka dni <select multiple size={4} value={selected} onChange={e => setSelected(Array.from(e.target.selectedOptions, item => item.value))}>
        {days.filter(([id]) => candidateDays.has(id)).map(([id, date]) =>
          <option key={id} value={id}>{formatPolishDate(date)}</option>)}
      </select></label>
      <button className="small-button" disabled={!selected.length}
        onClick={() => setPreview(unread.filter(u => selected.includes(u.day)))}>Pokaż zaznaczenia</button>
      {preview.length > 0 && <div className="reading-tool-preview">
        <p>Do zaznaczenia {candidates.length}</p>
        <ul>{candidates.map(u => <li key={u.key}>{formatPolishDate(u.date)} · {u.label}</li>)}</ul>
        <div className="ux-actions">
          <button className="small-button" disabled={!candidates.length} onClick={() => void apply(candidates, true)}>Zapisz zaznaczenia</button>
          <button className="link-button" onClick={() => setPreview([])}>Anuluj</button>
        </div>
      </div>}
      {undo.length > 0 && <button className="link-button" onClick={() => void apply(
        units.filter(unit => unit.read && undo.some(saved => saved.key === unit.key && saved.id === unit.id && saved.index === unit.index)), false,
      )}>Cofnij ostatnią operację</button>}
    </fieldset>
    <p role="status">{busy ? "Zapisywanie…" : result}</p>
  </details>;
}

export function History({ units, today, track }: { units: Unit[]; today: string; track: Track }) {
  const { dates, complete } = readingHistory(units);
  const month = [...dates].filter(([date]) => date.startsWith(today.slice(0, 7)) && date <= today);
  const weeks = Array.from({ length: 12 }, (_, i) =>
    Array.from({ length: 7 }, (_, j) => shiftDate(today, -83 + i * 7 + j)));
  return <details className="reading-tool" onToggle={e => { if (e.currentTarget.open) track("history_opened"); }}>
    <summary>Moja historia czytania</summary>
    <p>W tym miesiącu zapisano {month.reduce((n, [, labels]) => n + labels.length, 0)} fragmentów w {month.length} dniach.</p>
    <p>Księgi ukończone w zakresie planu{complete.length ? " · " + complete.join(", ") : " · brak"}</p>
    <p>Ostatnie 12 tygodni według daty zapisu</p>
    <div className="reading-history">
      {weeks.map(week => <div key={week[0]} aria-label={"Od " + formatPolishDate(week[0])}>
        {week.map(date => {
          const label = formatPolishDate(date) + " · zapisane fragmenty " + (dates.get(date)?.length ?? 0);
          return <span key={date} role="img" aria-label={label} title={label} data-recorded={dates.has(date)} />;
        })}
      </div>)}
    </div>
    <ul>{[...month].sort(([a], [b]) => b.localeCompare(a)).map(([date, labels]) =>
      <li key={date}>{formatPolishDate(date)} · {labels.join(", ")}</li>)}</ul>
  </details>;
}

export function Reflection({ units, scope, track }: { units: Unit[]; scope: string; track: Track }) {
  const [target, setTarget] = useState("");
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const selected = units.find(unit => unit.key === target);
  const storageKey = "reading-reflection:" + scope + ":" + target;
  function select(key: string) {
    setTarget(key);
    setStatus("");
    try { setDraft(key ? localStorage.getItem("reading-reflection:" + scope + ":" + key) ?? "" : ""); }
    catch { setDraft(""); }
  }
  function save(remove = false) {
    try {
      if (remove) { localStorage.removeItem(storageKey); setDraft(""); }
      else { localStorage.setItem(storageKey, draft.trim()); track("note_saved"); }
      setStatus(remove ? "Usunięto refleksję." : "Zapisano refleksję.");
    } catch { setStatus("Pamięć przeglądarki jest niedostępna."); }
  }
  return <details className="reading-tool">
    <summary>Prywatna refleksja</summary>
    <p>Refleksje zostają w tej przeglądarce.</p>
    <label>Fragment <select value={selected ? target : ""} onChange={e => select(e.target.value)}>
      <option value="">Wybierz fragment</option>
      {units.map(unit => <option key={unit.key} value={unit.key}>{formatPolishDate(unit.date)} · {unit.label}</option>)}
    </select></label>
    {selected && <>
      <label>Twoja refleksja <textarea maxLength={2000} rows={3} value={draft} onChange={e => setDraft(e.target.value)} /></label>
      <div className="ux-actions">
        <button className="small-button" disabled={!draft.trim()} onClick={() => save()}>Zapisz refleksję</button>
        <button className="link-button" onClick={() => save(true)}>Usuń refleksję</button>
      </div>
    </>}
    <span role="status">{status}</span>
  </details>;
}

export function LabAnalytics() {
  const [, refresh] = useState(0);
  return <details className="reading-tool" onToggle={() => refresh(n => n + 1)}>
    <summary>Liczniki zdarzeń DEV</summary>
    <p>Liczniki dla tej karty przeglądarki.</p>
    <dl>{events.map(event => <div key={event}><dt>{event}</dt><dd>{eventCount(event)}</dd></div>)}</dl>
    <div className="ux-actions">
      <button className="small-button" onClick={() => refresh(n => n + 1)}>Odśwież liczniki</button>
      <button className="link-button" onClick={() => { resetEvents(); refresh(n => n + 1); }}>Wyzeruj liczniki</button>
    </div>
  </details>;
}

export function PlanReadingTools({ group, memberId, today, flags, disabled, save }: {
  group: Group; memberId: string; today: string; flags: Flags; disabled: boolean;
  save: (id: string, complete: boolean, indices: number[]) => Promise<void>;
}) {
  const enabled = flags.batchReading || flags.readingHistory || flags.reflection;
  const units = useMemo(() => enabled ? readingUnits(group, memberId) : [], [enabled, group, memberId]);
  if (!enabled) return null;
  const track: Track = event => { if (flags.readingAnalytics) countEvent(event); };
  return <section className="plan-reading-tools" aria-label="Narzędzia czytania">
    {flags.batchReading && <BatchProgress units={units} disabled={disabled} save={save} track={track} />}
    {flags.readingHistory && <History units={units} today={today} track={track} />}
    {flags.reflection && <Reflection units={units}
      scope={JSON.stringify([group.id, memberId, group.planRevision ?? ""])} track={track} />}
  </section>;
}
