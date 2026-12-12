import { useCallback, useEffect, useState } from "react";
import { AccountProvider } from "./Account";
import { Dashboard } from "./SimpleApp";
import Onboarding from "./Onboarding";
import { refreshMembers } from "./lib/api";
import { isDemo, scenarios, type Demo } from "./lib/dev-profiles";
import { formatPolishDate } from "./lib/schedule";
import type { Credentials, Group } from "./types";
import "./dev-profiles.css";

const key = "reading-dev-profiles-v1";
const selectedKey = key + "-active";
function savedDemo(): Demo | null {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "null");
    return isDemo(data) ? data : null;
  } catch { return null; }
}

async function provision() {
  const response = await fetch("/api/dev/profiles", {
    method: "POST", credentials: "omit",
    headers: { "x-reading-demo": "create", "x-reading-zone": Intl.DateTimeFormat().resolvedOptions().timeZone },
  });
  if (!response.ok) throw new Error();
  const data: unknown = await response.json();
  if (!isDemo(data)) throw new Error();
  localStorage.setItem(key, JSON.stringify(data));
  return data;
}

function returnToApp() {
  if (confirm("Opuścić demo i przejść do aplikacji? Do profili testowych możesz wrócić w każdej chwili.")) location.assign("/");
}

export default function DevProfiles() {
  const [demo, setDemo] = useState(savedDemo);
  const [active, setActive] = useState(() => demo?.profiles.findIndex(c => c.memberId === sessionStorage.getItem(selectedKey)) ?? -1);
  const [expanded, setExpanded] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState<"light" | "dark">(() => localStorage.getItem("plan-czytania-biblii-theme") === "dark" ? "dark" : "light");
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const credentials = demo?.profiles[active];

  async function select(index: number, fresh = false) {
    if (busy) return;
    if (fresh && !confirm("Zacząć od nowej kopii z dzisiejszą datą? Panel przestanie otwierać dotychczasową kopię.")) return;
    setError("");
    setBusy(true);
    try {
      const next = fresh ? await provision() : demo ?? savedDemo() ?? await provision();
      sessionStorage.setItem(selectedKey, next.profiles[index].memberId);
      setDemo(next);
      setActive(index);
      window.scrollTo(0, 0);
    } catch { setError("Nie udało się przygotować kopii. Sprawdź połączenie i dostęp do pamięci przeglądarki, a potem spróbuj ponownie."); }
    finally { setBusy(false); }
  }

  function updateCredentials(next: Credentials) {
    if (!demo || credentials?.memberId !== next.memberId || credentials.groupId !== next.groupId) return;
    const updated = { ...demo, profiles: demo.profiles.map(c => c.memberId === next.memberId ? next : c) };
    setDemo(updated);
    if (savedDemo()?.profiles[0].groupId === next.groupId) localStorage.setItem(key, JSON.stringify(updated));
  }

  return <>
    <section className={credentials ? "demo-panel" : "demo-panel demo-start"} aria-label="Profile testowe">
      <div className="demo-heading">
        <strong>DEV · {credentials ? scenarios[active][1] : "Profile testowe"}</strong>
        <a href="/">Wróć do aplikacji</a>
      </div>
      {!credentials && <>
        <h1>Wybierz profil</h1>
        <p>Adwent z Łukaszem · 18 osób · 24 dni</p>
        <p>Każdy profil otwiera tę samą testową grupę. Zmiany zapisują się w jej osobnej kopii na DEV. Dostęp do niej zostaje w tej przeglądarce.</p>
      </>}
      {expanded && <div className="demo-choices" id="demo-choices">
        {scenarios.map(([label, name], i) => <button key={name} type="button" disabled={busy}
          aria-pressed={i === active} onClick={() => void select(i)}>
          <span>{label}</span><small>{name}</small>
        </button>)}
      </div>}
      {demo && <div className="demo-options">
        {credentials && <button type="button" aria-expanded={expanded} aria-controls="demo-choices"
          onClick={() => setExpanded(!expanded)}>{expanded ? "Zwiń profile" : "Zmień profil"}</button>}
        {expanded && <><span>Kopia z {formatPolishDate(demo.today, "shortYear")}</span>
          <button type="button" disabled={busy} onClick={() => void select(Math.max(active, 0), true)}>Nowa kopia</button></>}
      </div>}
      {busy && <p role="status">Przygotowywanie grupy…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    {credentials && <Profile key={credentials.memberId} credentials={credentials} theme={theme} setTheme={setTheme}
      updateCredentials={updateCredentials} leave={() => {
        sessionStorage.removeItem(selectedKey);
        setExpanded(true);
        setActive(-1);
      }} />}
  </>;
}

// Mount a fresh dashboard for each member. Do not mount the application's
// session restoration, saved-plan cache, account sync or cookie writers.
function Profile({ credentials, theme, setTheme, updateCredentials, leave }: {
  credentials: Credentials; theme: "light" | "dark"; setTheme: (theme: "light" | "dark") => void;
  updateCredentials: (credentials: Credentials) => void; leave: () => void;
}) {
  const [group, setGroup] = useState<Group | null>(null);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const commit = useCallback((next: Group) => {
    if (next.id === credentials.groupId && next.members.some(m => m.id === credentials.memberId)) setGroup(next);
  }, [credentials]);
  useEffect(() => {
    let cancelled = false;
    setRefreshing(true);
    setFailed(false);
    refreshMembers(credentials).then(next => {
      if (cancelled) return;
      if (!next.analyticsDisabled || !next.members.some(m => m.id === credentials.memberId)) throw new Error();
      commit(next);
    }).catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setRefreshing(false); });
    return () => { cancelled = true; };
  }, [credentials, retry, commit]);

  if (failed) return <div className="demo-message" role="alert">
    Nie udało się otworzyć profilu. Jeśli został usunięty z grupy, wybierz inny profil lub nową kopię.
    <button className="small-button" onClick={() => setRetry(retry + 1)}>Spróbuj ponownie</button>
  </div>;
  if (!group) return <p className="demo-message" role="status">Wczytywanie profilu…</p>;
  return <Onboarding credentials={credentials} group={group} ready={!refreshing}>
    <AccountProvider value={{ method: "", open: returnToApp }}>
      <Dashboard group={group} credentials={credentials} setGroup={commit} onCredentialsChange={updateCredentials}
        theme={theme} onThemeChange={setTheme} promptReady={!refreshing} refreshing={refreshing} syncMessage=""
        onRefresh={() => setRetry(retry + 1)} onLeave={leave} onPlanEntry={returnToApp} />
    </AccountProvider>
  </Onboarding>;
}
