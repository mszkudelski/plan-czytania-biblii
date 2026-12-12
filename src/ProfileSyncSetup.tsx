import { useAccount } from "./Account";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  ApiError, disconnectProfileDevice, issueProfileCode, previewProfileCode, redeemProfileCode, syncProfilePlans,
} from "./lib/api";
import {
  normalizeProfileCode, PROFILE_CODE_PATTERN,
  type PairingPreview, type ProfileChoice, type ProfileConflict, type ProfileSnapshot,
} from "./lib/profile-sync";
import { devicePlans } from "./useProfileSync";

type Props = {
  linked: boolean;
  canIssue: boolean;
  refreshError: string;
  conflicts: ProfileConflict[];
  onIssued: (snapshot: ProfileSnapshot) => void;
  onPaired: (snapshot: ProfileSnapshot) => void;
  onResolved: (snapshot: ProfileSnapshot, useShared: string[]) => void;
  onDisconnect: () => void;
  onBack: () => void;
  qr: (code: string) => ReactNode;
  scanner: (onScan: (code: string) => void, close: () => void) => ReactNode;
};

export default function ProfileSyncSetup(props: Props) {
  const account = useAccount();
  const [mode, setMode] = useState<"receive" | "issue" | null>(null);
  const [code, setCode] = useState("");
  const [ticket, setTicket] = useState<{ code: string; expiresAt: string }>();
  const [preview, setPreview] = useState<PairingPreview>();
  const [attemptId, setAttemptId] = useState("");
  const [choices, setChoices] = useState<ProfileChoice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const conflicts = preview?.conflicts ?? (mode === null ? props.conflicts : []);
  const allChosen = conflicts.every(conflict => choices.some(choice => choice.groupId === conflict.groupId));

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Nie udało się połączyć. Spróbuj ponownie.");
    } finally {
      setBusy(false);
    }
  }

  function chooseMode(next: "receive" | "issue" | null) {
    setMode(next);
    setPreview(undefined);
    setTicket(undefined);
    setChoices([]);
    setScanning(false);
    setError("");
    setConfirmDisconnect(false);
  }

  function inspect(rawCode: string) {
    const next = normalizeProfileCode(rawCode);
    if (!PROFILE_CODE_PATTERN.test(next)) {
      setError("Podaj kod profilu z 16 znaków.");
      return;
    }
    const attempt = next === normalizeProfileCode(code) && attemptId ? attemptId : crypto.randomUUID();
    setCode(rawCode);
    setAttemptId(attempt);
    setScanning(false);
    void run(async () => {
      const result = await previewProfileCode(next, attempt, devicePlans());
      setChoices([]);
      setPreview(result);
    });
  }

  function decide(conflict: ProfileConflict, use: ProfileChoice["use"]) {
    setChoices(current => [...current.filter(choice => choice.groupId !== conflict.groupId), {
      groupId: conflict.groupId, use,
      sharedMemberId: conflict.shared.memberId,
      localMemberId: conflict.local.memberId,
    }]);
  }

  function redeem(event: FormEvent) {
    event.preventDefault();
    if (!allChosen) return;
    void run(async () => {
      const snapshot = await redeemProfileCode(code, attemptId, devicePlans(), choices);
      props.onPaired(snapshot);
    });
  }

  const chooser = conflicts.map(conflict => {
    const selected = choices.find(choice => choice.groupId === conflict.groupId)?.use;
    return (
      <fieldset key={conflict.groupId} className="reading-start-options" disabled={busy}>
        <legend>{conflict.planName}</legend>
        <label><input type="radio" name={conflict.groupId} checked={selected === "shared"}
          onChange={() => decide(conflict, "shared")} /> {conflict.shared.memberName} · z połączonego profilu</label>
        <label><input type="radio" name={conflict.groupId} checked={selected === "local"}
          onChange={() => decide(conflict, "local")} /> {conflict.local.memberName} · z tego urządzenia</label>
      </fieldset>
    );
  });

  return (
    <div className="profile-sync-controls">
      <h1>Synchronizacja planów</h1>
      <p className="setup-description">Połącz swoje urządzenia, żeby mieć tę samą listę planów i postęp na każdym z nich.</p>
      {error && <p className="simple-alert" role="alert">{error}</p>}
      {mode === null && props.linked && (
        <p role="status">{props.refreshError || "To urządzenie jest połączone."}</p>
      )}
      {mode === null && conflicts.length > 0 && (
        <>
          <p>Wybierz profil, którego chcesz używać w każdym z tych planów. Oba zachowają postęp.</p>
          {chooser}
          <button type="button" className="main-button" disabled={busy || !allChosen} onClick={() => void run(async () => {
            const snapshot = await syncProfilePlans(devicePlans(), choices);
            const useShared = choices.filter(choice => choice.use === "shared").map(choice => choice.groupId);
            props.onResolved(snapshot, useShared);
          })}>Zapisz wybór</button>
        </>
      )}
      {account.method && <button type="button" className="link-button" onClick={account.open}>Moje konto</button>}
      {mode === null && !account.method && (
        <>
          {props.canIssue && <button type="button" className="main-button" disabled={busy} onClick={() => {
            chooseMode("issue");
            void run(async () => {
              const result = await issueProfileCode(devicePlans());
              setTicket(result);
              props.onIssued(result);
            });
          }}>Pokaż kod połączenia profilu</button>}
          <button type="button" className="scanner-button" disabled={busy} onClick={() => chooseMode("receive")}>
            Mam kod z innego urządzenia
          </button>
          {props.linked && !confirmDisconnect && <button type="button" className="link-button" disabled={busy}
            onClick={() => setConfirmDisconnect(true)}>Odłącz synchronizację na tym urządzeniu</button>}
          {confirmDisconnect && <div>
            <p>Zapisane tutaj plany zostaną na urządzeniu.</p>
            <button type="button" className="scanner-button" disabled={busy} onClick={() => void run(async () => {
              await disconnectProfileDevice();
              props.onDisconnect();
              setConfirmDisconnect(false);
            })}>Odłącz urządzenie</button>
          </div>}
        </>
      )}
      {mode === "issue" && (
        ticket ? (
          <div className="transfer-result">
            {props.qr(ticket.code)}
            <strong>{ticket.code}</strong>
            <span>Ważny do {new Date(ticket.expiresAt).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}</span>
            <p className="transfer-help">Na drugim urządzeniu otwórz Synchronizację planów i wybierz „Mam kod z innego urządzenia”. Kod jest jednorazowy.</p>
          </div>
        ) : busy ? <p role="status">Tworzenie kodu…</p> : null
      )}
      {mode === "receive" && !preview && (
        <form onSubmit={event => { event.preventDefault(); inspect(code); }}>
          {props.linked && <p>To urządzenie przełączy się na profil powiązany z kodem. Zachowa swoje zapisane plany.</p>}
          {scanning
            ? props.scanner(inspect, () => setScanning(false))
            : <button type="button" className="scanner-button" disabled={busy} onClick={() => setScanning(true)}>Zeskanuj kod QR</button>}
          <label className="simple-field">Kod połączenia profilu
            <input value={code} onChange={event => { setCode(event.target.value); setAttemptId(""); }}
              placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={busy} required />
          </label>
          <button className="main-button" disabled={busy || !PROFILE_CODE_PATTERN.test(normalizeProfileCode(code))}>Sprawdź kod</button>
        </form>
      )}
      {mode === "receive" && preview && (
        <form onSubmit={redeem}>
          <p>Plany z połączonego profilu: {preview.sharedCount}. Zapisane na tym urządzeniu: {preview.localCount}.</p>
          {conflicts.length > 0 && <p>W każdym z poniższych planów wybierz profil, którego chcesz używać na połączonych urządzeniach. Postęp zostanie przy obu profilach.</p>}
          {chooser}
          <button className="main-button" disabled={busy || !allChosen}>{busy ? "Łączenie…" : "Połącz profil"}</button>
          <button type="button" className="link-button" disabled={busy} onClick={() => { setPreview(undefined); setError(""); }}>Sprawdź kod ponownie</button>
        </form>
      )}
      {mode && <button type="button" className="link-button" disabled={busy} onClick={() => chooseMode(null)}>Wróć do synchronizacji</button>}
      <button type="button" className="link-button" disabled={busy} onClick={props.onBack}>Zamknij</button>
    </div>
  );
}
