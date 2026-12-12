import { createContext, useContext, useRef, useState } from "react";
import { LabAnalytics } from "./ReadingTools";
import type { Group } from "./types";

export const features = {
  focus: ["Czytanie na pierwszym miejscu", "Czytaj · porcja nad statystykami"],
  comeback: ["Powrót po przerwie", "Czytaj · wybór po przerwie lub przy zaległości"],
  community: ["Wspólnota bez rankingu", "Grupa · statusy dzisiejszych czytań"],
  admin: ["Centrum administratora", "Grupa · aktywność i skróty dla administratora"],
  safety: ["Zabezpieczenie dostępu", "Czytaj i Grupa · pomoc dla administratora"],
  daily: ["Zakończenie porcji", "Czytaj · po zapisaniu porcji"],
  finish: ["Podsumowanie planu", "Czytaj · po ukończeniu własnego zakresu"],
  batchReading: ["Szybkie uzupełnianie postępu", "Plan · zaznaczanie z podglądem i cofaniem"],
  portionCheckbox: ["Checkbox całej porcji", "Czytaj · zaznaczenie wszystkich fragmentów przy dacie"],
  bibleLinks: ["Otwieranie Biblii", "Czytaj · bezpośrednio po kliknięciu fragmentu"],
  readingHistory: ["Historia czytania", "Plan · kalendarz zapisanej aktywności"],
  readingAnalytics: ["Liczniki zdarzeń DEV", "Panel DEV · lokalny podgląd zdarzeń"],
  reflection: ["Prywatne refleksje", "Plan · notatki w tej przeglądarce"],
  oneSuggestion: ["Jedna sugestia na ekranie", "Czytaj · pierwszeństwo powrotu i podpowiedzi aplikacji"],
  timeline: ["Etapy planu", "Czytaj · start, pierwszy tydzień, przerwy i ostatni dzień"],
};
type Key = keyof typeof features;
export type Flags = Record<Key, boolean>;
const keys = Object.keys(features) as Key[];
export const allFlags = (state: boolean): Flags => Object.fromEntries(keys.map(k => [k, state])) as Flags;
const storageKey = "reading-dev-ux-v1";
export const UxContext = createContext<Flags>(allFlags(false));
export const useUx = () => useContext(UxContext);

export function readFlags() {
  const defaults = allFlags(true);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    for (const k of keys) if (typeof saved?.[k] === "boolean") defaults[k] = saved[k];
  } catch { /* The controls still work without persistent storage. */ }
  return defaults;
}

export function useSwitches(group: Group) {
  const enabled = import.meta.env.VITE_UX_DEV === true ||
    (group.analyticsDisabled && group.name.startsWith("E2E ") && new URLSearchParams(location.search).get("ux") === "test");
  const [values, setValues] = useState<Flags>(() => enabled ? readFlags() : allFlags(false));
  const [warning, setWarning] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  function update(next: Flags) {
    setValues(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setWarning(false); }
    catch { setWarning(true); }
  }
  const controls = enabled && <>
    <button className="ux-switch" type="button" aria-label="DEV · Porównaj zmiany" onClick={() => dialog.current?.showModal()}>DEV</button>
    <dialog ref={dialog} className="ux-panel" aria-labelledby="ux-heading">
      <div className="ux-line"><h2 id="ux-heading">Porównaj zmiany</h2>
        <button type="button" className="small-button" onClick={() => dialog.current?.close()}>Gotowe</button></div>
      {import.meta.env.VITE_DEV_PROFILES === true && !group.analyticsDisabled &&
        <a className="link-button" href="/?demo=1">Otwórz profile testowe</a>}
      <p>Wybór dotyczy tej przeglądarki. Zmiana widoku nie cofa zapisanego postępu ani decyzji o pomijaniu czytań.</p>
      <div className="ux-actions">
        <button type="button" className="small-button" onClick={() => update(allFlags(false))}>Przed · wyłącz wszystkie</button>
        <button type="button" className="small-button" onClick={() => update(allFlags(true))}>Po · włącz wszystkie</button>
      </div>
      {keys.map(k => <label key={k}><span>{features[k][0]}<small>{features[k][1]}</small></span>
        <input type="checkbox" role="switch" aria-label={features[k][0]} checked={values[k]}
          onChange={event => update({ ...values, [k]: event.target.checked })} /></label>)}
      {values.readingAnalytics && <LabAnalytics />}
      {warning && <p role="alert">Nie można zapisać ustawień w tej przeglądarce.</p>}
    </dialog>
  </>;
  return { values, controls };
}
