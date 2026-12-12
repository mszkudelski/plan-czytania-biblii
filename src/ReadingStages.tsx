import { useState } from "react";
import type { Group, Member } from "./types";
import { groupStartDay, personalGroup } from "./lib/personal-schedule";
import { formatPolishDate } from "./lib/schedule";
import { shiftDate } from "./lib/personal-tempo";
import { participation } from "./lib/participation";
import { readingChapters } from "./lib/reading-parts";

type Props = { group: Group; member: Member; today: string };
export function ReturnChoices({ group, member, today, estimate, change, resume, disabled, active }: Props & {
  estimate?: string; change: (recover: boolean) => void; resume: () => Promise<void>; disabled: boolean; active: boolean;
}) {
  const original = group.personalProjection?.original ?? group;
  const next = groupStartDay(original, today);
  const activity = participation(original, member.id, today);
  const since = activity.started ? activity.last : personalGroup(group, member.id).planDays[0]?.date;
  const longBreak = since && since <= shiftDate(today, -30);
  const key = `return-choice:${group.id}:${member.id}:${group.planRevision ?? ""}`;
  const [open, setOpen] = useState(() => {
    const cutoff = shiftDate(today, -7);
    return Boolean(since && since <= cutoff && member.readingStart?.autoRecoveryAt !== today && (localStorage.getItem(key) ?? "") <= cutoff);
  });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() {
    setOpen(false); setConfirm(false); setError("");
    localStorage.setItem(key, today);
  }
  async function submit() {
    setBusy(true); setError("");
    try { await resume(); close(); }
    catch { setError("Nie udało się zmienić miejsca. Odśwież plan i spróbuj ponownie."); }
    finally { setBusy(false); }
  }
  if (!open) return <button type="button" className="link-button ux-return-link" onClick={() => setOpen(true)}>Jak wrócić do rytmu grupy?</button>;
  return <section className="ux-box ux-comeback" aria-label="Powrót do czytania">
    <h2>{confirm ? "Przejść do miejsca grupy?" : longBreak ? "Dobrze, że wracasz!" : "Jak chcesz nadrobić?"}</h2>
    {confirm ? <>
      <p>Pominiemy wcześniejsze niedokończone fragmenty. Wszystkie zaznaczenia pozostaną zapisane. Pominięte czytania możesz włączyć ponownie w zakładce Plan.</p>
      {member.personalTempo && <p>Twój rytm pozostanie aktywny. Terminy Twoich porcji mogą się różnić od terminów grupy.</p>}
      <div className="ux-actions"><button className="small-button" disabled={busy || disabled} onClick={submit}>{busy ? "Zapisywanie…" : "Potwierdź pominięcie"}</button>
        <button className="link-button" disabled={busy} onClick={() => { setConfirm(false); setError(""); }}>Anuluj</button></div>
      {error && <p role="alert">{error}</p>}
    </> : <>
      <p>{longBreak ? "Wybierz, jak chcesz czytać dalej." : "Możesz dodać jeden rozdział do porcji albo zostać przy swoim tempie."}</p>
      <div className="ux-links">
        <button disabled={disabled} onClick={() => { change(false); close(); }}>Kontynuuj w swoim tempie<small>Od pierwszego nieprzeczytanego fragmentu.</small></button>
        <button disabled={disabled} onClick={() => { change(true); close(); }}>{active ? "Kontynuuj nadrabianie" : "Nadrabiaj stopniowo"}
          <small>Jeden dodatkowy rozdział w dni czytania.{estimate && ` Szacowany koniec nadrabiania — ${formatPolishDate(estimate, "shortYear")}.`}</small></button>
        {next ? <button disabled={disabled} onClick={() => setConfirm(true)}>Dołącz do miejsca grupy<small>Od {formatPolishDate(next.date, "shortYear")}. Wcześniejsze braki zostaną pominięte.</small></button>
          : <p>Harmonogram grupy już się zakończył. Możesz dokończyć pozostałe czytania.</p>}
      </div>
      <button className="link-button" onClick={close}>Nie teraz</button>
    </>}
  </section>;
}

export function StageNote({ group, member, today, reminders }: Props & { reminders: () => void }) {
  const schedule = personalGroup(group, member.id);
  const first = (group.personalProjection?.original ?? group).planDays[0]?.date;
  const days = schedule.planDays;
  const next = days.find(d => d.date > today);
  if (!first || !days.length) return null;
  let message = "";
  if (today < first) message = "Możemy przypomnieć Ci o pierwszym czytaniu.";
  else if (today === days.at(-1)?.date) message = "Ostatni dzień harmonogramu. Pozostałe czytania będą dostępne także później.";
  else if (!days.some(d => d.date === today) && next) message = `Dziś dzień wolny. Kolejne czytanie — ${formatPolishDate(next.date)}.`;
  else if (today === first) message = "Zaczynamy! Po przeczytaniu dotknij tytułu rozdziału, aby zapisać postęp.";
  else if (today < shiftDate(first, 7) && days.some(d => d.date === today)) message = "Pierwszy tydzień. Wybierz stałą porę na czytanie.";
  else if (today === shiftDate(days.find(d => d.segments.some(s => !schedule.progress[member.id]?.[s.id]))?.date ?? today, 1))
    message = "Wczorajsza porcja czeka. Zacznij od jednego rozdziału.";
  if (!message) return null;
  return <aside className="ux-note">{message}
    {today < shiftDate(first, 7) && <button className="link-button" onClick={reminders}>Ustaw przypomnienie</button>}</aside>;
}

export function PlanFinish({ group, member, history, create, join }: Omit<Props, "today"> & {
  history: () => void; create: () => void; join: () => void;
}) {
  const original = group.personalProjection?.original ?? group;
  const read = original.progress[member.id] ?? {};
  const marks = original.chapterProgress?.[member.id] ?? {};
  const chapters = original.planDays.flatMap(d => d.segments).reduce((n,s) =>
    n + (read[s.id] ? readingChapters(s).length : marks[s.id]?.length ?? 0), 0);
  const days = original.planDays.filter(d => d.segments.length && d.segments.every(s => read[s.id])).length;
  return <section className="ux-box ux-finish" aria-label="Podsumowanie planu">
    <small>Podsumowanie · {original.name}</small>
    <h2>{days === original.planDays.length ? "Plan ukończony!" : "Twój zakres ukończony!"}</h2>
    <p>Przeczytane rozdziały i fragmenty — <strong>{chapters}</strong>. Pełne dni planu grupy — <strong>{days} z {original.planDays.length}</strong>.</p>
    <p>Zachowasz dostęp do tego planu w Ustawieniach w sekcji Moje plany.</p>
    <div className="ux-actions"><button className="small-button" onClick={history}>Historia czytań</button>
      <button className="link-button" onClick={create}>Utwórz nowy plan</button>
      <button className="link-button" onClick={join}>Dołącz do planu</button></div>
  </section>;
}
