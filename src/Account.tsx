import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useOnboarding, usePromptOffer } from "./Onboarding";
import { ApiError, profileRequest } from "./lib/api";
import { createJoinLink } from "./lib/invite";
import type { ProfileSnapshot } from "./lib/profile-sync";
import type { JoinInvite } from "./types";
import { devicePlans } from "./useProfileSync";

const labels = { google: "Google", facebook: "Facebook", apple: "Apple" };
const DISMISSED = "reading-account-dismissed";
const RETURN = "reading-account-return";
export const ACCOUNT_KEY = "reading-account-method";
type Mode = "login" | "register" | "account";
const Context = createContext({ method: "", open: () => {} });
export const AccountProvider = Context.Provider;
export const useAccount = () => useContext(Context);

export function readOAuthReturn() {
  const match = location.pathname.match(/^\/account\/(apple|facebook|google)$/);
  if (!match) return null;
  const params = new URLSearchParams(location.search);
  const target = sessionStorage.getItem(RETURN);
  sessionStorage.removeItem(RETURN);
  history.replaceState(null, "", target?.startsWith(location.origin + "/") ? target : "/");
  return { provider: match[1], code: params.get("code"), state: params.get("state") };
}

type Props = {
  children: ReactNode;
  callback?: ReturnType<typeof readOAuthReturn>;
  invite: JoinInvite | null;
  linked: boolean;
  onLogin: (snapshot: ProfileSnapshot) => void;
  onLogout: (force: boolean) => Promise<void>;
  syncError: string;
};

export default function Account({ children, callback, invite, linked, onLogin, onLogout, syncError }: Props) {
  const [method, setMethod] = useState(() => localStorage.getItem(ACCOUNT_KEY) ?? "");
  const [mode, setMode] = useState<Mode | null>(callback ? "login" : null);
  const [error, setError] = useState("");
  const [allowForce, setAllowForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(() => Boolean(localStorage.getItem(DISMISSED)));
  const [providers, setProviders] = useState<string[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const started = useRef(false);
  const queue = useOnboarding();
  const offer = usePromptOffer("account", !method && !dismissed && queue.recoveryAllowed && !queue.firstVisit && !invite && !mode);

  function dismiss() {
    localStorage.setItem(DISMISSED, "1");
    setDismissed(true);
    queue.finish("account");
  }

  function show(next: Mode | null) {
    setError("");
    setAllowForce(false);
    setMode(next);
  }

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (caught) {
      if (mode === "account" && caught instanceof ApiError && [401, 409].includes(caught.status)) setAllowForce(true);
      setError(caught instanceof ApiError ? caught.message : "Nie udało się połączyć. Spróbuj ponownie.");
    } finally {
      setBusy(false);
    }
  }

  async function authenticate(action: "register" | "login" | "oauth", data: object, label: string) {
    const snapshot = await profileRequest<ProfileSnapshot>(action, { ...data, plans: devicePlans() });
    localStorage.setItem(ACCOUNT_KEY, label);
    setMethod(label);
    dismiss();
    show(null);
    onLogin(snapshot);
  }

  useEffect(() => {
    if (!callback || started.current) return;
    started.current = true;
    if (!callback.code) setError("Logowanie zostało anulowane.");
    else void run(() => authenticate("oauth", callback, labels[callback.provider as keyof typeof labels]));
  }, [callback]);

  useEffect(() => {
    if (!mode) return;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    if (mode !== "account") {
      void profileRequest<{ providers: string[] }>("providers")
        .then(result => setProviders(result.providers)).catch(() => setProviders([]));
    }
  }, [mode]);

  useEffect(() => {
    function changed(event: StorageEvent) {
      if (event.key === ACCOUNT_KEY || event.key === null) location.reload();
    }
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);

  const register = mode === "register";
  return <Context.Provider value={{ method, open: () => show(method ? "account" : "login") }}>
    {children}
    {offer && !dismissed && !method && !mode && <aside className="recovery-notice" aria-label="Propozycja założenia konta">
      <div className="recovery-notice-inner">
        <div><h2>Chcesz czytać też na innym urządzeniu?</h2>
          <p>Załóż konto, aby mieć tam swoje plany i postępy.</p></div>
        <div className="account-actions">
          <button className="main-button" onClick={() => { dismiss(); show("register"); }}>Załóż konto</button>
          <button className="link-button" onClick={dismiss}>Czytaj bez konta</button>
        </div>
      </div>
    </aside>}
    {mode && <dialog ref={dialog} className="recovery-dialog account-dialog" aria-labelledby="account-title"
      onCancel={event => { event.preventDefault(); if (!busy) show(null); }}>
      <h2 id="account-title">{mode === "account" ? "Moje konto" : register ? "Załóż konto" : "Zaloguj się"}</h2>
      {mode === "account" ? <>
        <p>Metoda logowania — {method}. Wylogowanie usunie zapisane plany z tego urządzenia. Po zalogowaniu odzyskasz plany zapisane na koncie.</p>
        {syncError && <p role="alert">{syncError}</p>}
        {syncError && <button className="main-button" onClick={() => show("login")}>Zaloguj się ponownie</button>}
        <button className="scanner-button" disabled={busy} onClick={() => void run(() => onLogout(false))}>Wyloguj się z konta</button>
        {allowForce && <>
          <p>Jeśli usuniesz plany bez synchronizacji, możesz stracić dostęp do tych, które są tylko na tym urządzeniu.</p>
          <button className="logout-button" disabled={busy} onClick={() => void run(() => onLogout(true))}>
            Wyloguj i usuń plany z urządzenia mimo to
          </button>
        </>}
      </> : <>
        <p>Na koncie zapiszą się wszystkie plany z tego urządzenia. Na innych urządzeniach wybierz tę samą metodę logowania.</p>
        {linked && !method && <p>To urządzenie przełączy się z synchronizacji kodem na konto.</p>}
        <form className="account-actions" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          void run(() => authenticate(register ? "register" : "login",
            { email: fields.get("email"), password: fields.get("password") }, "E-mail"));
        }}>
          <label className="simple-field"><span>E-mail</span>
            <input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
          <label className="simple-field"><span>Hasło (min. 12 znaków)</span>
            <input name="password" type="password" autoComplete={register ? "new-password" : "current-password"}
              required minLength={12} maxLength={256} /></label>
          <button className="main-button" disabled={busy}>{register ? "Utwórz konto" : "Zaloguj się"}</button>
          <button type="button" className="link-button" disabled={busy} onClick={() => show(register ? "login" : "register")}>
            {register ? "Mam już konto" : "Załóż konto"}
          </button>
        </form>
        <div className="account-actions account-providers">
          {Object.entries(labels).map(([provider, label]) => <button key={provider} className="scanner-button"
            disabled={busy || !providers.includes(provider)} onClick={() => void run(async () => {
              const { url } = await profileRequest<{ url: string }>("oauth-start", { provider });
              sessionStorage.setItem(RETURN, invite ? createJoinLink(invite) : location.href);
              location.assign(url);
            })}>Kontynuuj z {label}{!providers.includes(provider) && " · niedostępne"}</button>)}
        </div>
      </>}
      {error && <div className="simple-alert" role="alert">{error}</div>}
      <button className="link-button" disabled={busy} onClick={() => show(null)}>
        {method ? "Zamknij" : "Kontynuuj bez konta"}
      </button>
    </dialog>}
  </Context.Provider>;
}
