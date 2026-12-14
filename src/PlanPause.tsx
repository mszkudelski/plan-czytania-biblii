import { useState } from "react";
import type { Credentials, Group } from "./types";
import { savePlanPause } from "./lib/api";
import { activePause, shiftDate, tempoFor } from "./lib/personal-tempo";
import { formatPolishDate, todayIso } from "./lib/schedule";

export default function PlanPause({ group, credentials, disabled, onSaved }: {
  group: Group; credentials: Credentials; disabled: boolean; onSaved: (group: Group) => void;
}) {
  const [days, setDays] = useState("7");
  const [openEnded, setOpenEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = todayIso();
  const pause = activePause(group, credentials.memberId, today);
  const valid = Number.isInteger(+days) && +days >= 1 && +days <= 3650;
  async function save() {
    setBusy(true);
    setError("");
    try {
      onSaved(await savePlanPause(credentials, pause ? "resume" : openEnded ? null : +days,
        tempoFor(group, credentials.memberId)?.version ?? 0, group.planRevision ?? ""));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Nie udało się zapisać zmiany.");
    } finally { setBusy(false); }
  }
  return <section className="settings-card plan-pause" aria-label="Przerwa w czytaniu">
    {pause ? <>
      <h2>Plan wstrzymany</h2>
      <p>{pause.until ? `Plan wznowi się ${formatPolishDate(pause.until, "shortYear")}.` : "Pauza trwa do odwołania."} Twój postęp jest zapisany.</p>
    </> : <>
      <div className="simple-segmented">
        <button type="button" aria-pressed={!openEnded} onClick={() => setOpenEnded(false)}>Na kilka dni</button>
        <button type="button" aria-pressed={openEnded} onClick={() => setOpenEnded(true)}>Do odwołania</button>
      </div>
      {!openEnded && <>
        <label>Liczba dni od dziś<input type="number" inputMode="numeric" min="1" max="3650" value={days}
          onChange={event => setDays(event.target.value)} /></label>
        <p aria-live="polite">{valid ? `Plan wznowi się ${formatPolishDate(shiftDate(today, +days), "shortYear")}.` : "Wpisz liczbę całkowitą od 1 do 3650."}</p>
      </>}
    </>}
    <p>W czasie pauzy nie dostaniesz przypomnień i nie przybędzie Ci zaległości. Harmonogram grupy pozostanie bez zmian.</p>
    {error && <p role="alert">{error}</p>}
    <button className="small-button" type="button" disabled={disabled || busy || (!pause && !openEnded && !valid)}
      onClick={save}>{busy ? "Zapisywanie…" : pause ? "Wznów plan" : "Wstrzymaj plan"}</button>
  </section>;
}
