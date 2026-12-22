import { BibleSettings, PlanReadingTools, PortionCheckbox } from "./ReadingTools";
import { editions, bibleEditionKey, bibleLink, countEvent, defaultBibleEdition, readBibleEdition } from "./lib/reading-tools";
import { UxContext, useSwitches, useUx } from "./UxSwitches";
import { GroupAnalytics } from "./GroupAnalytics";
import { AccessChecklist, AdminOverview, Community, MemberRow, type Shortcut } from "./GroupOverview";
import { PlanFinish, ReturnChoices, StageNote } from "./ReadingStages";
import { getRecoveryEstimate } from "./lib/reading-home";
import { refreshMembers, resumeAtGroup } from "./lib/api";
import Account, { ACCOUNT_KEY, useAccount, type readOAuthReturn } from "./Account";
import ProfileSyncSetup from "./ProfileSyncSetup";
import { devicePlans, setPlanHidden, useProfileSync } from "./useProfileSync";
import type { ProfileSnapshot } from "./lib/profile-sync";
import PersonalTempoSettings, { personalTempoSummary } from "./PersonalTempoSettings";
import PlanPause from "./PlanPause";
import { activePause, pausedCalendar, projectPersonalTempo } from "./lib/personal-tempo";
import { readingChapters } from "./lib/reading-parts";
import { groupStartDay, initialRecoveryStart, skippedSegmentIds, type ReadingStartChoice } from "./lib/personal-schedule";
import PlanReplacement from "./PlanReplacement";
import { trackGroupAnalytics, trackPlanOpened, trackSavedReading } from "./lib/analytics";
import { downloadPlanCsv } from "./lib/plan-export";
import Onboarding, { useOnboarding, usePromptOffer } from "./Onboarding";
import ReminderPrompt from "./ReminderPrompt";
import { reminderReadingDay } from "./lib/notifications";
import GroupAccessHint from "./GroupAccessHint";
import { devicePromptAllowed, INSTALL_KEY, parseDevicePreference, postponeDevicePrompt, SETUP_KEY, startOnboarding } from "./lib/onboarding";
import RecoveryPrompt from "./RecoveryPrompt";
import { canStartRecovery } from "./lib/recovery-prompt";
import { isReadingDateComplete, getStandardReadingPortion, parseRecoverySchedule, getRecoveryDay, parseReadChapters, validateDailyRecoveryReading, type RecoveryReading, projectRecoveryPortions, parseChapterMarks, isRecoveryChapterRead, parseRecoveryPortion, type RecoveryPortion, getRecoveryNavigationDays } from "./lib/recovery";
import {
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ApiError,
  clearCredentials,
  clearSession,
  disconnectProfileDevice,
  savePlanList,
  syncProfilePlans,
  createGroup,
  createSessionTransfer,
  ensureInvite,
  forgetPlan,
  getGroup,
  joinGroup,
  includeSkippedReadings,
  loadCredentials,
  loadSavedPlans,
  redeemSessionTransfer,
  rememberPlan,
  removeMember,
  saveCredentials,
  saveSession,
  restoreSession,
  updateProgress,
  updateMemberRole,
  SAVED_PLANS_KEY,
  type SavedPlan,
} from "./lib/api";
import { parsePlanCsv } from "./lib/csv";
import GroupAccessSettings from "./GroupAccessSettings";
import MemberAccessModal from "./MemberAccessModal";
import { BASIC_PLAN_CSV } from "./lib/basic-plan";
import QRCode from "qrcode";
import {
  createJoinLink,
  createSessionTransferLink,
  parseJoinLink,
  parseSessionTransfer,
  readJoinFromHash,
  readSessionTransferFromHash,
} from "./lib/invite";
import {
  isIosSafariBrowser,
  isMobileDevice,
  isStandaloneApp,
} from "./lib/install";
import {
  clearCachedGroup,
  loadCachedGroup,
  saveCachedGroup,
} from "./lib/plan-cache";
import QrScanner from "qr-scanner";
import NotificationSettings from "./NotificationSettings";
import { reminderDeviceId } from "./lib/push-client";
import { notificationSettings } from "./lib/api";
import {
  calculateProgressPercent,
  firstGroupReadingDate,
  formatMemberPace,
  formatProgressPercent,
  getMemberMetrics,
  getNextDay,
  getPaceTone,
} from "./lib/metrics";
import { cleanPersonName, normalizePersonName } from "./lib/name";
import { createOptimisticProgressQueue } from "./lib/optimistic-progress";
import { buildSchedule, formatPolishDate, todayIso } from "./lib/schedule";
import { getDailyReadingDay, getReadingHomeSummary, getReadingWeekSummary } from "./lib/reading-home";
import type {
  Credentials,
  Frequency,
  FrequencyKind,
  Group,
  JoinInvite,
  Member,
  PlanDay,
} from "./types";

type Tab = "today" | "plan" | "group" | "settings";
const tabSlugs: Record<Tab, string> = {
  today: "czytaj",
  plan: "plan",
  group: "grupa",
  settings: "ustawienia",
};

function readTab(): Tab {
  const slug = new URLSearchParams(window.location.search).get("tab");
  return (Object.keys(tabSlugs) as Tab[]).find(tab => tabSlugs[tab] === slug) ?? "today";
}

function writeTab(tab: Tab, mode: "pushState" | "replaceState") {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tabSlugs[tab]);
  if (url.href !== window.location.href) window.history[mode](window.history.state, "", url);
}

type SettingsEntryPage = "overview" | "access";
type Theme = "light" | "dark";
type IconName =
  | "book"
  | "today"
  | "plan"
  | "group"
  | "settings"
  | "check"
  | "plus"
  | "close"
  | "copy"
  | "trash"
  | "logout"
  | "moon"
  | "sun"
  | "left"
  | "right"
  | "down"
  | "double-left"
  | "double-right"
  | "install"
  | "bell"
  | "devices"
  | "shield"
  | "share"
  | "refresh";

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5z" />
        <path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H13v16h4.5a2.5 2.5 0 0 1 2.5 2.5z" />
      </>
    ),
    today: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M8 3v4M16 3v4M3 10h18" />
      </>
    ),
    plan: (
      <>
        <path d="M8 6h13M8 12h13M8 18h13" />
        <path d="M3 6h.01M3 12h.01M3 18h.01" />
      </>
    ),
    group: (
      <>
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1V21H9.6v-.09A1.7 1.7 0 0 0 8.5 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1-.4H3V9.6h.09A1.7 1.7 0 0 0 4.6 8.5a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1V3h4v.09A1.7 1.7 0 0 0 15.5 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.12.37.34.71.6 1 .26.28.62.4 1 .4h.09v4H21a1.7 1.7 0 0 0-1.6.6Z" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    plus: <path d="M12 5v14M5 12h14" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    copy: (
      <>
        <rect x="9" y="9" width="12" height="12" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </>
    ),
    trash: (
      <>
        <path d="M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6" />
        <path d="M10 11v6M14 11v6" />
      </>
    ),
    logout: (
      <>
        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
        <path d="m16 17 5-5-5-5M21 12H9" />
      </>
    ),
    moon: <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" />,
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
      </>
    ),
    left: <path d="m15 18-6-6 6-6" />,
    right: <path d="m9 18 6-6-6-6" />,
    down: <path d="m6 9 6 6 6-6" />,
    "double-left": <path d="m11 17-5-5 5-5m7 10-5-5 5-5" />,
    "double-right": <path d="m6 17 5-5-5-5m7 10 5-5-5-5" />,
    install: (
      <>
        <path d="M12 3v12M7 10l5 5 5-5" />
        <path d="M5 21h14a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2" />
      </>
    ),
    bell: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" />,
    devices: <path d="M11 16H3V5h15v3M6 20h5m5-9h5v9h-5z" />,
    shield: <path d="M12 21s7-3 7-9V6l-7-3-7 3v6c0 6 7 9 7 9Zm-3-9 2 2 4-4" />,
    share: (
      <>
        <path d="M12 3v12M8 7l4-4 4 4" />
        <path d="M5 10H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1" />
      </>
    ),
    refresh: (
      <>
        <path d="M20 11a8 8 0 0 0-14.7-4L4 9" />
        <path d="M4 4v5h5M4 13a8 8 0 0 0 14.7 4L20 15" />
        <path d="M20 20v-5h-5" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

function QrCode({ value, label }: { value: string; label: string }) {
  const [source, setSource] = useState("");

  useEffect(() => {
    let cancelled = false;
    setSource("");
    QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 220,
    })
      .then((nextSource) => {
        if (!cancelled) setSource(nextSource);
      })
      .catch(() => {
        if (!cancelled) setSource("");
      });
    return () => {
      cancelled = true;
    };
  }, [value]);

  if (!source) {
    return <div className="qr-code-placeholder">Tworzenie kodu QR…</div>;
  }

  return <img className="qr-code" src={source} alt={label} />;
}

export default function SimpleApp({ callback }: { callback?: ReturnType<typeof readOAuthReturn> }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("plan-czytania-biblii-theme");
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  });
  const [joinInvite, setJoinInvite] = useState<JoinInvite | null>(() =>
    readJoinFromHash(),
  );
  const [transferCode, setTransferCode] = useState<string | null>(() =>
    readSessionTransferFromHash(),
  );
  const [transferPurpose, setTransferPurpose] = useState<"recovery" | "pairing">(() => /^#restore=/i.test(window.location.hash) ? "recovery" : "pairing");
  const [savedPlans, setSavedPlans] = useState(loadSavedPlans);
  const [profileScreen, setProfileScreen] = useState<false | "start" | "settings">(false);
  const [settingsEntry, setSettingsEntry] = useState<SettingsEntryPage | null>(null);
  const clearSettingsEntry = useCallback(() => setSettingsEntry(null), []);
  const profileSync = useProfileSync(savedPlans, Boolean(profileScreen), setSavedPlans);
  const [credentials, setCredentials] = useState<Credentials | null>(() => {
    const reminderPlan = new URLSearchParams(window.location.search).get("reading");
    const saved = !joinInvite && !transferCode &&
      savedPlans.find(plan => plan.credentials.groupId === reminderPlan);
    return saved ? saved.credentials : loadCredentials();
  });
  const activeCredentials = useRef(credentials);
  const [initialCachedGroup] = useState(() =>
    credentials ? loadCachedGroup(credentials.groupId) : null,
  );
  const [group, setGroup] = useState<Group | null>(
    () => initialCachedGroup?.group ?? null,
  );
  const [cachedAt, setCachedAt] = useState<string | null>(
    () => initialCachedGroup?.savedAt ?? null,
  );
  const [loading, setLoading] = useState(() => !initialCachedGroup);
  const [refreshing, setRefreshing] = useState(false);
  const [groupVerified, setGroupVerified] = useState(false);
  const [error, setError] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const [accessView, setAccessView] = useState<"recover" | "transfer" | "admin" | null>(null);
  const [planEntry, setPlanEntry] = useState<"join" | "create" | null>(null);
  const [retry, setRetry] = useState(0);
  const sessionWrite = useRef<Promise<void>>(Promise.resolve());
  const skipSessionRestore = useRef(false);
  const groupWriteVersion = useRef(0);
  const latestGroup = useRef<Group | null>(initialCachedGroup?.group ?? null);

  useEffect(() => {
    function readAccessLink() {
      setTransferCode(readSessionTransferFromHash());
      setTransferPurpose(/^#restore=/i.test(window.location.hash) ? "recovery" : "pairing");
      setJoinInvite(readJoinFromHash());
      setPlanEntry(null);
      setAccessView(null);
      setProfileScreen(false);
      setSettingsEntry(null);
    }
    window.addEventListener("hashchange", readAccessLink);
    const syncSavedPlans = (event: StorageEvent) => {
      if (event.key === SAVED_PLANS_KEY || event.key === null) setSavedPlans(loadSavedPlans());
    };
    window.addEventListener("storage", syncSavedPlans);
    return () => {
      window.removeEventListener("hashchange", readAccessLink);
      window.removeEventListener("storage", syncSavedPlans);
    };
  }, []);

  const setGroupAndCache = useCallback((nextGroup: Group) => {
    if (latestGroup.current?.id === nextGroup.id &&
        (latestGroup.current.planVersion ?? 0) > (nextGroup.planVersion ?? 0)) return;
    latestGroup.current = nextGroup;
    setGroup(nextGroup);
    setCachedAt(saveCachedGroup(nextGroup));
  }, []);

  const commitGroup = useCallback((nextGroup: Group) => {
    const active = activeCredentials.current;
    if (active?.groupId !== nextGroup.id || active.memberId !== credentials?.memberId) return;
    groupWriteVersion.current++;
    setGroupAndCache(nextGroup);
  }, [credentials?.memberId, setGroupAndCache]);

  const saveActiveCredentials = useCallback((next: Credentials, name?: string) => {
    saveCredentials(next);
    activeCredentials.current = next;
    setCredentials(next);
    setSavedPlans(rememberPlan(next, name));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("plan-czytania-biblii-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!credentials) {
      if (skipSessionRestore.current) {
        skipSessionRestore.current = false;
        setLoading(false);
        return;
      }
      if (joinInvite) {
        setLoading(false);
        return;
      }
      let cancelled = false;
      setLoading(true);
      setError("");
      setSyncMessage("");
      setRefreshing(true);
      restoreSession()
        .then((session) => {
          if (cancelled || !session || activeCredentials.current) return;
          saveActiveCredentials(session.credentials, session.group.name);
          setGroupAndCache(session.group);
          setGroupVerified(true);
        })
        .catch(() => {
          if (!cancelled) {
            setError("Nie udało się sprawdzić zapisanej sesji.");
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoading(false);
            setRefreshing(false);
          }
        });
      return () => {
        cancelled = true;
      };
    }
    if (joinInvite && credentials.groupId !== joinInvite.groupId) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    const hasVisibleGroup = Boolean(group);
    const readWriteVersion = groupWriteVersion.current;
    if (!hasVisibleGroup) setLoading(true);
    setRefreshing(true);
    setError("");
    setSyncMessage("");
    const request = sessionWrite.current.then(() =>
      cancelled ? null : saveSession(credentials),
    );
    sessionWrite.current = request.then(() => undefined, () => undefined);
    request
      .then((session) => {
        if (cancelled || !session || activeCredentials.current !== credentials) return;
        saveActiveCredentials(session.credentials, session.group.name);
        const current = latestGroup.current;
        const freshGroup = groupWriteVersion.current !== readWriteVersion && current?.id === session.group.id
          ? { ...session.group, chapterProgress: { ...session.group.chapterProgress, [credentials.memberId]: current.chapterProgress?.[credentials.memberId] ?? {} }, progress: { ...session.group.progress, [credentials.memberId]: current.progress[credentials.memberId] ?? {} } }
          : session.group;
        setGroupAndCache(freshGroup);
        setGroupVerified(true);
        if (joinInvite) {
          setJoinInvite(null);
          clearAccessLink();
        }
      })
      .catch((caught: unknown) => {
        if (cancelled || activeCredentials.current !== credentials) return;
        if (caught instanceof ApiError && [401, 403, 404].includes(caught.status)) {
          clearCachedGroup(credentials.groupId);
          latestGroup.current = null;
          setGroup(null);
          setCachedAt(null);
        } else if (hasVisibleGroup) {
          const lastSync = cachedAt
            ? ` Ostatnia synchronizacja: ${formatCacheTime(cachedAt)}.`
            : "";
          setSyncMessage(
            `Brak połączenia. Pokazuję ostatnio zapisane dane planu.${lastSync}`,
          );
        }
        setError(sessionError(caught));
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    credentials?.groupId,
    credentials?.memberId,
    credentials?.token,
    joinInvite?.groupId,
    retry,
    setGroupAndCache,
    saveActiveCredentials,
  ]);

  useEffect(() => {
    if (!profileSync.linked || !credentials || !groupVerified || refreshing) return;
    const shared = savedPlans.find(plan => plan.credentials.groupId === credentials.groupId &&
      plan.credentials.memberId === credentials.memberId)?.credentials.inviteToken;
    if (shared && shared !== credentials.inviteToken) {
      saveActiveCredentials({ ...credentials, inviteToken: shared }, group?.name);
    }
  }, [profileSync.linked, credentials, savedPlans, groupVerified, refreshing, group?.name, saveActiveCredentials]);

  function clearAccessLink(clearReading = false) {
    const url = new URL(window.location.href);
    url.hash = "";
    if (clearReading && url.searchParams.has("reading")) {
      url.searchParams.delete("reading");
      url.searchParams.delete("day");
    }
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }

  function dismissAccess(clearReading = false, nextTab: Tab = "today") {
    setAccessView(null);
    setPlanEntry(null);
    setJoinInvite(null);
    setTransferCode(null);
    clearAccessLink(clearReading);
    if (readTab() !== nextTab) writeTab(nextTab, "replaceState");
  }

  function enter(groupData: Group, nextCredentials: Credentials, isNew = false) {
    setSettingsEntry(null);
    setPlanHidden(nextCredentials.groupId, false);
    const previous = activeCredentials.current;
    if (previous && previous.groupId !== nextCredentials.groupId) {
      rememberPlan(previous, latestGroup.current?.name);
    }
    if (isNew) startOnboarding(nextCredentials);
    saveActiveCredentials(nextCredentials, groupData.name);
    setGroupAndCache(groupData);
    setGroupVerified(true);
    setLoading(false);
    setSyncMessage("");
    dismissAccess(true);
    window.scrollTo(0, 0);
  }

  function openSavedPlan(plan: SavedPlan, settingsPage: SettingsEntryPage | null = null) {
    setSettingsEntry(settingsPage);
    const next = plan.credentials;
    const previous = activeCredentials.current;
    if (previous && previous.groupId !== next.groupId) {
      rememberPlan(previous, latestGroup.current?.name);
    }
    const cached = loadCachedGroup(next.groupId);
    latestGroup.current = cached?.group ?? null;
    setGroup(latestGroup.current);
    setCachedAt(cached?.savedAt ?? null);
    setGroupVerified(false);
    setLoading(!cached);
    setSyncMessage("");
    setError("");
    saveActiveCredentials(next, plan.name);
    dismissAccess(true, settingsPage ? "settings" : "today");
    window.scrollTo(0, 0);
  }

  async function disconnectPlan(disableReminder: boolean) {
    const current = activeCredentials.current;
    if (!current) return;
    activeCredentials.current = null;
    setLoading(true);
    setPlanHidden(current.groupId, true);
    const remaining = forgetPlan(current.groupId);
    setSavedPlans(remaining);
    clearCachedGroup(current.groupId);
    const clear = sessionWrite.current.then(() => clearSession()).catch(() => undefined);
    sessionWrite.current = clear;
    const disable = disableReminder
      ? notificationSettings(current, reminderDeviceId(), "disable").catch(() => undefined)
      : Promise.resolve();
    await Promise.all([clear, disable]);
    if (activeCredentials.current) return;
    clearCredentials();
    if (remaining[0]) {
      openSavedPlan(remaining[0]);
    } else {
      skipSessionRestore.current = true;
      latestGroup.current = null;
      setCredentials(null);
      setGroup(null);
      setCachedAt(null);
      setRefreshing(false);
      setError("");
      setSyncMessage("");
    }
  }

  const changeCredentials = useCallback((next: Credentials) => {
    const active = activeCredentials.current;
    if (active?.groupId !== next.groupId || active.memberId !== next.memberId) return;
    saveActiveCredentials(next);
  }, [saveActiveCredentials]);

  function finishProfileSync(snapshot: ProfileSnapshot, useShared: string[], paired: boolean) {
    const plans = paired ? profileSync.connect(snapshot, useShared) : profileSync.apply(snapshot, useShared);
    const current = activeCredentials.current;
    const activePlan = current && plans.find(plan => plan.credentials.groupId === current.groupId);
    setProfileScreen(false);
    if (activePlan && activePlan.credentials.memberId !== current?.memberId) {
      openSavedPlan(activePlan);
    } else if (!current && plans[0]) {
      openSavedPlan(plans[0]);
    }
  }

  function login(snapshot: ProfileSnapshot) {
    for (const plan of snapshot.plans) setPlanHidden(plan.credentials.groupId, false);
    const plans = profileSync.connect(snapshot);
    if (snapshot.conflicts.length) {
      setProfileScreen("start");
    } else if (!joinInvite && !activeCredentials.current && plans[0]) {
      openSavedPlan(plans[0]);
    }
  }

  async function logout(force: boolean) {
    const local = devicePlans();
    if (!force) {
      const snapshot = await syncProfilePlans(local);
      if (local.some(plan => !snapshot.plans.some(({ credentials }) =>
        credentials.groupId === plan.groupId && credentials.memberId === plan.memberId))) {
        throw new ApiError("Nie wszystkie plany są na koncie. Sprawdź dostęp i wybierz profile w synchronizacji planów.", 409);
      }
    }
    await sessionWrite.current;
    await clearSession();
    await disconnectProfileDevice();
    profileSync.disconnect();
    for (const plan of local) clearCachedGroup(plan.groupId);
    clearCredentials();
    savePlanList([]);
    localStorage.removeItem(ACCOUNT_KEY);
    window.location.replace("/");
  }

  const canResumeInvite = Boolean(
    joinInvite && credentials?.groupId === joinInvite.groupId,
  );

  const savedInvite = joinInvite && savedPlans.find(plan => plan.credentials.groupId === joinInvite.groupId);
  const currentName = group?.members?.find(member => member.id === credentials?.memberId)?.name;
  const planPickerProps = {
    plans: savedPlans, groupId: credentials?.groupId, groupName: group?.name,
    onSelect: openSavedPlan, onJoin: () => setPlanEntry("join"), onCreate: () => setPlanEntry("create"),
    onOpen: profileSync.refresh,
  };
  const planPicker = (credentials || savedPlans.length > 0) && (
    <PlanPicker {...planPickerProps} onProfileSync={() => setProfileScreen("start")} />
  );

  let content: React.ReactNode;

  if (profileScreen) {
    content = (
      <main className="setup-page">
        <div className="setup-box join-box">
          <div className="setup-top"><Brand /><ThemeToggle theme={theme} onChange={setTheme} /></div>
          <ProfileSyncSetup
            linked={profileSync.linked}
            canIssue={Boolean(credentials || savedPlans.length)}
            refreshError={profileSync.error}
            conflicts={profileSync.conflicts}
            onIssued={profileSync.connect}
            onPaired={snapshot => finishProfileSync(snapshot, snapshot.plans.map(plan => plan.credentials.groupId), true)}
            onResolved={(snapshot, useShared) => finishProfileSync(snapshot, useShared, false)}
            onDisconnect={profileSync.disconnect}
            onBack={() => {
              setSettingsEntry(profileScreen === "settings" ? "access" : null);
              setProfileScreen(false);
            }}
            qr={code => <QrCode value={code} label="Kod QR do synchronizacji planów" />}
            scanner={(onScan, close) => <TransferQrScanner onScan={onScan} onClose={close} />}
          />
        </div>
      </main>
    );
  } else if (accessView === "recover") {
    content = <RecoverAccessSetup onBack={() => setAccessView(null)}
      onAdminCode={() => setAccessView("admin")}
      onTransfer={() => setAccessView("transfer")} theme={theme} onThemeChange={setTheme} />;
  } else if (accessView === "transfer" || accessView === "admin") {
    content = <TransferSetup onRecovered={enter} onBack={() => setAccessView(null)}
      purpose={accessView === "admin" ? "recovery" : "pairing"}
      theme={theme} onThemeChange={setTheme} />;
  } else if (joinInvite && !canResumeInvite) {
    content = (
      <JoinSetup
        key={joinInvite.groupId + ":" + joinInvite.inviteToken}
        invite={joinInvite}
        currentName={currentName}
        hasCurrentPlan={Boolean(credentials)}
        savedPlan={savedInvite || undefined}
        onOpenSaved={openSavedPlan}
        onJoined={(group, credentials) => enter(group, credentials, true)}
        onRecover={() => setAccessView("recover")}
        onTransfer={() => setAccessView("transfer")}
        onBack={() => dismissAccess()}
        theme={theme}
        onThemeChange={setTheme}
      />
    );
  } else if (transferCode) {
    content = (
      <TransferSetup
        key={`${transferPurpose}:${transferCode}`}
        initialCode={transferCode}
        purpose={transferPurpose}
        autoRedeem={transferPurpose === "pairing" && !credentials}
        hasCurrentProfile={Boolean(credentials)}
        onRecovered={enter}
        onBack={() => dismissAccess()}
        theme={theme}
        onThemeChange={setTheme}
      />
    );
  } else if (planEntry === "join") {
    content = <JoinEntrySetup onJoinInvite={invite => { setPlanEntry(null); setJoinInvite(invite); }}
      onBack={() => dismissAccess()} backLabel={credentials ? "Wróć do planu" : "Wróć do wyboru"} theme={theme} onThemeChange={setTheme} />;
  } else if (loading && planEntry !== "create") {
    content = <div className="simple-loader">Wczytywanie…</div>;
  } else if (!credentials || planEntry === "create") {
    content = (
      <Setup
        key={planEntry === "create" ? "create-plan" : "setup"}
        onCreated={(group, credentials) => enter(group, credentials, true)}
        onRecovered={enter}
        onJoinInvite={setJoinInvite}
        onProfileSync={() => setProfileScreen("start")}
        planPicker={planPicker}
        onCancel={planEntry === "create" ? () => dismissAccess() : undefined}
        initialOwnerName={currentName}
        error={planEntry === "create" ? "" : error}
        theme={theme}
        onThemeChange={setTheme}
      />
    );
  } else if (group) {
    const otherPlans = savedPlans.filter(plan => plan.credentials.groupId !== group.id);
    const selectFromSettings = (plan: SavedPlan) => openSavedPlan(plan, "overview");
    content = (
      <Dashboard
        key={`${credentials.groupId}:${credentials.memberId}:${credentials.token}`}
        credentials={credentials}
        group={group}
        setGroup={commitGroup}
        onCredentialsChange={changeCredentials}
        theme={theme}
        onThemeChange={setTheme}
        promptReady={groupVerified && !refreshing && !syncMessage}
        refreshing={refreshing}
        syncMessage={syncMessage}
        onRefresh={() => setRetry((current) => current + 1)}
        planPicker={<PlanPicker {...planPickerProps} onSelect={selectFromSettings} settingsRow />}
        onProfileSync={() => setProfileScreen("settings")}
        profileLinked={profileSync.linked}
        onPlanEntry={setPlanEntry}
        initialSettingsPage={settingsEntry}
        onSettingsEntry={clearSettingsEntry}
        settingsPlanName={<PlanSwitcher name={group.name} plans={otherPlans} onSelect={selectFromSettings} onOpen={profileSync.refresh} />}
        readingTitle={<ReadingPlanTitle name={group.name} plans={otherPlans} onSelect={openSavedPlan} onOpen={profileSync.refresh} />}
        onLeave={() => void disconnectPlan(true)}
      />
    );
  } else {
    content = (
      <SessionRecovery
        error={error}
        onRecover={() => setAccessView("recover")}
        onTransfer={() => setAccessView("transfer")}
        onRetry={() => setRetry((current) => current + 1)}
        planPicker={planPicker}
        onReset={() => void disconnectPlan(false)}
        theme={theme}
        onThemeChange={setTheme}
      />
    );
  }

  return (
    <Onboarding credentials={credentials} group={group} ready={groupVerified && !refreshing && !syncMessage}>
      <Account callback={callback} invite={joinInvite} linked={profileSync.linked} syncError={profileSync.error}
        onLogin={login} onLogout={logout}>
        <InstallApp />
        <ReminderPrompt key={credentials ? `${credentials.groupId}:${credentials.memberId}` : ""} credentials={credentials} />
        {content}
      </Account>
    </Onboarding>
  );
}

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const INSTALL_PROMPT_DISMISSED_KEY = "plan-czytania-install-prompt-dismissed";

function InstallApp() {
  const queue = useOnboarding();
  const [preference, setPreference] = useState(() => parseDevicePreference(localStorage.getItem(INSTALL_KEY)));
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(
    null,
  );
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [dismissed] = useState(
    () => localStorage.getItem(INSTALL_PROMPT_DISMISSED_KEY) === "true",
  );
  const [installed, setInstalled] = useState(() =>
    isStandaloneApp(
      window.matchMedia("(display-mode: standalone)").matches,
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
    ),
  );
  const iosSafari = isIosSafariBrowser(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints,
  );
  const mobileDevice = isMobileDevice(
    navigator.userAgent,
    navigator.platform,
    navigator.maxTouchPoints,
  );

  useEffect(() => {
    function rememberPrompt(event: Event) {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    }

    function markInstalled() {
      setInstalled(true);
      setPromptEvent(null);
      setInstructionsOpen(false);
    }

    window.addEventListener("beforeinstallprompt", rememberPrompt);
    window.addEventListener("appinstalled", markInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", rememberPrompt);
      window.removeEventListener("appinstalled", markInstalled);
    };
  }, []);

  const canInstall = !installed && mobileDevice && Boolean(promptEvent || iosSafari);
  useEffect(() => { queue.setInstallAvailable(canInstall); }, [canInstall, queue.setInstallAvailable]);
  const candidate = canInstall && queue.ready && queue.completed && !dismissed && devicePromptAllowed(preference);
  const showCard = usePromptOffer("install", candidate);

  function dismiss() {
    const next = postponeDevicePrompt(preference);
    localStorage.setItem(INSTALL_KEY, JSON.stringify(next));
    localStorage.removeItem(SETUP_KEY);
    setPreference(next); setInstructionsOpen(false); queue.finish("install");
  }

  async function install() {
    localStorage.setItem(SETUP_KEY, "true");
    if (!promptEvent) {
      setInstructionsOpen(true);
      return;
    }

    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    setPromptEvent(null);
    if (choice.outcome === "accepted") { setInstalled(true); queue.finish("install"); }
    else dismiss();
  }

  useEffect(() => {
    function requested() { if (canInstall) void install(); }
    window.addEventListener("reading-install-request", requested);
    return () => window.removeEventListener("reading-install-request", requested);
  }, [canInstall, promptEvent]);
  useEffect(() => { if (installed) queue.finish("install"); }, [installed, queue.finish]);
  if (!canInstall && !instructionsOpen) return null;

  return (
    <>
      {showCard && candidate && <aside className="install-app-card" aria-labelledby="install-card-title">
        <button
          type="button"
          className="install-card-close"
          onClick={dismiss}
          aria-label="Zamknij propozycję instalacji"
        >
          <Icon name="close" size={18} />
        </button>
        <span className="install-card-icon">
          <Icon name="install" size={24} />
        </span>
        <div className="install-card-content">
          <h2 id="install-card-title">Dodaj aplikację do ekranu głównego</h2>
          <p>Jutro wrócisz do czytania jednym dotknięciem.</p>
          <button
            type="button"
            className="main-button"
            onClick={() => void install()}
          >
            <Icon name="install" size={18} />
            {iosSafari ? "Pokaż jak" : "Dodaj aplikację"}
          </button>
          <button type="button" className="link-button" onClick={dismiss}>Nie teraz</button>
        </div>
      </aside>}

      {instructionsOpen && (
        <div
          className="simple-modal-bg"
          onMouseDown={() => setInstructionsOpen(false)}
        >
          <section
            className="simple-modal install-instructions"
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-instructions-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <button
              className="icon-button"
              onClick={() => setInstructionsOpen(false)}
              aria-label="Zamknij"
            >
              <Icon name="close" />
            </button>
            <h2 id="install-instructions-title">Zainstaluj na iPhonie</h2>
            <ol className="install-steps">
              <li>
                <span>1</span>
                <p>
                  W Safari stuknij <strong>Udostępnij</strong>{" "}
                  <span className="inline-share-icon">
                    <Icon name="share" size={18} />
                  </span>
                </p>
              </li>
              <li>
                <span>2</span>
                <p>
                  Przewiń listę i wybierz{" "}
                  <strong>Dodaj do ekranu początkowego</strong>.
                </p>
              </li>
              <li>
                <span>3</span>
                <p>Włącz opcję <strong>Otwórz jako aplikację webową</strong>.</p>
              </li>
              <li>
                <span>4</span>
                <p>Stuknij <strong>Dodaj</strong> w prawym górnym rogu.</p>
              </li>
            </ol>
            <button
              type="button"
              className="main-button"
              onClick={() => {
                const next = { ...preference, until: Date.now() + 7 * 86400000 };
                localStorage.setItem(INSTALL_KEY, JSON.stringify(next));
                setPreference(next); setInstructionsOpen(false); queue.finish("install");
              }}
            >
              Gotowe
            </button>
          </section>
        </div>
      )}
    </>
  );
}

type PlanSwitcherProps = {
  name: string;
  plans: SavedPlan[];
  onSelect: (plan: SavedPlan) => void;
  onOpen: () => void;
};

export function ReadingPlanTitle(props: PlanSwitcherProps) {
  return props.plans.length ? <PlanSwitcher {...props} heading /> : <PageTitle title={props.name} />;
}

function PlanSwitcher({ name, plans, onSelect, onOpen, heading = false }: PlanSwitcherProps & { heading?: boolean }) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (!title.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  if (!plans.length) return <strong>{name}</strong>;
  const Title = heading ? "h1" : "strong";
  return (
    <div className={heading ? "page-title reading-plan-title" : "settings-plan-switcher"} ref={title}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }}>
      <Title>
        <button type="button" className="reading-plan-trigger" ref={trigger}
          aria-expanded={open} aria-controls={open ? listId : undefined} aria-description="Zmień plan"
          onClick={() => {
            if (!open) onOpen();
            setOpen(!open);
          }}>
          {name}<Icon name="down" size={16} />
        </button>
      </Title>
      {open && (
        <ul className="reading-plan-options" id={listId} aria-label="Inne plany">
          {plans.map(plan => (
            <li key={plan.credentials.groupId}>
              <button type="button" onClick={() => { setOpen(false); onSelect(plan); }}>
                {plan.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PlanPicker({ plans, groupId, groupName, onSelect, onJoin, onCreate, onOpen, onProfileSync, settingsRow }: {
  plans: SavedPlan[];
  groupId?: string;
  groupName?: string;
  onSelect: (plan: SavedPlan) => void;
  onJoin: () => void;
  onCreate: () => void;
  onOpen: () => void;
  onProfileSync?: () => void;
  settingsRow?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const currentLabel = groupName ?? plans.find(plan => plan.credentials.groupId === groupId)?.name ?? "Zapisany plan";
  function open() {
    dialog.current?.showModal();
    onOpen();
  }
  return (
    <div className="plan-picker">
      {settingsRow ? <SettingsRow label="Moje plany" note="Przełącz plan, utwórz nowy lub dołącz do grupy" icon="plan"
        dialog onClick={open} /> : <button type="button" className="plan-picker-trigger" aria-haspopup="dialog" onClick={open}>
        <Icon name="plan" size={17} /> Moje plany
      </button>}
      <dialog ref={dialog} className="plan-picker-dialog" aria-labelledby="plan-picker-title">
        <header>
          <h2 id="plan-picker-title">Moje plany</h2>
          <button type="button" className="icon-button" aria-label="Zamknij"
            onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </header>
        <ul className="plan-picker-list">
          {groupId && <li className="plan-picker-current" aria-current="true">
            <strong>{currentLabel}</strong>
            <span>Aktualny plan</span>
          </li>}
          {plans.filter(plan => plan.credentials.groupId !== groupId).map(plan => (
            <li key={plan.credentials.groupId}>
              <button type="button" onClick={() => { dialog.current?.close(); onSelect(plan); }}>
                <strong>{plan.name}</strong>
                <Icon name="right" size={18} />
              </button>
            </li>
          ))}
        </ul>
        <div className="plan-picker-actions">
          <button type="button" className="main-button" onClick={() => { dialog.current?.close(); onCreate(); }}>
            <Icon name="plus" size={18} /> Utwórz plan
          </button>
          <button type="button" className="scanner-button" onClick={() => { dialog.current?.close(); onJoin(); }}>
            Dołącz do kolejnego planu
          </button>
          {onProfileSync && <button type="button" className="link-button" onClick={() => { dialog.current?.close(); onProfileSync(); }}>
            Synchronizacja planów
          </button>}
        </div>
      </dialog>
    </div>
  );
}

function SessionRecovery({
  error,
  planPicker,
  onRecover,
  onTransfer,
  onRetry,
  onReset,
  theme,
  onThemeChange,
}: {
  error: string;
  planPicker: ReactNode;
  onRecover: () => void;
  onTransfer: () => void;
  onRetry: () => void;
  onReset: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  return (
    <main className="setup-page">
      <div className="setup-box join-box session-recovery">
        <div className="setup-top">
          <Brand />
          <ThemeToggle theme={theme} onChange={onThemeChange} />
        </div>
        <h1>Nie mogę wczytać planu</h1>
        <div className="simple-alert">
          {error || "Wystąpił chwilowy problem z połączeniem."}
        </div>
        <p>
          Zapisane połączenie z planem zostało zachowane. Spróbuj ponownie za
          chwilę.
        </p>
        <div className="session-recovery-actions">
          {planPicker}
          <button className="main-button" onClick={onRetry}>
            Spróbuj ponownie
          </button>
          <button className="link-button" onClick={onReset}>
            Wyczyść zapisane połączenie
          </button>
          <button className="link-button" onClick={onRecover}>Odzyskaj mój dostęp</button>
          <button className="link-button" onClick={onTransfer}>Połącz z działającym urządzeniem</button>
        </div>
      </div>
    </main>
  );
}

function sessionError(caught: unknown) {
  if (caught instanceof ApiError && caught.status === 404) {
    return "Nie znaleziono planu na serwerze. Zapisane połączenie nie zostało usunięte.";
  }
  if (caught instanceof ApiError && [401, 403].includes(caught.status)) {
    return "To zapisane połączenie nie ma już dostępu do tego planu.";
  }
  if (caught instanceof Error && caught.message === "Brak dostępu.") {
    return "To zapisane połączenie nie ma już dostępu do tego planu.";
  }
  return "Nie udało się otworzyć planu. Zapisane połączenie nie zostało usunięte.";
}

function formatCacheTime(value: string) {
  return new Intl.DateTimeFormat("pl-PL", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function useLocalToday() {
  const [today, setToday] = useState(todayIso);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refreshDate() {
      clearTimeout(timer);
      setToday(todayIso());
      const now = new Date();
      const midnight = new Date(now);
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refreshDate, midnight.getTime() - now.getTime() + 50);
    }
    refreshDate();
    window.addEventListener("focus", refreshDate);
    document.addEventListener("visibilitychange", refreshDate);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refreshDate);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, []);
  return today;
}

function JoinSetup({
  invite,
  currentName,
  hasCurrentPlan,
  savedPlan,
  onOpenSaved,
  onJoined,
  onRecover,
  onTransfer,
  onBack,
  theme,
  onThemeChange,
}: {
  invite: JoinInvite;
  currentName?: string;
  hasCurrentPlan: boolean;
  savedPlan?: SavedPlan;
  onOpenSaved: (plan: SavedPlan) => void;
  onJoined: (group: Group, credentials: Credentials) => void;
  onRecover: () => void;
  onTransfer: () => void;
  onBack: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const account = useAccount();
  const [name, setName] = useState(currentName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const [readingStart, setReadingStart] = useState<ReadingStartChoice>("beginning");
  const [invitedGroup, setInvitedGroup] = useState<Group | null>(null);
  useEffect(() => {
    if (savedPlan) return;
    let cancelled = false;
    getGroup(invite.groupId).then((value) => { if (!cancelled) setInvitedGroup(value); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [invite.groupId, Boolean(savedPlan)]);
  const today = useLocalToday();
  const firstDate = invitedGroup && firstGroupReadingDate(invitedGroup);
  const nextDay = invitedGroup && groupStartDay(invitedGroup, today);
  const expiredChoice = readingStart === "group" && !nextDay;
  const matchingName = invitedGroup?.members.some((member) =>
    normalizePersonName(member.name) === normalizePersonName(name),
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cleanName = cleanPersonName(name);
    if (!cleanName || expiredChoice) return;
    setBusy(true);
    setError("");
    try {
      const result = await joinGroup(invite, cleanName, readingStart);
      onJoined(result.group, result.credentials);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Nie udało się dołączyć do planu. Spróbuj ponownie.");
    } finally {
      setBusy(false);
    }
  }

  if (savedPlan) return (
    <main className="setup-page">
      <div className="setup-box join-box">
        <div className="setup-top">
          <Brand />
          <ThemeToggle theme={theme} onChange={onThemeChange} />
        </div>
        <h1>{savedPlan.name}</h1>
        <p className="setup-description">Masz już zapisany dostęp do tego planu na tym urządzeniu.</p>
        <button className="main-button" onClick={() => onOpenSaved(savedPlan)}>Otwórz plan</button>
        <button className="link-button" onClick={onBack}>Wróć do planu</button>
      </div>
    </main>
  );

  return (
    <main className="setup-page">
      <div className="setup-box join-box">
        <div className="setup-top">
          <Brand />
          <ThemeToggle theme={theme} onChange={onThemeChange} />
        </div>
        <h1>Dołącz do planu</h1>
        <div className="account-entry">
          {!account.method && <span>Możesz dołączyć bez konta.</span>}
          <button type="button" className="link-button" disabled={busy} onClick={account.open}>
            {account.method ? "Moje konto" : "Zaloguj się lub załóż konto"}
          </button>
        </div>
        {invitedGroup && firstDate && <section className="join-plan-summary" aria-label="Plan z zaproszenia">
          <strong>{invitedGroup.name}</strong><span>{formatFrequency(invitedGroup.frequency)}</span>
          <p>{firstDate < today ? "Pierwsze czytanie" : "Zaczynamy"} <time dateTime={firstDate}>{formatPolishDate(firstDate, "shortYear")}</time>.</p>
        </section>}
        {import.meta.env.VITE_UX_DEV && <p className="setup-description">Grupa zobaczy Twój dzienny status i procent planu. Administrator widzi również szczegóły postępu.</p>}
        <p className="setup-description">
          {hasCurrentPlan
            ? "Nowy plan znajdziesz w Ustawieniach, w sekcji Moje plany. Każdy plan ma osobny postęp."
            : "Dołączysz jako nowa osoba z własnym postępem. Imię jest nazwą widoczną dla grupy."}
        </p>
        <form onSubmit={submit}>
          {error && <div className="simple-alert">{error}</div>}
          <Field label="Twoje imię">
            <input
              type="text"
              name="name"
              autoComplete="name"
              maxLength={80}
              placeholder="np. Szymon Kowalski"
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              required
            />
          </Field>
          {invitedGroup && invitedGroup.planDays.some(day => day.date < today) && <fieldset className="reading-start-options" disabled={busy}>
            <legend>Od czego chcesz zacząć?</legend>
            <label><input type="radio" name="readingStart" value="beginning" checked={readingStart === "beginning"}
              onChange={() => setReadingStart("beginning")} /> Od początku</label>
            <label><input type="radio" name="readingStart" value="group" checked={readingStart === "group" && !expiredChoice}
              disabled={!nextDay} onChange={() => setReadingStart("group")} /> Od miejsca grupy</label>
            <p className="reading-start-status" role="status">
              {expiredChoice ? "Harmonogram grupy już się zakończył. Aby dołączyć, wybierz „Od początku”." :
                readingStart === "beginning" ? "Nadrabianie włączone." : "Bez nadrabiania."}
              {readingStart === "group" && nextDay && <> Start: {formatPolishDate(nextDay.date, "shortYear")}.</>}
            </p>
            {!nextDay && !expiredChoice && <p className="reading-start-status">Harmonogram grupy już się zakończył. Możesz zacząć od początku.</p>}
            <details className="reading-start-help">
              <summary>Jak to działa?</summary>
              {readingStart === "beginning" || expiredChoice ? <p>Zaczniesz od pierwszego czytania. Nadrabianie dodaje jeden rozdział do zwykłej porcji, aż dogonisz harmonogram. Możesz je później wyłączyć.</p>
                : <p>Wcześniejsze czytania będą pominięte, bez zaległości. Możesz później włączyć je w zakładce Plan.</p>}
              <p>Procent pokazuje przeczytaną część całego planu. Pominięte fragmenty nie zwiększają postępu.</p>
            </details>
          </fieldset>}
          {matchingName && <p className="name-match-notice" role="status">
            W grupie jest już osoba o takiej nazwie. Dołączenie utworzy osobny profil.
            Jeśli to Twój wcześniejszy profil, odzyskaj dostęp poniżej.
          </p>}
          <button
            className="main-button"
            disabled={busy || expiredChoice || !cleanPersonName(name)}
          >
            {busy ? "Dołączanie…" : "Dołącz jako nowa osoba"}
          </button>
        </form>
        <div className="access-entry-options">
          <strong>Masz już profil w tym planie?</strong>
          <button className="link-button" disabled={busy} onClick={onRecover}>Odzyskaj mój dostęp</button>
          <button className="link-button" disabled={busy} onClick={onTransfer}>Mam dostęp na innym urządzeniu</button>
          <button className="link-button" disabled={busy} onClick={onBack}>
            {hasCurrentPlan ? "Wróć do planu" : "Wróć do wyboru"}
          </button>
        </div>
      </div>
    </main>
  );
}

function RecoverAccessSetup({
  onBack, onTransfer, onAdminCode, theme, onThemeChange,
}: {
  onBack: () => void;
  onTransfer: () => void;
  onAdminCode: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  return (
    <main className="setup-page">
      <div className="setup-box join-box">
        <div className="setup-top"><Brand /><ThemeToggle theme={theme} onChange={onThemeChange} /></div>
        <h1>Odzyskaj mój dostęp</h1>
        <p className="setup-description">
          Poproś administratora swojej grupy o jednorazowy link dostępu.
          W zakładce Grupa wybierze Twój profil i opcję Zarządzaj → Przywróć dostęp.
          Wrócisz do swojego postępu, bez zakładania nowego profilu.
        </p>
        <button className="main-button" onClick={onAdminCode}>Mam link lub kod od administratora</button>
        <div className="access-entry-options">
          <p>Jeśli plan działa na innym urządzeniu, połącz je kodem lub QR z ustawień.</p>
          <button className="link-button" onClick={onTransfer}>Mam dostęp na innym urządzeniu</button>
          <button className="link-button" onClick={onBack}>Wróć do wyboru</button>
        </div>
      </div>
    </main>
  );
}

function TransferSetup({
  initialCode = "",
  purpose = "pairing",
  autoRedeem = true,
  hasCurrentProfile = false,
  onRecovered,
  onBack,
  theme,
  onThemeChange,
}: {
  initialCode?: string;
  purpose?: "pairing" | "recovery";
  autoRedeem?: boolean;
  hasCurrentProfile?: boolean;
  onRecovered: (group: Group, credentials: Credentials) => void;
  onBack: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const submittedCode = useRef("");

  const redeem = useCallback(
    async (nextCode: string) => {
      const normalizedCode = parseSessionTransfer(nextCode);
      if (!normalizedCode) { setError("Wklej pełny link lub kod z 8 znaków."); return; }
      setCode(normalizedCode);
      setBusy(true);
      setError("");
      try {
        const result = await redeemSessionTransfer(normalizedCode);
        onRecovered(result.group, result.credentials);
      } catch (caught) {
        setError(
          caught instanceof ApiError && caught.status === 403
            ? caught.message
            : purpose === "recovery"
              ? "Link lub kod jest nieprawidłowy, wygasł albo został już wykorzystany. Poproś administratora o nowy."
              : "Kod jest nieprawidłowy, wygasł albo został już wykorzystany. Utwórz nowy kod na urządzeniu, na którym działa plan.",
        );
      } finally {
        setBusy(false);
      }
    },
    [onRecovered, purpose],
  );

  useEffect(() => {
    if (!autoRedeem || !initialCode || submittedCode.current === initialCode) return;
    submittedCode.current = initialCode;
    void redeem(initialCode);
  }, [initialCode, autoRedeem, redeem]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void redeem(code);
  }

  const handleScan = useCallback(
    (value: string) => {
      const scannedCode = parseSessionTransfer(value);
      if (!scannedCode) {
        setError("Ten kod QR nie zawiera linku dostępu ani kodu połączenia urządzenia.");
        return;
      }
      setScannerOpen(false);
      void redeem(scannedCode);
    },
    [redeem],
  );

  return (
    <main className="setup-page">
      <div className="setup-box join-box">
        <div className="setup-top">
          <Brand />
          <ThemeToggle theme={theme} onChange={onThemeChange} />
        </div>
        <h1>{purpose === "recovery" ? "Przywróć dostęp do profilu" : "Połącz inne urządzenie"}</h1>
        <p className="setup-description">
          {purpose === "recovery"
            ? "Wklej link lub kod od administratora albo zeskanuj jego QR. Dostęp jest jednorazowy i ważny przez 10 minut. Otworzysz swój dotychczasowy profil i postęp."
            : "Zeskanuj kod QR wyświetlony na urządzeniu, na którym działa Twój plan: Ustawienia → Dostęp i urządzenia → Otwórz ten plan na innym urządzeniu. Oba urządzenia zachowają dostęp do tego samego profilu."}
        </p>
        {hasCurrentProfile && <p className="simple-alert">Masz już otwarty profil na tym urządzeniu. Po potwierdzeniu przełączysz się na profil wskazany w linku.</p>}
        {scannerOpen && (
          <TransferQrScanner
            onScan={handleScan}
            onClose={() => setScannerOpen(false)}
          />
        )}
        <form onSubmit={submit}>
          {error && <div className="simple-alert" role="alert">{error}</div>}
          {!scannerOpen && (
            <button
              type="button"
              className="scanner-button"
              onClick={() => {
                setError("");
                setScannerOpen(true);
              }}
            >
              Otwórz aparat i zeskanuj kod QR
            </button>
          )}
          <Field label={purpose === "recovery" ? "Link lub kod dostępu" : "Kod połączenia"}>
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              autoCapitalize="characters"
              autoCorrect="off"
              inputMode="text"
              maxLength={2048}
              autoComplete="off"
              spellCheck={false}
              placeholder="ABCD-EFGH"
              autoFocus={!initialCode}
              required
            />
          </Field>
          <button className="main-button" disabled={busy || !parseSessionTransfer(code)}>
            {busy ? "Łączenie…" : purpose === "recovery" ? "Przywróć mój dostęp" : "Otwórz mój plan"}
          </button>
          <button type="button" className="link-button" onClick={onBack}>
            Wróć do wyboru
          </button>
        </form>
      </div>
    </main>
  );
}

function TransferQrScanner({
  onScan,
  onClose,
}: {
  onScan: (value: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [scannerError, setScannerError] = useState("");

  useEffect(() => {
    if (!videoRef.current) return;

    const scanner = new QrScanner(
      videoRef.current,
      (result) => onScan(result.data),
      {
        preferredCamera: "environment",
        highlightScanRegion: true,
        highlightCodeOutline: true,
        returnDetailedScanResult: true,
        onDecodeError: () => {},
      },
    );

    void scanner.start().catch((caught: unknown) => {
      setScannerError(
        caught instanceof DOMException && caught.name === "NotAllowedError"
          ? "Aparat jest zablokowany. Zezwól przeglądarce na dostęp do aparatu i spróbuj ponownie."
          : "Nie udało się uruchomić aparatu. Możesz wpisać kod ręcznie.",
      );
    });

    return () => {
      scanner.destroy();
    };
  }, [onScan]);

  return (
    <div className="qr-scanner">
      <div className="qr-scanner-frame">
        <video ref={videoRef} muted playsInline />
      </div>
      <p className="qr-scanner-help">
        Skieruj aparat na kod QR wyświetlony na drugim urządzeniu.
      </p>
      {scannerError && <div className="simple-alert">{scannerError}</div>}
      <button type="button" className="link-button" onClick={onClose}>
        Zamknij aparat
      </button>
    </div>
  );
}

function JoinEntrySetup({
  onJoinInvite,
  onBack,
  backLabel = "Wróć do wyboru",
  theme,
  onThemeChange,
}: {
  onJoinInvite: (invite: JoinInvite) => void;
  onBack: () => void;
  backLabel?: string;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const invite = parseJoinLink(link.trim());
    if (!invite) {
      setError("Wklej prawidłowy link zaproszenia do planu.");
      return;
    }
    onJoinInvite(invite);
  }

  const handleScan = useCallback((value: string) => {
    const invite = parseJoinLink(value);
    if (!invite) {
      setError("Ten kod QR nie zawiera zaproszenia do planu.");
      return;
    }
    setScannerOpen(false);
    onJoinInvite(invite);
  }, [onJoinInvite]);

  return (
    <main className="setup-page">
      <div className="setup-box join-box">
        <div className="setup-top">
          <Brand />
          <ThemeToggle theme={theme} onChange={onThemeChange} />
        </div>
        <h1>Dołącz do planu</h1>
        <p className="setup-description">
          Zeskanuj kod QR zaproszenia aparatem telefonu albo wklej otrzymany
          link.
        </p>
        {scannerOpen && (
          <TransferQrScanner
            onScan={handleScan}
            onClose={() => setScannerOpen(false)}
          />
        )}
        <form onSubmit={submit}>
          {error && <div className="simple-alert">{error}</div>}
          {!scannerOpen && (
            <button
              type="button"
              className="scanner-button"
              onClick={() => {
                setError("");
                setScannerOpen(true);
              }}
            >
              Otwórz aparat i zeskanuj kod QR
            </button>
          )}
          <Field label="Link zaproszenia">
            <input
              value={link}
              onChange={(event) => setLink(event.target.value)}
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="https://plan-czytania.netlify.app/#join=…"
              autoFocus
              required
            />
          </Field>
          <button className="main-button" disabled={!link.trim()}>
            Otwórz zaproszenie
          </button>
          <button type="button" className="link-button" onClick={onBack}>
            {backLabel}
          </button>
        </form>
      </div>
    </main>
  );
}

function LandingPage({
  error,
  onChoose,
  onProfileSync,
  planPicker,
  theme,
  onThemeChange,
}: {
  error: string;
  onProfileSync?: () => void;
  planPicker?: ReactNode;
  onChoose: (choice: "transfer" | "create" | "join" | "recover") => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const account = useAccount();
  return (
    <main className="landing-page">
      <div className="landing-shell">
        <header className="landing-header">
          <Brand />
          <ThemeToggle theme={theme} onChange={onThemeChange} />
        </header>

        <section className="landing-hero">
          {import.meta.env.VITE_DEV_PROFILES === true && <a className="link-button" href="/?demo=1">DEV · Profile testowe</a>}
          <div className="landing-eyebrow">Dla Ciebie, rodziny i grupy</div>
          <h1>Plan czytania Biblii,<br />który łatwo trzymać.</h1>
          <p>
            Ustal plan, czytaj każdego dnia i zaznaczaj postęp.
            Zaproś innych i każdy śledzi swoje czytanie w jednym miejscu.
          </p>
          {error && <div className="simple-alert">{error}</div>}
          {planPicker}
          <div className="landing-actions">
            <button type="button" className="main-button landing-primary" onClick={() => onChoose("create")}>
              Utwórz plan
            </button>
            <button type="button" className="landing-secondary" onClick={() => onChoose("join")}>
              Dołącz do istniejącego planu
            </button>
          </div>
          <div className="account-entry">
            {!account.method && <span>Możesz zacząć bez konta.</span>}
            <button type="button" className="link-button" onClick={account.open}>
              {account.method ? "Moje konto" : "Zaloguj się lub załóż konto"}
            </button>
          </div>
          {onProfileSync && !account.method && <button type="button" className="link-button landing-transfer" onClick={onProfileSync}>
            Synchronizacja planów
          </button>}
          <button type="button" className="link-button landing-transfer" onClick={() => onChoose("transfer")}>
            Mam już plan na innym urządzeniu → połącz urządzenie
          </button>
          <button type="button" className="link-button landing-recover" onClick={() => onChoose("recover")}>
            Odzyskaj dostęp do mojego planu
          </button>
        </section>

        <section className="landing-features" aria-label="Najważniejsze funkcje">
          <article>
            <span>01</span>
            <strong>Twój plan</strong>
            <p>Wgraj własny plan czytania i ustaw dni, w które chcesz czytać.</p>
          </article>
          <article>
            <span>02</span>
            <strong>Twój postęp</strong>
            <p>Zaznaczaj przeczytane fragmenty i od razu widzisz, gdzie jesteś.</p>
          </article>
          <article>
            <span>03</span>
            <strong>Wspólne czytanie</strong>
            <p>Zaproś rodzinę lub grupę. Każda osoba ma własny postęp.</p>
          </article>
        </section>

        <p className="landing-footer">
          Bez konta e-mail. Zacznij od własnego planu lub dołącz przez zaproszenie.
        </p>
      </div>
    </main>
  );
}

export function Setup({
  onCreated,
  onRecovered,
  onJoinInvite,
  onProfileSync,
  planPicker,
  onCancel,
  initialOwnerName = "",
  error: initialError,
  theme,
  onThemeChange,
}: {
  onCreated: (group: Group, credentials: Credentials) => void;
  onRecovered: (group: Group, credentials: Credentials) => void;
  onProfileSync?: () => void;
  planPicker?: ReactNode;
  onJoinInvite: (invite: JoinInvite) => void;
  onCancel?: () => void;
  initialOwnerName?: string;
  error: string;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
}) {
  const [groupName, setGroupName] = useState("Plan M’Cheyne’a");
  const [ownerName, setOwnerName] = useState(initialOwnerName);
  const [step, setStep] = useState<1 | 2>(1);
  const [fileLoading, setFileLoading] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [prompt, setPrompt] = useState(`Przygotuj plan czytania Biblii w formacie CSV.

Mój cel: [np. przeczytać Ewangelię Jana w 30 czytaniach].

Zasady:
- Użyj kolumn: Dzień;Czytanie 1;Czytanie 2.
- Jeden wiersz oznacza jedno czytanie; numeruj od 1.
- Wpisuj konkretne fragmenty, np. J 1:1–18.
- Zachowaj kolejność tekstu i nie pomijaj fragmentów objętych celem.
- Rozłóż tekst możliwie równomiernie pod względem długości.
- Możesz dzielić długie rozdziały na zakresy wersetów.
- Nie wpisuj dat ani dni tygodnia — ustawię je w aplikacji.
- Puste kolumny czytań pozostaw puste.
- Używaj średnika jako separatora.
- Zwróć tylko CSV: bez komentarzy i bez bloku Markdown.`);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const sourceNames = useRef({ preset: "Plan M’Cheyne’a", custom: "" });

  const [startDate, setStartDate] = useState(todayIso());
  const [frequencyKind, setFrequencyKind] =
    useState<FrequencyKind>("daily");
  const [customDays, setCustomDays] = useState([1, 2, 3, 4, 5]);
  const [planSource, setPlanSource] = useState<"preset" | "custom">("preset");
  const planSourceRef = useRef<"preset" | "custom">("preset");
  const latestCsvRead = useRef(0);
  const [customCsvText, setCustomCsvText] = useState("");
  const [customFileName, setCustomFileName] = useState("");
  const [csvText, setCsvText] = useState(BASIC_PLAN_CSV);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [view, setView] = useState<
    "choices" | "create" | "transfer" | "join" | "recover" | "admin"
  >(onCancel ? "create" : "choices");
  useEffect(() => {
    if (view === "create") headingRef.current?.focus();
  }, [view, step, planSource]);
  const rows = useMemo(() => parsePlanCsv(csvText), [csvText]);
  const frequency = useMemo<Frequency>(() => ({
    kind: frequencyKind,
    days: frequencyKind === "daily" ? [0, 1, 2, 3, 4, 5, 6]
      : frequencyKind === "weekdays" ? [1, 2, 3, 4, 5] : customDays,
  }), [frequencyKind, customDays]);
  const validDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T12:00:00`);
      return Number.isFinite(date.getTime()) && date.getFullYear() === Number(value.slice(0, 4)) &&
        date.getMonth() + 1 === Number(value.slice(5, 7)) && date.getDate() === Number(value.slice(8, 10));
  };
  const validCsv = rows.length > 0 && rows.every(row => !row.date || validDate(row.date));
  const previewDays = useMemo(() => {
    if (!validDate(startDate) || rows.some(row => row.date && !validDate(row.date)) ||
      (frequencyKind === "custom" && !customDays.length)) return [];
    try {
      const days = buildSchedule(rows, startDate, frequency);
      return days.every(day => Number.isFinite(Date.parse(`${day.date}T12:00:00`))) ? days : [];
    } catch { return []; }
  }, [rows, startDate, frequency, frequencyKind, customDays.length]);
  function chooseSource(source: "preset" | "custom") {
    planSourceRef.current = source;
    setPlanSource(source);
    setGroupName(sourceNames.current[source]);
    setCsvText(source === "preset" ? BASIC_PLAN_CSV : customCsvText);
    setError("");
  }

  function readFile(file?: File) {
    if (!file) return;
    const readId = ++latestCsvRead.current;
    setFileLoading(true);
    setError("");
    const reader = new FileReader();
    reader.onload = () => {
      if (readId !== latestCsvRead.current) return;
      setFileLoading(false);
      const text = String(reader.result ?? "");
      if (!sourceNames.current.custom) sourceNames.current.custom = file.name.replace(/\.csv$/i, "");
      setCustomCsvText(text);
      setCustomFileName(file.name);
      if (planSourceRef.current === "custom") {
        setGroupName(sourceNames.current.custom);
        setCsvText(text);
        setError(parsePlanCsv(text).length ? "" : "Plik nie zawiera czytań. Sprawdź format CSV.");
      }
    };
    reader.onerror = () => {
      if (readId !== latestCsvRead.current) return;
      setFileLoading(false);
      setCustomCsvText("");
      if (planSourceRef.current === "custom") {
        setCsvText("");
        setError("Nie udało się odczytać pliku. Wybierz go ponownie.");
      }
    };
    reader.readAsText(file);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (step !== 2 || (planSource === "custom" && fileLoading)) return;
    if (!groupName.trim()) return setError("Podaj nazwę planu.");
    if (!cleanPersonName(ownerName)) return setError("Podaj imię.");
    if (!rows.length) return setError(planSource === "custom" ? "Dodaj plik własnego planu CSV." : "Nie udało się wczytać gotowego planu.");
    if (frequencyKind === "custom" && !customDays.length) {
      return setError("Wybierz dni czytania.");
    }

    if (!startDate || !previewDays.length) return setError("Sprawdź datę startu i harmonogram.");

    setBusy(true);
    setError("");
    try {
      const result = await createGroup({
        name: groupName.trim(),
        ownerName: cleanPersonName(ownerName),
        startDate,
        frequency,
        planDays: previewDays,
      });
      onCreated(result.group, result.credentials);
    } catch {
      setError("Nie udało się utworzyć planu.");
    } finally {
      setBusy(false);
    }
  }

  if (view === "recover") {
    return <RecoverAccessSetup onBack={() => setView("choices")}
      onAdminCode={() => setView("admin")}
      onTransfer={() => setView("transfer")} theme={theme} onThemeChange={onThemeChange} />;
  }
  if (view === "transfer" || view === "admin") {
    return (
      <TransferSetup
        purpose={view === "admin" ? "recovery" : "pairing"}
        onRecovered={onRecovered}
        onBack={() => setView("choices")}
        theme={theme}
        onThemeChange={onThemeChange}
      />
    );
  }

  if (view === "join") {
    return (
      <JoinEntrySetup
        onJoinInvite={onJoinInvite}
        onBack={() => setView("choices")}
        theme={theme}
        onThemeChange={onThemeChange}
      />
    );
  }

  if (view === "choices") {
    return (
      <LandingPage
        error={error}
        onChoose={setView}
        onProfileSync={onProfileSync}
        planPicker={planPicker}
        theme={theme}
        onThemeChange={onThemeChange}
      />
    );
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyStatus("Skopiowano prompt.");
    } catch {
      promptRef.current?.focus();
      promptRef.current?.select();
      setCopyStatus("Zaznaczono tekst — skopiuj go ręcznie.");
    }
  }
  const scheduleSummary = <section className="plan-schedule-summary" aria-label="Podsumowanie harmonogramu" aria-live="polite">
    <strong>{groupName || "Twój plan"}</strong>
    {previewDays.length > 0 ? <>
      <p>{rows.some(row => row.date) ? "Harmonogram z datami z pliku CSV" : frequencyKind === "daily" ? "Codziennie" : frequencyKind === "weekdays" ? "Od poniedziałku do piątku" : "Wybrane dni tygodnia"} · Start: <b>{formatPolishDate(previewDays[0].date, "shortYear")}</b></p>
      <p><b>{previewDays.length}</b> {previewDays.length === 1 ? "czytanie" : "czytań"} · Przewidywany koniec: <b>{formatPolishDate(previewDays.at(-1)!.date, "shortYear")}</b></p>
    </> : <p>{planSource === "custom" && !rows.length ? "Wgraj plik CSV, aby zobaczyć podsumowanie."
      : "Sprawdź daty w pliku CSV i datę startu oraz wybierz co najmniej jeden dzień czytania."}</p>}
  </section>;
  return (
    <main className="setup-page">
      <div className="setup-box">
        <div className="setup-top"><Brand /><ThemeToggle theme={theme} onChange={onThemeChange} /></div>
        <button type="button" className="link-button setup-back-link" disabled={busy} onClick={() => {
          setError("");
          if (step === 2) setStep(1);
          else if (planSource === "custom") chooseSource("preset");
          else if (onCancel) onCancel();
          else setView("choices");
        }}>{onCancel && step === 1 && planSource === "preset" ? "Wróć do planu" : "Wróć"}</button>
        <p className="field-help">Krok {step} z 2{step === 1 && planSource === "custom" ? " · Własny plan" : ""}</p>
        <h1 ref={headingRef} tabIndex={-1}>{step === 2 ? "Zacznij czytać" : planSource === "custom" ? "Dodaj swój plan" : "Od czego chcesz zacząć?"}</h1>
        {error && <div className="simple-alert" role="alert">{error}</div>}
        {step === 1 ? planSource === "preset" ? <div className="setup-plan-choice">
          <p>Wybierz gotowy plan lub dodaj własny.</p>
          <section className="plan-schedule-summary" aria-label="Plan M’Cheyne’a">
            <h2>Plan M’Cheyne’a</h2>
            <p>365 czytań · po 4 fragmenty</p>
            <p>Stary Testament raz, Nowy Testament i Psalmy dwa razy.</p>
            <p>Rdz 1 · Mt 1 · Ezd 1 · Dz 1</p>
            <p className="field-help"><a href="https://www.mcheyne.app/" target="_blank" rel="noreferrer">Źródło planu</a></p>
            <button type="button" className="main-button" onClick={() => setStep(2)}>Wybierz plan</button>
          </section>
          <button type="button" className="link-button" onClick={() => chooseSource("custom")}>Mam własny plan →</button>
        </div> : <div className="setup-custom-plan">
          <Field label="Plik z planem"><input type="file" accept=".csv,text/csv" onChange={(event: ChangeEvent<HTMLInputElement>) => readFile(event.target.files?.[0])} /></Field>
          {customFileName && <p className="field-help">{customFileName}{fileLoading ? " · Odczytywanie…" : ` · ${rows.length} czytań`}</p>}
          <details className="csv-format-help"><summary>Jak przygotować plan?</summary>
            <p>Zapisz tabelę z Excela lub Arkuszy Google jako CSV UTF-8 z nagłówkami. Jeden wiersz to jedno czytanie. Użyj średnika (;) jako separatora. Datę startu i rytm ustawisz w kolejnym kroku.</p>
            <pre>{`Dzień;Czytanie 1;Czytanie 2\n1;Rdz 1–3;Mt 1\n2;Rdz 4–6;Mt 2`}</pre>
            <h2>Przygotuj plan z pomocą AI</h2>
            <Field label="Prompt do przygotowania planu"><textarea ref={promptRef} rows={14} value={prompt} onChange={event => { setPrompt(event.target.value); setCopyStatus(""); }} /></Field>
            <button type="button" className="small-button" onClick={() => void copyPrompt()}>Kopiuj prompt</button>
            <p role="status">{copyStatus}</p>
          </details>
          {rows.length > 0 && !previewDays.length && scheduleSummary}
          <button type="button" className="main-button" disabled={!validCsv || fileLoading} onClick={() => { setError(""); setStep(2); }}>Dalej</button>
        </div> : <form onSubmit={submit}>
          <p>Twój plan jest gotowy. Jak masz na imię?</p>
          <Field label="Twoje imię"><input type="text" name="ownerName" autoComplete="name" maxLength={80} placeholder="np. Marek" value={ownerName} onChange={event => setOwnerName(event.target.value)} required disabled={busy} /></Field>
          {scheduleSummary}
          <details className="setup-customize"><summary>Dostosuj plan</summary>
            <fieldset disabled={busy}>
              <Field label="Nazwa planu"><input value={groupName} required onChange={event => { setGroupName(event.target.value); sourceNames.current[planSource] = event.target.value; }} /></Field>
              <Field label="Start"><input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} /></Field>
              <fieldset className="plan-source-choice"><legend>Dni czytania</legend>
                <div className="simple-segmented">{[["daily", "Codziennie"], ["weekdays", "Od poniedziałku do piątku"], ["custom", "Wybierz dni"]].map(([value, label]) => <button type="button" key={value} aria-pressed={frequencyKind === value} className={frequencyKind === value ? "active" : ""} onClick={() => setFrequencyKind(value as FrequencyKind)}>{label}</button>)}</div>
              </fieldset>
              {frequencyKind === "custom" && <div className="simple-days">{["N", "Pn", "Wt", "Śr", "Cz", "Pt", "So"].map((label, day) => <button type="button" key={label} aria-pressed={customDays.includes(day)} className={customDays.includes(day) ? "active" : ""} onClick={() => setCustomDays(current => current.includes(day) ? current.filter(item => item !== day) : [...current, day])}>{label}</button>)}</div>}
              {frequencyKind === "custom" && !customDays.length && <p role="alert">Wybierz dni czytania.</p>}
            </fieldset>
          </details>
          <button className="main-button" disabled={busy || !previewDays.length || (planSource === "custom" && fileLoading)}>{busy ? "Tworzenie…" : "Utwórz plan"}</button>
        </form>}
      </div>
    </main>
  );
}

export function Dashboard({
  credentials,
  group,
  setGroup,
  onCredentialsChange,
  theme,
  onThemeChange,
  promptReady,
  refreshing,
  syncMessage,
  onRefresh,
  onLeave,
  planPicker,
  onProfileSync,
  profileLinked, onPlanEntry,
  initialSettingsPage,
  onSettingsEntry,
  settingsPlanName,
  readingTitle,
}: {
  credentials: Credentials;
  group: Group;
  setGroup: (group: Group) => void;
  onCredentialsChange: (credentials: Credentials) => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  promptReady: boolean;
  refreshing: boolean;
  syncMessage: string;
  onRefresh: () => void;
  onLeave: () => void;
  planPicker?: ReactNode;
  onProfileSync?: () => void;
  profileLinked?: boolean;
  onPlanEntry?: (entry: "join" | "create") => void;
  initialSettingsPage?: SettingsEntryPage | null;
  onSettingsEntry?: () => void;
  settingsPlanName?: ReactNode;
  readingTitle?: ReactNode;
}) {
  const { values, controls } = useSwitches(group);
  const [linksEnabled, setLinksEnabled] = useState(() => {
    try { return localStorage.getItem("reading-bible-links") !== "off"; }
    catch { return true; }
  });
  function changeLinksEnabled(enabled: boolean) {
    setLinksEnabled(enabled);
    try { localStorage.setItem("reading-bible-links", enabled ? "on" : "off"); }
    catch { /* The in-memory choice still works. */ }
  }
  const [bibleEdition, setBibleEdition] = useState(readBibleEdition);
  function changeBibleEdition(version: string) {
    setBibleEdition(version);
    try { localStorage.setItem(bibleEditionKey, version); } catch { /* The in-memory choice still works. */ }
  }
  const [tab, updateTab] = useState<Tab>(readTab);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>(initialSettingsPage ?? "overview");
  const [requestedReading, setRequestedReading] = useState<{ dayId: string }>();
  const planPosition = useRef({ top: 0, dayId: "" });
  const content = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!initialSettingsPage) return;
    const selector = initialSettingsPage === "overview" ? ".settings-sidebar h1" : ".settings-detail-title";
    content.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    onSettingsEntry?.();
  }, [initialSettingsPage, onSettingsEntry]);
  const selectTab = useCallback((next: Tab) => {
    if (next === "settings") setSettingsPage("overview");
    if (next === tab) return;
    if (tab === "plan") planPosition.current.top = window.scrollY;
    updateTab(next);
  }, [tab]);
  function setTab(next: Tab) {
    writeTab(next, next === tab ? "replaceState" : "pushState");
    selectTab(next);
  }
  useEffect(() => {
    function restoreTab() {
      const next = readTab();
      if (next !== tab) selectTab(next);
    }
    window.addEventListener("popstate", restoreTab);
    return () => window.removeEventListener("popstate", restoreTab);
  }, [tab, selectTab]);
  useLayoutEffect(() => {
    if (tab === "plan") {
      const row = Array.from(content.current?.querySelectorAll<HTMLButtonElement>(".plan-day-row") ?? [])
        .find(row => row.dataset.dayId === planPosition.current.dayId);
      row?.focus({ preventScroll: true });
      window.scrollTo({ top: planPosition.current.top, behavior: "instant" });
    } else if (tab === "today" && requestedReading) {
      content.current?.querySelector<HTMLElement>(".reading-focus")?.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [tab, requestedReading]);
  const onboarding = useOnboarding();
  useEffect(() => { onboarding.setReadingActive(tab === "today"); return () => onboarding.setReadingActive(false); }, [tab, onboarding.setReadingActive]);
  const today = useLocalToday();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [visibleGroup, setVisibleGroup] = useState(group);
  const [progressReady, setProgressReady] = useState(false);
  const [progressError, setProgressError] = useState("");
  const analyticsBaseline = useRef(group);
  const countReadingEvents = useRef(values.readingAnalytics);
  useEffect(() => { countReadingEvents.current = values.readingAnalytics; }, [values.readingAnalytics]);
  useEffect(() => { trackPlanOpened(group); }, [group]);
  useEffect(() => { analyticsBaseline.current = group; }, [group]);
  const [progressQueue] = useState(() => createOptimisticProgressQueue({
    group,
    memberId: credentials.memberId,
    save: (segmentId, completed, indices, migrate) => updateProgress(credentials, segmentId, completed, indices, migrate),
    onChange: setVisibleGroup,
    onSave: (next, operation) => {
      trackSavedReading(analyticsBaseline.current, next, credentials.memberId, operation);
      analyticsBaseline.current = next;
      setGroup(next);
    },
    onError: () => {
      if (countReadingEvents.current) countEvent("progress_save_failed");
      setProgressError("Nie udało się zapisać zmiany. Spróbuj ponownie.");
    },
  }));
  const renderedRevision = progressQueue.revision;

  useEffect(() => {
    progressQueue.setActive(true);
    return () => progressQueue.setActive(false);
  }, [progressQueue]);

  useEffect(() => {
    progressQueue.replaceGroup(group, renderedRevision);
    setProgressReady(promptReady);
  }, [group, progressQueue, promptReady]);
  const [busyMember, setBusyMember] = useState("");
  const showingMembers = tab === "group" || (tab === "settings" && settingsPage === "members");

  useEffect(() => {
    if (!showingMembers) return;
    let cancelled = false;
    const requestRevision = progressQueue.revision;
    refreshMembers(credentials)
      .then((groupData) => {
        if (cancelled) return;
        const hasAccess = groupData.members.some(
          (person) => person.id === credentials.memberId,
        );
        if (!hasAccess) {
          onLeave();
          return;
        }
        setGroup(progressQueue.replaceGroup(groupData, requestRevision));
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [credentials.groupId, credentials.memberId, progressQueue, setGroup, showingMembers, today]);

  const member = visibleGroup.members.find((item) => item.id === credentials.memberId);
  if (!member) return null;
  const readingGroup = projectPersonalTempo(visibleGroup, member.id);
  function toggle(segmentId: string, completed?: boolean, optimistic = true, indices?: number[], migrate?: boolean) {
    setProgressError("");
    const source = readingGroup.planDays.flatMap(day => day.segments).find(segment => segment.id === segmentId)?.personalSource;
    return source ? progressQueue.toggle(source.segmentId, completed, optimistic, [source.chapterIndex], migrate)
      : progressQueue.toggle(segmentId, completed, optimistic, indices, migrate);
  }

  async function remove(person: Member) {
    const confirmed = window.confirm(
      `Czy na pewno chcesz usunąć ${person.name} z grupy?`,
    );
    if (!confirmed) return;
    setBusyMember(person.id);
    const requestRevision = progressQueue.revision;
    try {
      const nextGroup = await removeMember(credentials, person.id);
      setGroup(progressQueue.replaceGroup(nextGroup, requestRevision));
    } catch {
      window.alert("Nie udało się usunąć osoby.");
    } finally {
      setBusyMember("");
    }
  }

  async function changeRole(memberId: string, isAdmin: boolean) {
    const requestRevision = progressQueue.revision;
    const nextGroup = await updateMemberRole(credentials, memberId, isAdmin);
    setGroup(progressQueue.replaceGroup(nextGroup, requestRevision));
  }

  async function includeSkipped() {
    await progressQueue.waitForSegments(visibleGroup.planDays.flatMap(day => day.segments.map(segment => segment.id)));
    const requestRevision = progressQueue.revision;
    const next = await includeSkippedReadings(credentials);
    setRequestedReading(undefined);
    setGroup(progressQueue.replaceGroup(next, requestRevision));
  }

  function shortcut(page: Shortcut) {
    setTab("settings");
    setSettingsPage(page);
    window.scrollTo(0, 0);
  }
  async function resume() {
    await progressQueue.waitForSegments(visibleGroup.planDays.flatMap(day => day.segments.map(s => s.id)));
    const revision = progressQueue.revision;
    const updated = await resumeAtGroup(credentials, visibleGroup.planRevision ?? "", today);
    setRequestedReading(undefined);
    setGroup(progressQueue.replaceGroup(updated, revision));
  }
  const access = values.safety && member.isAdmin && <AccessChecklist group={visibleGroup} member={member}
    open={shortcut} sync={onProfileSync} linked={profileLinked} invite={() => setInviteOpen(true)} />;
  const tabs: Array<{ id: Tab; label: string; icon: IconName }> = [
    { id: "today", label: "Czytaj", icon: "book" },
    { id: "plan", label: "Plan", icon: "plan" },
    { id: "group", label: "Grupa", icon: "group" },
    { id: "settings", label: "Ustawienia", icon: "settings" },
  ];

  return (
    <UxContext.Provider value={values}><div className="simple-app">
      <header className="simple-header">
        <Brand />
        <nav className="desktop-tabs">
          {tabs.map((item) => (
            <TabButton key={item.id} item={item} active={tab} setTab={setTab} />
          ))}
        </nav>
        <div className="header-tools">
          {controls}
          <button
            type="button"
            className="refresh-button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label="Odśwież plan i dane użytkownika"
            title="Odśwież plan i dane użytkownika"
          >
            <Icon name="refresh" size={17} />
            <span>{refreshing ? "Odświeżanie…" : "Odśwież"}</span>
          </button>
          <ThemeToggle theme={theme} onChange={onThemeChange} />
          <span className="simple-avatar" style={{ background: member.color }}>
            {initials(member.name)}
          </span>
        </div>
      </header>

      <main ref={content} className={`simple-content ${tab === "today" ? "reading-home-content" : ""}`}>
        {syncMessage && <div className="sync-status" role="status" aria-label="Stan połączenia">{syncMessage}</div>}
        {progressError && <p className="progress-error" role="alert">{progressError}</p>}
        {(tab === "today" || tab === "plan") && activePause(visibleGroup, today) &&
          <PlanPause group={visibleGroup} credentials={credentials} disabled={progressQueue.hasPending}
            onSaved={next => setGroup(progressQueue.replaceGroup(next))} />}
        {tab === "today" && !values.oneSuggestion && access}
        <div hidden={tab !== "today"}>
          <TodayView
            key={`${group.id}:${member.id}:${today}:${visibleGroup.planRevision ?? ""}:${member.readingStart?.skippedSegmentIds.length ?? 0}:${member.personalTempo?.version ?? 0}`}
            group={readingGroup}
            credentials={credentials}
            promptReady={promptReady && progressReady}
            savingProgress={progressQueue.hasPending}
            active={tab === "today"}
            requestedReading={requestedReading}
            readingTitle={readingTitle}
            actions={{ resume, reminders: () => shortcut("reminders"), history: () => setTab("plan"),
              create: () => onPlanEntry?.("create"), join: () => onPlanEntry?.("join") }}
            member={member}
            bibleEdition={linksEnabled ? bibleEdition : null}
            onboardingOffer={Boolean(onboarding.offer && !onboarding.blocked)}
            onToggle={toggle}
            onError={setProgressError}
            onWaitForSegments={ids => progressQueue.waitForSegments(ids.map(id => readingGroup.planDays.flatMap(day => day.segments).find(s => s.id === id)?.personalSource?.segmentId ?? id))}
          />
        </div>
        {tab === "plan" && (
          <PlanView group={visibleGroup} member={member} tools={<PlanReadingTools
            key={visibleGroup.planRevision ?? ""}
            group={readingGroup} memberId={member.id} today={today} flags={values}
            disabled={!promptReady || !progressReady || progressQueue.hasPending}
            save={(id, complete, indices) => toggle(id, complete, false, indices)}
          />} onIncludeSkipped={includeSkipped} onOpenReading={dayId => {
            planPosition.current.dayId = dayId;
            const projected = readingGroup.planDays.find(day => day.segments.some(segment => segment.personalSource?.dayId === dayId));
            setRequestedReading({ dayId: projected?.id ?? dayId });
            setTab("today");
          }} />
        )}
        {tab === "group" && (
          <GroupView
            group={visibleGroup}
            member={member}
            onInvite={() => setInviteOpen(true)} open={shortcut} access={access}
          />
        )}
        {tab === "settings" && (
          <SettingsView
            bibleSummary={linksEnabled ? editions[bibleEdition as keyof typeof editions] : "Wyłączone"}
            bibleSettings={values.bibleLinks ? <BibleSettings enabled={linksEnabled} onToggle={changeLinksEnabled}
              version={bibleEdition} onChange={changeBibleEdition} /> : undefined}
            credentials={credentials}
            group={visibleGroup}
            member={member}
            onLeave={onLeave}
            planPicker={planPicker}
            planName={settingsPlanName}
            page={settingsPage}
            onNavigate={setSettingsPage}
            onRemove={remove}
            onRoleChange={changeRole}
            busyMember={busyMember}
            onProfileSync={onProfileSync}
            theme={theme}
            onThemeChange={onThemeChange}
            savingProgress={progressQueue.hasPending}
            onReplace={next => setGroup(progressQueue.replaceGroup(next))}
          />
        )}
      </main>

      <nav className="mobile-tabs">
        {tabs.map((item) => (
          <TabButton key={item.id} item={item} active={tab} setTab={setTab} />
        ))}
      </nav>

      {inviteOpen && (
        <InviteModal
          credentials={credentials}
          onClose={() => setInviteOpen(false)}
          onCredentialsChange={onCredentialsChange}
        />
      )}
    </div></UxContext.Provider>
  );
}

export function TodayView({
  group,
  credentials,
  promptReady,
  active,
  member,
  onToggle,
  onError,
  onWaitForSegments,
  savingProgress = false,
  requestedReading,
  readingTitle, actions, onboardingOffer = false, bibleEdition = defaultBibleEdition,
}: {
  onboardingOffer?: boolean;
  bibleEdition?: string | null;
  actions?: { resume: () => Promise<void>; reminders: () => void; history: () => void; create: () => void; join: () => void };
  group: Group;
  credentials: Credentials;
  promptReady: boolean;
  active: boolean;
  member: Member;
  onToggle: (segmentId: string, completed?: boolean, optimistic?: boolean, indices?: number[], migrate?: boolean) => Promise<void>;
  onError: (message: string) => void;
  onWaitForSegments: (segmentIds: string[]) => Promise<void>;
  savingProgress?: boolean;
  requestedReading?: { dayId: string };
  readingTitle?: ReactNode;
}) {
  const flags = useUx();
  const track = (event: Parameters<typeof countEvent>[0]) => {
    if (flags.readingAnalytics) countEvent(event);
  };
  const [recoveryDetailsOpen, setRecoveryDetailsOpen] = useState(false);
  const recoveryTrigger = useRef<HTMLButtonElement>(null);
  const today = todayIso();
  const pause = activePause(group, today);
  const unscheduled = (day: PlanDay) => pause?.until === null && day.date > today;
  const home = getReadingHomeSummary(group, member.id, today);
  const week = getReadingWeekSummary(group, member.id, today);
  const startupPositionSettled = useRef(false);
  const recoveryHomeDayId = useRef<string | null>(null);
  const dailyDayId = getDailyReadingDay(group, member.id, today)?.id ?? "";
  const progress = group.progress[member.id] ?? {};
  const [notificationDay, setNotificationDay] = useState(() => reminderReadingDay(group, window.location.search));
  const initialIndex = dailyDayId
    ? group.planDays.findIndex((day) => day.id === dailyDayId)
    : Math.max(0, group.planDays.length - 1);
  const [selectedIndex, setSelectedIndex] = useState(() => notificationDay
    ? group.planDays.findIndex(day => day.id === notificationDay.id) : Math.max(0, initialIndex));
  const selectedDay = group.planDays[selectedIndex];
  const [planReading, setPlanReading] = useState(false);
  useLayoutEffect(() => {
    if (!requestedReading) return;
    const index = group.planDays.findIndex(day => day.id === requestedReading.dayId);
    if (index < 0) return;
    startupPositionSettled.current = true;
    setSelectedIndex(index);
    setPlanReading(true);
  }, [requestedReading]);
  const [browsedRecoveryDayId, setBrowsedRecoveryDayId] = useState<string | null>(null);
  const recoveryKey = `reading-recovery:${group.id}:${member.id}${group.planRevision ? `:${group.planRevision}` : ""}`;
  const recoveryDayKey = `${recoveryKey}:day-in-progress`;
  const [recoveryStart, setRecoveryStart] = useState<string>(() => initialRecoveryStart(localStorage, recoveryKey, member, `reading-recovery:${group.id}:${member.id}:auto-initialized`));
  const [finishedRecoveryView, setFinishedRecoveryView] = useState(false);
  const [finalReadingId, setFinalReadingId] = useState("");
  const finalWrite = useRef(false);
  const hadRecoverySession = useRef(Boolean(recoveryStart &&
    localStorage.getItem(recoveryDayKey) === today));
  const recoveryActive = Boolean(recoveryStart && (week.overdueReadings > 0 || savingProgress || hadRecoverySession.current));
  const chapterKey = `${recoveryKey}:chapters`;
  const dailyKey = `${recoveryKey}:ordered:${today}`;
  const [recoveryDayAnchor, setRecoveryDayAnchor] = useState(() =>
    recoveryStart ? localStorage.getItem(`${dailyKey}:day`) ?? "" : "",
  );
  const originalRecoveryDay = getRecoveryDay(group, member.id, recoveryDayAnchor);
  const recoveryDayId = originalRecoveryDay?.id ?? "";
  useEffect(() => {
    if (!promptReady || savingProgress || !recoveryStart || !recoveryDayId) return;
    localStorage.setItem(`${dailyKey}:day`, recoveryDayId);
    if (recoveryDayAnchor !== recoveryDayId) setRecoveryDayAnchor(recoveryDayId);
  }, [dailyKey, promptReady, recoveryStart, recoveryDayId, recoveryDayAnchor, savingProgress]);
  const chapterMarks = useMemo(() => group.chapterProgress?.[member.id] ?? {}, [group.chapterProgress, member.id]);
  const readChapters = useMemo(() => Object.fromEntries(Object.entries(chapterMarks).map(([id, indices]) => {
    let prefix = 0;
    while (indices.includes(prefix)) prefix += 1;
    return [id, prefix];
  })), [chapterMarks]);
  const migrationStarted = useRef(false);
  const [chaptersReady, setChaptersReady] = useState(false);
  useEffect(() => {
    if (promptReady && chaptersReady && !savingProgress && recoveryActive && week.overdueReadings > 0) {
      hadRecoverySession.current = true;
      localStorage.setItem(recoveryDayKey, today);
    }
  }, [recoveryActive, recoveryDayKey, today, promptReady, chaptersReady, savingProgress, week.overdueReadings]);

  useEffect(() => {
    if (!promptReady || migrationStarted.current) return;
    migrationStarted.current = true;
    const marker = `${recoveryKey}:chapters-synced-v1`;
    if (localStorage.getItem(marker)) { setChaptersReady(true); return; }
    const legacyCounts = parseReadChapters(localStorage.getItem(chapterKey));
    const legacyMarks = parseChapterMarks(localStorage.getItem(`${recoveryKey}:chapter-marks`));
    const confirmed = parseReadChapters(localStorage.getItem(`${recoveryKey}:confirmed-segments`));
    // Legacy device keys and API writes use source IDs, never projected tempo IDs.
    const migrationGroup = group.personalProjection?.original ?? group;
    const writes = migrationGroup.planDays.flatMap(day => day.segments).flatMap(segment => {
      if (confirmed[segment.id] || migrationGroup.progress[member.id]?.[segment.id]) return [];
      const indices = readingChapters(segment).map((_, index) => index)
        .filter(index => index < (legacyCounts[segment.id] ?? 0) || legacyMarks[segment.id]?.includes(index));
      return indices.length ? [onToggle(segment.id, true, false, indices, true)] : [];
    });
    void Promise.all(writes).then(() => {
      localStorage.setItem(marker, "1");
      setChaptersReady(true);
    }).catch(() => {
      onError("Nie udało się zsynchronizować przeczytanych rozdziałów. Odśwież plan, aby spróbować ponownie.");
    });
  }, [promptReady, recoveryKey, chapterKey, group, onToggle, onError]);
  const [dailyReading, setDailyReading] = useState<{ reading: RecoveryReading; completed: boolean } | null>(() => {
    try { return JSON.parse(localStorage.getItem(dailyKey) ?? "null"); } catch { return null; }
  });
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const activeView = useRef(true);
  useEffect(() => {
    activeView.current = true;
    const leave = () => { activeView.current = false; };
    const resume = () => { activeView.current = true; };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", resume);
    return () => {
      leave();
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", resume);
    };
  }, []);
  const portionKey = `${dailyKey}:portion-v3`;
  const [dailyPortion, setDailyPortion] = useState<RecoveryPortion | undefined>(() =>
    parseRecoveryPortion(group, member.id, today, readChapters, chapterMarks, localStorage.getItem(portionKey)),
  );
  const scheduleKey = `${recoveryKey}:schedule-v1`;
  const [dailySchedule, setDailySchedule] = useState<RecoveryPortion[] | undefined>(() =>
    parseRecoverySchedule(group, member.id, today, readChapters, chapterMarks, localStorage.getItem(scheduleKey)),
  );
  const verifiedRecoveryCache = useRef(false);
  useEffect(() => {
    if (!promptReady) { verifiedRecoveryCache.current = false; setFinishedRecoveryView(false); return; }
    if (!chaptersReady || savingProgress || verifiedRecoveryCache.current) return;
    verifiedRecoveryCache.current = true;
    if (dailySchedule && !parseRecoverySchedule(group, member.id, today, readChapters, chapterMarks, JSON.stringify(dailySchedule))) {
      setDailySchedule(undefined);
      setDailyPortion(undefined);
      setBrowsedRecoveryDayId(null);
      localStorage.removeItem(scheduleKey);
      localStorage.removeItem(portionKey);
    } else if (dailyPortion && !parseRecoveryPortion(group, member.id, today, readChapters, chapterMarks, JSON.stringify(dailyPortion))) {
      setDailyPortion(undefined);
      localStorage.removeItem(portionKey);
    }
  }, [promptReady, group, member.id, today, readChapters, chapterMarks, dailySchedule, dailyPortion, scheduleKey, portionKey, recoveryDayId, savingProgress, chaptersReady]);
  const legacyDailyReading = validateDailyRecoveryReading(
    group, member.id, today, readChapters, recoveryDayId, dailyReading,
  );
  const currentPortion = useMemo(() =>
    dailySchedule?.[0] ?? dailyPortion ?? projectRecoveryPortions(group, member.id, today, readChapters, recoveryDayId,
      legacyDailyReading?.reading, chapterMarks, dailyPortion, recoveryStart === today)[0],
    [group, member.id, readChapters, chapterMarks, recoveryStart, recoveryDayId, today, dailyPortion, dailySchedule, legacyDailyReading?.reading],
  );
  useEffect(() => {
    if (!promptReady || !chaptersReady || savingProgress || !recoveryActive || !currentPortion || dailyPortion || dailySchedule) return;
    try { localStorage.setItem(portionKey, JSON.stringify(currentPortion)); }
    catch { /* Keep the current session usable when the cache is full. */ }
    setDailyPortion(currentPortion);
  }, [promptReady, recoveryActive, currentPortion, dailyPortion, dailySchedule, portionKey, chaptersReady, savingProgress]);
  const extra = currentPortion?.extra;
  // Freeze today's assignments while checking them; projections consume the
  // full daily quota in each stream and keep future checkbox rows stable.
  const recoveryPortions = useMemo(() =>
    dailySchedule ?? projectRecoveryPortions(group, member.id, today, readChapters, recoveryDayId,
      extra, chapterMarks, currentPortion),
    [recoveryStart, currentPortion, dailySchedule],
  );
  useEffect(() => {
    if (!promptReady || !chaptersReady || savingProgress || !recoveryActive || dailySchedule || !recoveryPortions.length) return;
    try { localStorage.setItem(scheduleKey, JSON.stringify(recoveryPortions)); }
    catch { /* The daily portion and chapter progress remain independently saved. */ }
    setDailySchedule(recoveryPortions);
  }, [promptReady, recoveryActive, dailySchedule, recoveryPortions, scheduleKey, chaptersReady, savingProgress]);
  useEffect(() => {
    // Undoing completion restores the mode without replacing its frozen card.
    if (!finishedRecoveryView || recoveryStart || week.overdueReadings === 0) return;
    localStorage.setItem(recoveryKey, today);
    setRecoveryStart(today);
  }, [finishedRecoveryView, recoveryStart, week.overdueReadings, recoveryKey, today]);
  const currentDailyComplete = Boolean(currentPortion && isReadingDateComplete(
    currentPortion.day, progress, currentPortion, readChapters, chapterMarks,
  ));
  useEffect(() => {
    // Projected extras can remain after the backlog is cleared. End recovery
    // using actual debt, once fresh session progress is available.
    if (!promptReady || !chaptersReady || savingProgress || finalWrite.current || !recoveryStart || week.overdueReadings > 0) return;
    if (hadRecoverySession.current && !currentDailyComplete) return;
    localStorage.removeItem(recoveryKey);
    localStorage.removeItem(recoveryDayKey);
    localStorage.removeItem(`${dailyKey}:day`);
    localStorage.removeItem(dailyKey);
    localStorage.removeItem(portionKey);
    localStorage.removeItem(scheduleKey);
    // Ending the mode must not navigate away from the row just checked.
    // Keep this session's card until explicit navigation or refresh.
    setFinishedRecoveryView(hadRecoverySession.current && startupPositionSettled.current);
    setRecoveryStart("");
    const nextIndex = group.planDays.findIndex(day => day.id === getNextDay(group, member.id)?.id);
    const resumedIndex = nextIndex >= 0 ? nextIndex : Math.max(0, group.planDays.length - 1);
    if (!hadRecoverySession.current && !notificationDay && !planReading && !startupPositionSettled.current) setSelectedIndex(resumedIndex);
  }, [dailyKey, group.planDays, portionKey, progress, promptReady, recoveryKey, recoveryStart, week.overdueReadings, savingProgress, notificationDay, scheduleKey, currentDailyComplete, finalReadingId, recoveryDayKey, planReading, chaptersReady]);
  const useRecoveryView = Boolean((recoveryActive || finishedRecoveryView) && !notificationDay && !planReading);
  const splitChapters = true;
  // Checking a row changes progress, not the navigation or the selected date.
  // Rebuild this snapshot only when entering/leaving recovery or its schedule changes.
  const navigationDays = useMemo(() => useRecoveryView
    ? getRecoveryNavigationDays(group, member.id, today, recoveryPortions)
    : group.planDays, [useRecoveryView, recoveryPortions]);
  useEffect(() => {
    // Reconcile cached startup data once, after both server sync and legacy
    // chapter import. Later saves/refreshes must not move an interacted-with card.
    if (startupPositionSettled.current || !promptReady || !chaptersReady || savingProgress) return;
    startupPositionSettled.current = true;
    const linkedDay = reminderReadingDay(group, window.location.search);
    if (linkedDay) {
      setNotificationDay(linkedDay);
      setSelectedIndex(group.planDays.findIndex(day => day.id === linkedDay.id));
      return;
    }
    const next = getDailyReadingDay(group, member.id, today);
    setSelectedIndex(Math.max(0, group.planDays.findIndex(day => day.id === next?.id)));
    if (useRecoveryView) {
      const firstUnread = recoveryPortions.find(portion => !isReadingDateComplete(
        portion.day, progress, portion, readChapters, chapterMarks,
      ));
      recoveryHomeDayId.current = firstUnread?.day.id ?? currentPortion?.day.id ?? null;
      setBrowsedRecoveryDayId(firstUnread && firstUnread.day.id !== currentPortion?.day.id ? firstUnread.day.id : null);
    }
  }, [promptReady, chaptersReady, savingProgress, group, member.id, today, useRecoveryView,
    recoveryPortions, currentPortion, progress, readChapters, chapterMarks]);
  const browsedPortion = recoveryPortions.find(portion => portion.day.id === browsedRecoveryDayId);
  const historicalDay = useRecoveryView
    ? navigationDays.find(day => day.id === browsedRecoveryDayId &&
        !recoveryPortions.some(portion => portion.day.id === day.id))
    : undefined;
  // Standard days show their actual checked and unchecked chapters. Recovery
  // keeps its separately frozen assignments and extras.
  const normalPortion = useMemo(() => selectedDay
    ? getStandardReadingPortion(selectedDay, progress, {}, {}) : undefined,
    [selectedDay?.id, useRecoveryView, promptReady, planReading, chaptersReady]);
  const displayedDay = useRecoveryView
    ? (browsedPortion?.day ?? historicalDay ?? currentPortion?.day)
    : normalPortion?.day;
  const isRecoveryPortion = Boolean(useRecoveryView && displayedDay && displayedDay.id === currentPortion?.day.id);
  const isForecast = Boolean(useRecoveryView && browsedPortion && !isRecoveryPortion);
  const displayedIndex = useRecoveryView
    ? (displayedDay ? Math.max(0, navigationDays.findIndex(day => day.id === displayedDay.id)) : initialIndex)
    : selectedIndex;
  function selectDay(index: number) {
    if (finalWrite.current) return;
    startupPositionSettled.current = true;
    if (finishedRecoveryView && !recoveryActive && !planReading) {
      const nextUnread = group.planDays.findIndex(day => day.id === getNextDay(group, member.id)?.id);
      const sourceId = navigationDays[index]?.segments[0]?.id;
      const sourceIndex = group.planDays.findIndex(day => day.segments.some(segment => segment.id === sourceId));
      setSelectedIndex(index > displayedIndex && nextUnread >= 0 ? nextUnread : Math.max(0, sourceIndex));
      setFinishedRecoveryView(false);
      setBrowsedRecoveryDayId(null);
      return;
    }
    if (!useRecoveryView) { setSelectedIndex(index); return; }
    const day = navigationDays[index];
    if (day) setBrowsedRecoveryDayId(day.id === currentPortion?.day.id ? null : day.id);
  }
  const displayedProgress = { ...progress };
  const selectedPortion = isRecoveryPortion ? currentPortion : isForecast ? browsedPortion : !useRecoveryView ? normalPortion : undefined;
  const displayedChapters = Object.fromEntries((displayedDay?.segments ?? []).map(segment => {
    const original = group.planDays.flatMap(day => day.segments).find(item => item.id === segment.id) ?? segment;
    const labels = readingChapters(original);
    const indices = selectedPortion?.chapterIndices[segment.id] ?? labels.map((_, index) => index);
    return [segment.id, indices.map(index => ({ label: labels[index], index,
      completed: Boolean(progress[segment.id]) || isRecoveryChapterRead(readChapters, chapterMarks, segment.id, index),
    }))];
  }));
  if (selectedPortion) {
    for (const segment of selectedPortion.day.segments) {
      const indices = selectedPortion.chapterIndices[segment.id];
      if (progress[segment.id] || indices.every(index => isRecoveryChapterRead(readChapters, chapterMarks, segment.id, index))) {
        displayedProgress[segment.id] = progress[segment.id] || "local";
      } else delete displayedProgress[segment.id];
    }
  }
  const displayedExtra = isRecoveryPortion ? extra : isForecast ? browsedPortion?.extra : undefined;
  const extraComplete = Boolean(displayedExtra && (
    progress[displayedExtra.segmentId] ||
    isRecoveryChapterRead(readChapters, chapterMarks, displayedExtra.segmentId, displayedExtra.chapterIndex)
  ));
  const baseComplete = Boolean(displayedDay && displayedDay.segments.every(segment => displayedProgress[segment.id]));
  async function toggleChapterSelection(
    segmentId: string, indices: number[], completed: boolean, dailyExtra = false, optimistic = true,
  ) {
    const previousReading = dailyReading;
    const previousDailyStorage = localStorage.getItem(dailyKey);
    onError("");
    try {
      if (optimistic && dailyExtra && extra) {
        const reading = { reading: extra, completed };
        setDailyReading(reading);
        localStorage.setItem(dailyKey, JSON.stringify(reading));
      }
      if (displayedExtra?.segmentId === segmentId && completed && displayedDay) {
        await onWaitForSegments(displayedDay.segments.filter(segment => progress[segment.id]).map(segment => segment.id));
      }
      await onToggle(segmentId, completed, optimistic, indices);
      if (!optimistic && dailyExtra && extra) {
        const reading = { reading: extra, completed };
        setDailyReading(reading);
        localStorage.setItem(dailyKey, JSON.stringify(reading));
      }
    } catch {
      if (!activeView.current) return;
      if (dailyExtra) {
        setDailyReading(previousReading);
        try {
          if (previousDailyStorage === null) localStorage.removeItem(dailyKey);
          else localStorage.setItem(dailyKey, previousDailyStorage);
        } catch { /* State still rolls back. */ }
      }
      onError("Nie udało się zapisać zmiany. Spróbuj ponownie.");
    }
  }
  async function saveFinalReading(id: string, save: () => Promise<void>) {
    if (finalWrite.current) return;
    finalWrite.current = true;
    setFinalReadingId(id);
    try { await save(); }
    finally {
      finalWrite.current = false;
      if (activeView.current) setFinalReadingId("");
    }
  }
  async function toggleExtra() {
    startupPositionSettled.current = true;
    if (finalWrite.current || !displayedExtra || recoveryBusy || (!extraComplete && !baseComplete)) return;
    setRecoveryBusy(true);
    try {
      const save = () => toggleChapterSelection(displayedExtra.segmentId, [displayedExtra.chapterIndex], !extraComplete, isRecoveryPortion, extraComplete || displayedExtra.chapterCount > 1);
      if (!extraComplete) await saveFinalReading("extra", save);
      else await save();
    } finally { if (activeView.current) setRecoveryBusy(false); }
  }
  async function setPortionCompleted(completed: boolean) {
    if (!active || !displayedDay || !promptReady || !chaptersReady || finalWrite.current || savingProgress || recoveryBusy) return;
    startupPositionSettled.current = true;
    await saveFinalReading("portion", async () => {
      try {
        if (useRecoveryView && currentPortion && !dailyPortion) {
          localStorage.setItem(portionKey, JSON.stringify(currentPortion));
          setDailyPortion(currentPortion);
        }
        for (const [segmentId, chapters] of Object.entries(displayedChapters)) {
          if (!activeView.current) return;
          const changed = chapters.filter(chapter => chapter.completed !== completed).map(chapter => chapter.index);
          if (changed.length) await onToggle(segmentId, completed, false, changed);
        }
        if (activeView.current && displayedExtra && extraComplete !== completed) {
          await onToggle(displayedExtra.segmentId, completed, false, [displayedExtra.chapterIndex]);
          if (isRecoveryPortion && extra) {
            const reading = { reading: extra, completed };
            setDailyReading(reading);
            localStorage.setItem(dailyKey, JSON.stringify(reading));
          }
        }
      } catch {
        if (activeView.current) onError("Nie udało się zapisać całej porcji. Sprawdź zaznaczenia i spróbuj ponownie.");
      }
    });
  }
  async function toggleDisplayedSegment(segmentId: string, chapterIndex?: number) {
    if (finalWrite.current) return;
    startupPositionSettled.current = true;
    const original = group.planDays.flatMap(day => day.segments).find(segment => segment.id === segmentId);
    if (!original) return;
    if (useRecoveryView && currentPortion && !dailyPortion) {
      localStorage.setItem(portionKey, JSON.stringify(currentPortion));
      setDailyPortion(currentPortion);
    }
    const allIndices = readingChapters(original).map((_, index) => index);
    const indices = chapterIndex === undefined ? selectedPortion?.chapterIndices[segmentId] ?? allIndices : [chapterIndex];
    const completed = chapterIndex === undefined ? !Boolean(displayedProgress[segmentId])
      : !(progress[segmentId] || isRecoveryChapterRead(readChapters, chapterMarks, segmentId, chapterIndex));
    const finishesSegment = (selectedPortion?.chapterIndices[segmentId] ?? allIndices).every(index =>
      indices.includes(index) || progress[segmentId] || isRecoveryChapterRead(readChapters, chapterMarks, segmentId, index));
    const finishesDay = completed && finishesSegment && Boolean(displayedDay?.segments.every(segment =>
      segment.id === segmentId || displayedProgress[segment.id])) && (!displayedExtra || extraComplete);
    const save = async () => {
      if (indices.length === allIndices.length && !isRecoveryPortion && !isForecast && !readChapters[segmentId] && !chapterMarks[segmentId]?.length) {
        try { await onToggle(segmentId, completed, !finishesDay); }
        catch { onError("Nie udało się zapisać zmiany. Spróbuj ponownie."); }
      } else {
        await toggleChapterSelection(segmentId, indices.length ? indices : allIndices, completed, false, !finishesDay);
      }
    };
    if (finishesDay) await saveFinalReading(chapterIndex === undefined ? segmentId : `${segmentId}:${chapterIndex}`, save);
    else await save();
  }
  function changeRecovery(start: string) {
    startupPositionSettled.current = true;
    if (start && !canStartRecovery(week.overdueReadings) && !(flags.comeback && week.overdueReadings)) return;
    if (finalWrite.current) return;
    if (Boolean(start) !== Boolean(recoveryStart)) track(start ? "catchup_enabled" : "catchup_disabled");
    hadRecoverySession.current = Boolean(start && week.overdueReadings > 0);
    if (start) localStorage.setItem(recoveryDayKey, today);
    else localStorage.removeItem(recoveryDayKey);
    recoveryHomeDayId.current = start ? `recovery:${today}` : null;
    setFinishedRecoveryView(false);
    setPlanReading(false);
    setNotificationDay(undefined);
    setDailyReading(null);
    localStorage.removeItem(dailyKey);
    localStorage.removeItem(`${dailyKey}:day`);
    localStorage.removeItem(scheduleKey);
    localStorage.removeItem(portionKey);
    setDailySchedule(undefined);
    setDailyPortion(undefined);
    if (start) {
      // Activation uses the latest progress, even if this view was opened earlier.
      setBrowsedRecoveryDayId(null);
      setRecoveryDayAnchor(getNextDay(group, member.id)?.id ?? "");
      localStorage.setItem(recoveryKey, start);
    } else {
      setSelectedIndex(Math.max(0, group.planDays.findIndex(day => day.segments.some(segment => segment.id === displayedDay?.segments[0]?.id))));
      setBrowsedRecoveryDayId(null);
      localStorage.removeItem(recoveryKey);
    }
    setRecoveryStart(start);
  }
  const showRecoveryControl = canStartRecovery(week.overdueReadings) || recoveryActive;
  const showChoices = Boolean(flags.comeback && actions && week.overdueReadings > 0 && !home.planComplete);
  const allowChoices = !pause && showChoices && (!flags.oneSuggestion || !onboardingOffer);
  const previewPortions = recoveryStart ? recoveryPortions : showRecoveryControl || showChoices
    ? projectRecoveryPortions(group, member.id, today, readChapters, getNextDay(group, member.id)?.id ?? "", undefined, chapterMarks)
    : [];
  const showReading = Boolean(displayedDay);
  const portionCompleted = baseComplete && (!displayedExtra || extraComplete);
  const lastViewed = useRef("");
  const previousPortion = useRef({ id: "", complete: false });
  const portionId = displayedDay?.id ?? "";
  useEffect(() => {
    if (!active || !promptReady || !chaptersReady || !portionId) return;
    if (flags.readingAnalytics && lastViewed.current !== portionId) {
      countEvent("reading_viewed");
      lastViewed.current = portionId;
    }
    const previous = previousPortion.current;
    if (flags.readingAnalytics && previous.id === portionId && !previous.complete &&
        portionCompleted && !savingProgress) countEvent("portion_completed");
    if (!savingProgress) previousPortion.current = { id: portionId, complete: portionCompleted };
  }, [active, promptReady, chaptersReady, flags.readingAnalytics, portionId, portionCompleted, savingProgress]);
  const visibleChapters = Object.values(displayedChapters).flat();
  const portionTotal = (splitChapters ? visibleChapters.length : displayedDay?.segments.length ?? 0) + (displayedExtra ? 1 : 0);
  const portionDone = (splitChapters ? visibleChapters.filter(chapter => chapter.completed).length
    : displayedDay?.segments.filter(segment => displayedProgress[segment.id]).length ?? 0) + (extraComplete ? 1 : 0);
  const nextDay = getNextDay(group, member.id);
  const nextUnread = group.planDays.findIndex(day => day.id === nextDay?.id);
  const recoveryReturnDayId = recoveryHomeDayId.current ?? recoveryPortions.find(portion =>
    !isReadingDateComplete(portion.day, progress, portion, readChapters, chapterMarks))?.day.id ?? currentPortion?.day.id;
  const returnIndex = useRecoveryView
    ? navigationDays.findIndex(day => day.id === recoveryReturnDayId)
    : nextUnread;
  const returnToRecovery = Boolean(recoveryActive && (notificationDay || planReading));
  const showReturn = returnToRecovery || (returnIndex >= 0 && displayedIndex !== returnIndex);
  function returnToReading() {
    startupPositionSettled.current = true;
    if (returnToRecovery) {
      setNotificationDay(undefined);
      setPlanReading(false);
      setBrowsedRecoveryDayId(recoveryReturnDayId === currentPortion?.day.id ? null : recoveryReturnDayId ?? null);
    } else {
      setPlanReading(false);
      selectDay(returnIndex);
    }
  }

  const allSegments = (group.personalProjection?.original ?? group).planDays.flatMap(day => day.segments);
  const overallPercent = calculateProgressPercent(allSegments.filter(segment => progress[segment.id]).length, allSegments.length);
  const visibleStart = Math.max(0, Math.min(displayedIndex - 2, navigationDays.length - 5));
  const visibleDates = navigationDays.slice(visibleStart, visibleStart + 5);
  function dateComplete(day: PlanDay) {
    if (day.id === displayedDay?.id) return portionCompleted;
    const portion = useRecoveryView ? recoveryPortions.find(item => item.day.id === day.id) : undefined;
    return isReadingDateComplete(day, progress, portion, readChapters, chapterMarks);
  }
  function closeRecoveryDetails() {
    setRecoveryDetailsOpen(false);
    recoveryTrigger.current?.focus();
  }
  const dayWord = (count: number) => count === 1 ? "dzień" : "dni";
  const summary = (
      <section className="reading-summary" aria-label="Podsumowanie planu">
        <div className="reading-stat">
          <div className="reading-progress-donut" role="progressbar" aria-label="Postęp całego planu"
            aria-valuenow={overallPercent} aria-valuemin={0} aria-valuemax={100}
            style={{ "--value": `${overallPercent * 3.6}deg` } as React.CSSProperties}>
            <strong>{formatProgressPercent(overallPercent)}%</strong>
          </div>
        </div>
        <div className={`reading-stat reading-status ${recoveryActive ? "is-current" : week.overdueReadings ? "is-behind" : "is-current"}`}>
          <div data-testid="reading-balance" className="reading-balance" aria-live="polite">
            {finalReadingId ? <strong className="reading-on-track">Zapisuję dzień…</strong> : recoveryActive && week.overdueReadings === 0 ? <strong className="reading-on-track">Dokończ dzisiejszą porcję</strong> : recoveryActive ? <>
                <span>Do nadrobienia</span><strong data-testid="recovery-remaining-readings">{week.overdueReadings}</strong><span>{dayWord(week.overdueReadings)}</span>
              </>
              : week.overdueReadings > 0 ? <>
                <span>Zaległość</span><strong data-testid="overdue-readings">{week.overdueReadings}</strong><span>{dayWord(week.overdueReadings)}</span>
              </> : week.aheadReadings > 0 ? <>
                <span>Do przodu</span><strong data-testid="ahead-readings">{week.aheadReadings}</strong><span>{dayWord(week.aheadReadings)}</span>
              </> : <strong className="reading-on-track">{home.notStarted && !home.planComplete ? "Przed startem" : "Na bieżąco"}</strong>}
          </div>
          {showRecoveryControl && (!showChoices || recoveryActive) && !home.planComplete && <button ref={recoveryTrigger} type="button" className="link-button reading-recovery-link"
            disabled={Boolean(finalReadingId)}
            onClick={() => recoveryStart ? changeRecovery("") : setRecoveryDetailsOpen(true)}>
            {recoveryStart ? "Wyłącz nadrabianie" : "Nadrabianie"}
          </button>}
        </div>
      </section>
  );
  const nextRecovery = flags.daily && useRecoveryView && recoveryActive ? recoveryPortions.find(item =>
    !isReadingDateComplete(item.day, progress, item, readChapters, chapterMarks)) : undefined;
  const nextDate = nextRecovery?.day.date ?? nextDay?.date;
  const nextIndex = nextRecovery ? navigationDays.findIndex(d => d.id === nextRecovery.day.id) : nextUnread;
  const done = !pause && flags.daily && portionCompleted && !home.planComplete && !savingProgress && !finalReadingId &&
    displayedDay && (displayedDay.date === today || isRecoveryPortion || (displayedDay.date < today && nextDate && nextDate > displayedDay.date));
  const portionTitle = pause ? "Twoje czytanie" : displayedDay?.date === today ? "Twoje czytanie na dziś" :
    displayedDay && displayedDay.date > today ? "Czytanie z wyprzedzeniem" : "Twoje czytanie";

  return (
    <div className={flags.focus ? "reading-home ux-focus" : "reading-home"}>
      {readingTitle ?? <PageTitle title={group.name} />}
      {!flags.focus && summary}
      {allowChoices && actions && <ReturnChoices group={group} member={member} today={today}
        estimate={getRecoveryEstimate(previewPortions)?.date} active={recoveryActive}
        disabled={savingProgress || !!finalReadingId || !promptReady}
        change={recover => {
          if (recover) { if (!recoveryActive) changeRecovery(today); else returnToReading(); }
          else { changeRecovery(""); setSelectedIndex(Math.max(0, nextUnread)); }
        }}
        resume={async () => {
          await actions.resume();
          changeRecovery("");
        }} />}
      {skippedSegmentIds(group, member.id).size > 0 && <p className="personal-start-notice">Czytasz od miejsca grupy. Wcześniejsze fragmenty są pominięte; możesz je włączyć w zakładce Plan. Procent dotyczy całego planu.</p>}
      {flags.finish && home.planComplete && actions ? <PlanFinish group={group} member={member} {...actions} /> : home.planComplete ? (
        <section className="reading-state is-finished" role="status"><Icon name="check" size={28} /><h2>{skippedSegmentIds(group, member.id).size ? "Twój zakres ukończony" : "Plan ukończony"}</h2></section>
      ) : !pause && home.notStarted ? (
        <section className="reading-state" role="status"><Icon name="book" size={28} /><div><h2>Plan jeszcze się nie rozpoczął</h2>
          <p>Pierwsze czytanie grupy przypada <time dateTime={home.startDate}>{formatPolishDate(home.startDate, "shortYear")}</time>. Możesz zacząć wcześniej.</p></div></section>
      ) : null}
      {!pause && flags.timeline && actions && !home.planComplete && (!flags.oneSuggestion || (!allowChoices && !onboardingOffer && !done)) && <StageNote group={group} member={member} today={today} reminders={actions.reminders} />}
      {done && <section className="ux-box ux-done" role="status">
        <h2>{displayedDay.date === today && (!nextDate || nextDate > today || isRecoveryPortion) ? "Na dziś gotowe" : "Porcja przeczytana"}</h2>
        <p>Przeczytano {portionTotal} z {portionTotal}.{nextDate && ` Następna porcja — ${formatPolishDate(nextDate)}.`}</p>
        {nextIndex >= 0 && nextIndex !== displayedIndex && <button className="small-button" onClick={() => selectDay(nextIndex)}>Czytaj dalej</button>}
      </section>}
      {flags.focus && displayedDay && !done && !home.planComplete && <div className="ux-line ux-reading-title">
        <h2>{portionTitle}</h2><span>{portionDone} z {portionTotal}</span></div>}
      {showReading && displayedDay && <section className="reading-focus" aria-label="Wybrane czytanie" tabIndex={-1}>
        <DayCard day={displayedDay} progress={displayedProgress} onToggle={toggleDisplayedSegment} restDay={!pause && home.restDay && !flags.timeline}
          afterSchedule={!pause && home.scheduleEnded && !home.planComplete}
          chapters={displayedChapters} splitChapters={splitChapters}
          pendingReading={finalReadingId} disabled={Boolean(finalReadingId)}
          bibleEdition={flags.bibleLinks && bibleEdition ? bibleEdition : undefined}
          onBibleOpened={() => track("bible_opened")}
          header={<header className="reading-card-head">
            <div className="reading-head-date">
              {flags.portionCheckbox && <PortionCheckbox total={portionTotal} done={portionDone}
                disabled={!promptReady || !chaptersReady || savingProgress || !!finalReadingId || recoveryBusy}
                change={completed => { void setPortionCompleted(completed); }} />}
              {unscheduled(displayedDay) ? <strong>Czytanie {displayedIndex + 1}</strong> : <time dateTime={displayedDay.date}>{new Intl.DateTimeFormat("pl-PL", { weekday: "short", day: "numeric", month: "long" }).format(new Date(`${displayedDay.date}T12:00:00`))}</time>}
            </div>
            <div className="reading-head-actions">
              {showReturn && <button type="button" className="reading-return" aria-label="Wróć do swojego miejsca"
                disabled={Boolean(finalReadingId)}
                title="Wróć do swojego miejsca" onClick={returnToReading}><Icon name={returnIndex < displayedIndex ? "double-left" : "double-right"} size={20} /></button>}
              <span aria-live="polite">{portionCompleted ? <span className="reading-finished">Przeczytane</span>
                : <span aria-label="Postęp wybranego czytania">{portionDone}/{portionTotal}</span>}</span>
            </div>
          </header>}
          extraReading={displayedExtra ? { reading: displayedExtra, completed: extraComplete,
            disabled: Boolean(finalReadingId) || recoveryBusy || (!baseComplete && !extraComplete), onToggle: toggleExtra } : undefined}
        />
      </section>}
      {navigationDays.length > 0 && <nav className="reading-navigation" aria-label="Przeglądaj czytania" data-selected-index={displayedIndex} data-reading-count={navigationDays.length}>
        <button type="button" aria-label="Poprzednie" disabled={Boolean(finalReadingId) || displayedIndex === 0} onClick={() => selectDay(displayedIndex - 1)}><Icon name="left" size={18} /></button>
        <div className="reading-date-strip">
          {visibleDates.map((day, index) => { const complete = dateComplete(day), selected = displayedIndex === visibleStart + index;
            return <button type="button" key={day.id} className={`reading-date ${complete ? "complete" : ""}`} data-day-id={day.id}
              data-complete={complete} aria-pressed={selected} aria-label={`${unscheduled(day) ? `Czytanie ${visibleStart + index + 1}` : formatPolishDate(day.date)}${complete ? ", przeczytane" : ""}`}
              disabled={Boolean(finalReadingId)}
              onClick={() => selectDay(visibleStart + index)}>
              {unscheduled(day) ? <><small>Nr</small><strong>{visibleStart + index + 1}</strong></> : <>
              <small>{new Intl.DateTimeFormat("pl-PL", { weekday: "short" }).format(new Date(`${day.date}T12:00:00`)).replace(".", "")}</small>
              <strong>{new Date(`${day.date}T12:00:00`).getDate()}</strong></>}{complete && <Icon name="check" size={11} />}
            </button>;
          })}
        </div>
        <button type="button" aria-label="Następne" disabled={Boolean(finalReadingId) || displayedIndex >= navigationDays.length - 1} onClick={() => selectDay(displayedIndex + 1)}><Icon name="right" size={18} /></button>
      </nav>}
      {flags.focus && summary}
      <RecoveryPrompt credentials={credentials} overdue={week.overdueReadings} enabled={recoveryActive || home.planComplete}
        ready={promptReady} active={active && !pause && !allowChoices} open={recoveryDetailsOpen} example={previewPortions[0]}
        onOpen={() => setRecoveryDetailsOpen(true)} onClose={closeRecoveryDetails} onEnable={() => changeRecovery(today)} />
    </div>
  );
}

function PlanView({
  group,
  member,
  onIncludeSkipped,
  onOpenReading,
  tools,
}: {
  tools?: ReactNode;
  group: Group;
  member: Member;
  onOpenReading: (dayId: string) => void;
  onIncludeSkipped: () => Promise<void>;
}) {
  const [returnBusy, setReturnBusy] = useState(false);
  const [returnError, setReturnError] = useState("");
  const [confirmReturn, setConfirmReturn] = useState(false);
  const skipped = skippedSegmentIds(group, member.id);
  const skippedDays = group.planDays.filter(day => day.segments.some(segment => skipped.has(segment.id))).length;
  async function returnToBeginning() {
    setReturnBusy(true); setReturnError("");
    try { await onIncludeSkipped(); setConfirmReturn(false); }
    catch { setReturnError("Nie udało się włączyć pominiętych czytań. Spróbuj ponownie."); }
    finally { setReturnBusy(false); }
  }
  const progress = group.progress[member.id] ?? {};
  const week = getReadingWeekSummary(group, member.id, todayIso());
  const total = group.planDays.flatMap((day) => day.segments).length;
  const completed = Object.keys(progress).length;
  const percent = calculateProgressPercent(completed, total);
  const startDate = firstGroupReadingDate(group);
  const calendar = pausedCalendar(group);
  const endDate = calendar.at(-1)?.date ?? group.startDate;
  const indefinite = activePause(group, todayIso())?.until === null;
  return (
    <>
      <PageTitle title="Plan" meta={`${group.planDays.length} dni · plan grupy`} />
      <section className="plan-dates">
        <div>
          <span>Start</span>
          <strong>{formatPolishDate(startDate, "shortYear")}</strong>
        </div>
        <div>
          <span>Koniec</span>
          <strong>{indefinite ? "Po wznowieniu" : formatPolishDate(endDate, "shortYear")}</strong>
        </div>
      </section>
      <div className="plan-overview">
        <div className="plan-overview-label">
          <span>Cały plan</span>
          <strong>{formatProgressPercent(percent)}%</strong>
        </div>
        <div className="wide-progress" role="progressbar" aria-label="Postęp całego planu" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percent}%` }} />
        </div>
      </div>
      {!indefinite && <section className="reading-week" aria-label="Postęp tygodnia">
        <div><span>{week.weeklyTotal > 0 && week.weeklyCompleted === week.weeklyTotal ? "Tydzień ukończony" : "W tym tygodniu"}</span>
          <strong data-testid="weekly-readings">{week.weeklyTotal
            ? `${week.weeklyCompleted} z ${week.weeklyTotal} czytań`
            : "Brak zaplanowanych czytań"}</strong></div>
        {week.weeklyTotal > 0 && <div className="reading-week-track" role="progressbar" aria-label="Ukończone czytania w tym tygodniu"
          aria-valuenow={week.weeklyCompleted} aria-valuemin={0} aria-valuemax={week.weeklyTotal}>
          {Array.from({ length: week.weeklyTotal }, (_, index) => <span key={index} className={index < week.weeklyCompleted ? "done" : ""} />)}
        </div>}
      </section>}
      {skippedDays > 0 && <section className="personal-start-notice" aria-label="Pominięte czytania">
        <p>Pominięte czytania: {skippedDays}. Nie są zaliczone ani zaległe. Procent dotyczy całego planu.</p>
        {!confirmReturn ? <button type="button" className="small-button" onClick={() => setConfirmReturn(true)}>Włącz pominięte czytania</button>
          : <><p>Wcześniejsze nieprzeczytane czytania staną się zaległościami. Własne miejsce wróci do pierwszego nieprzeczytanego fragmentu. Zachowasz zapisany postęp. Nadrabianie możesz włączyć w Czytaj.</p>
            <button type="button" className="small-button" disabled={returnBusy} onClick={returnToBeginning}>{returnBusy ? "Zapisywanie…" : "Potwierdź powrót do początku"}</button>
            <button type="button" className="link-button" disabled={returnBusy} onClick={() => setConfirmReturn(false)}>Anuluj</button></>}
        {returnError && <p role="alert">{returnError}</p>}
      </section>}
      {tools}
      <section className="plan-days">
        {calendar.map((day) => {
          const completed = day.segments.filter(
            (segment) => progress[segment.id],
          ).length;
          return (
            <button
              type="button"
              data-day-id={day.id}
              onClick={() => onOpenReading(day.id)}
              aria-label={`Otwórz czytanie: ${indefinite && day.date > todayIso() ? day.index + 1 : formatPolishDate(day.date)}, ${day.segments.map(segment => segment.label).join(" · ")}`}
              className={`plan-day-row ${
                completed === day.segments.length ? "complete" : ""
              }`}
              key={day.id}
            >
              <strong>{indefinite && day.date > todayIso() ? `Nr ${day.index + 1}` : formatPolishDate(day.date, "short")}</strong>
              <span>
                {day.segments.map((segment) => segment.label).join(" · ")}
              </span>
              <b>
                {completed === 0 && day.segments.every(segment => skipped.has(segment.id)) ? "Pominięte" : `${completed}/${day.segments.length}`}
              </b>
            </button>
          );
        })}
      </section>
    </>
  );
}

function GroupView({ group, member, onInvite, open, access }: {
  open: (target: Shortcut) => void; access: ReactNode;
  group: Group;
  member: Member;
  onInvite: () => void;
}) {
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const today = todayIso();
  const flags = useUx();
  const beforeStart = today < firstGroupReadingDate(group);
  const count = group.members.length;
  const people = count === 1 ? "osoba" : new Intl.PluralRules("pl-PL").select(count) === "few" ? "osoby" : "osób";
  const ranking = flags.community ? [] : group.members
    .map((person) => ({
      ...person,
      metrics: person.dailySummary ? { ...getMemberMetrics(group, person.id, today),
        progressPercent: person.dailySummary.percent, paceDays: 0 } : getMemberMetrics(group, person.id, today),
    }))
    .sort(
      (a, b) =>
        (member.isAdmin || !group.members.some(m => m.dailySummary) ? b.metrics.paceDays - a.metrics.paceDays : 0) ||
        b.metrics.progressPercent - a.metrics.progressPercent,
    );

  return (
    <>
      <PageTitle
        title="Grupa"
        meta={`${count} ${people} · ${formatPolishDate(today, "shortYear")}`}
        action={
          member.isAdmin ? (
            <button className="small-button" onClick={onInvite}>
              <Icon name="plus" size={17} /> Zaproś
            </button>
          ) : undefined
        }
      />
      {member.isAdmin && <div className="group-analytics-controls group-analytics-nav" role="group" aria-label="Widoki grupy">
        <button type="button" className="small-button" aria-pressed={!analyticsOpen} onClick={() => setAnalyticsOpen(false)}>Uczestnicy</button>
        <button type="button" className="small-button" aria-pressed={analyticsOpen} onClick={() => {
          if (!analyticsOpen) trackGroupAnalytics(group, "open");
          setAnalyticsOpen(true);
        }}>Analityka</button>
      </div>}
      {member.isAdmin && analyticsOpen ? <GroupAnalytics group={group} today={today} /> : <>
      {flags.admin && member.isAdmin && <AdminOverview group={group} member={member} today={today} open={open} />}
      {access}
      {flags.community ? <Community group={group} member={member} today={today} /> :
      <section className="simple-list" aria-label="Postęp grupy">
        {ranking.map((person, index) => (
          <MemberRow key={person.id} group={group} member={member} person={person} today={today}>
            <span className="rank-number">{index + 1}</span>
            <span className="simple-avatar" style={{ background: person.color }}>
              {initials(person.name)}
            </span>
            <div>
              <strong>
                {person.name}
                {person.id === member.id && <small> Ty</small>}
              </strong>
              <span>
                {formatProgressPercent(person.metrics.progressPercent)}% planu
              </span>
              <span className="member-progress" aria-hidden="true">
                <i style={{ width: `${person.metrics.progressPercent}%` }} />
              </span>
            </div>
            <div className="member-actions">
              <b
                className={`pace-${getPaceTone(person.metrics.paceDays)}`}
              >
                {person.dailySummary ? person.dailySummary.status : formatMemberPace(person.metrics, beforeStart)}
              </b>
            </div>
          </MemberRow>
        ))}
      </section>}
      </>}
    </>
  );
}

function GroupMembersSettings({ credentials, group, member, onRemove, onRoleChange, busyMember }: {
  credentials: Credentials;
  group: Group;
  member: Member;
  onRemove: (person: Member) => void;
  onRoleChange: (memberId: string, isAdmin: boolean) => Promise<void>;
  busyMember: string;
}) {
  const [managedId, setManagedId] = useState<string | null>(null);
  const managedPerson = group.members.find(person => person.id === managedId);
  const memberNames = group.members.map(person => normalizePersonName(person.name));

  return (
    <>
      <GroupAccessHint key={`${group.id}:${member.id}`} group={group} member={member} />
      <ul className="settings-card settings-members" aria-label="Osoby w grupie">
        {group.members.map((person, index) => <li className="settings-member" key={person.id}>
          <span className="simple-avatar" style={{ background: person.color }}>{initials(person.name)}</span>
          <div className="settings-member-profile">
            <strong>{person.name}{person.id === member.id && <small> · Ty</small>}</strong>
            <span>{person.isAdmin ? "Administrator" : "Uczestnik"}
              {memberNames.some((name, other) => other !== index && name === memberNames[index]) &&
                ` · ${formatProgressPercent(getMemberMetrics(group, person.id).progressPercent)}% planu`}
            </span>
          </div>
          {person.id !== member.id && <div className="settings-member-actions">
            <button type="button" className="small-button manage-member-button"
              aria-label={`Zarządzaj profilem ${person.name}`} onClick={() => setManagedId(person.id)}>Zarządzaj</button>
            {!person.isAdmin && <button type="button" className="remove-member-button" disabled={Boolean(busyMember)}
              onClick={() => onRemove(person)} aria-label={`Usuń ${person.name}`}>
              <Icon name="trash" size={16} />
            </button>}
          </div>}
        </li>)}
      </ul>
      {managedPerson && <MemberAccessModal
        key={managedPerson.id}
        credentials={credentials}
        person={managedPerson}
        progressPercent={formatProgressPercent(getMemberMetrics(group, managedPerson.id).progressPercent)}
        onRoleChange={onRoleChange}
        onClose={() => setManagedId(null)}
        copyText={copyText}
        renderQr={(value) => <QrCode value={value} label="Kod QR do przywrócenia dostępu" />}
      />}
    </>
  );
}

type SettingsPage = "pause" | "overview" | "plan" | "days" | "reminders" | "access" | "transfer" | "recovery" | "logout" | "app" | "bible" | "members" | "groupPlan";

const settingsTitles: Record<Exclude<SettingsPage, "overview">, string> = {
  plan: "Informacje o planie",
  days: "Moje dni czytania",
  pause: "Pauza w planie grupy",
  reminders: "Powiadomienia o czytaniu",
  access: "Dostęp i urządzenia",
  transfer: "Połącz inne urządzenie",
  recovery: "Odzyskiwanie dostępu",
  logout: "Wyloguj z tego planu",
  app: "Aplikacja",
  bible: "Linki do Biblii",
  members: "Osoby i uprawnienia",
  groupPlan: "Plan grupy",
};

function SettingsRow({ label, note, icon, target, onClick, dialog, disabled, danger }: {
  label: string;
  note?: string;
  icon: IconName;
  target?: SettingsPage;
  onClick: () => void;
  dialog?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  const id = useId();
  return (
    <button type="button" className={`settings-row-button${danger ? " settings-row-danger" : ""}`} onClick={onClick}
      aria-labelledby={id} aria-describedby={note ? `${id}-note` : undefined} aria-haspopup={dialog ? "dialog" : undefined}
      data-settings-target={target} disabled={disabled}>
      <span className="settings-row-icon"><Icon name={icon} size={19} /></span>
      <span className="settings-row-copy">
        <strong id={id}>{label}</strong>
        {note && <span id={`${id}-note`}>{note}</span>}
      </span>
      <Icon name="right" size={17} />
    </button>
  );
}

function SettingsView({
  credentials, group, member, onLeave, planPicker, planName, page: requestedPage, onNavigate, onRemove, onRoleChange, busyMember,
  onProfileSync, theme, onThemeChange, savingProgress, onReplace, bibleSettings, bibleSummary,
}: {
  credentials: Credentials;
  group: Group;
  member: Member;
  onLeave: () => void;
  planPicker?: ReactNode;
  planName?: ReactNode;
  bibleSettings?: ReactNode;
  bibleSummary: string;
  page: SettingsPage;
  onNavigate: (page: SettingsPage) => void;
  onRemove: (person: Member) => void;
  onRoleChange: (memberId: string, isAdmin: boolean) => Promise<void>;
  busyMember: string;
  onProfileSync?: () => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  savingProgress: boolean;
  onReplace: (group: Group) => void;
}) {
  const adminPage = requestedPage === "pause" || requestedPage === "groupPlan" || requestedPage === "members";
  const page = (adminPage && !member.isAdmin) || (requestedPage === "bible" && !bibleSettings) ? "overview" : requestedPage;
  const account = useAccount();
  const onOverview = page === "overview";
  const parent = page === "transfer" || page === "recovery" || page === "logout" ? "access" : "overview";
  const onboarding = useOnboarding();
  const [reminderSummary, setReminderSummary] = useState("Godzina i powiadomienia na tym urządzeniu");
  const layout = useRef<HTMLDivElement>(null);
  const previousPage = useRef<SettingsPage>(page);
  const restoreFocus = useRef<SettingsPage | null>(null);

  function back() {
    restoreFocus.current = page;
    onNavigate(parent);
  }

  useLayoutEffect(() => {
    if (previousPage.current === page) return;
    previousPage.current = page;
    const trigger = restoreFocus.current && layout.current?.querySelector<HTMLButtonElement>(`[data-settings-target="${restoreFocus.current}"]`);
    restoreFocus.current = null;
    if (trigger && !trigger.disabled) trigger.focus();
    else layout.current?.querySelector<HTMLElement>(onOverview ? "h1" : ".settings-detail-title")?.focus();
  }, [page, onOverview]);

  const tempo = personalTempoSummary(group, member.id);
  return (
    <div className={`settings-layout${onOverview ? "" : " settings-layout-detail"}`} ref={layout}>
      <aside className="settings-sidebar">
        <h1 tabIndex={-1}>Ustawienia</h1>
        <div className="settings-current-plan">
          <div className="settings-current-plan-info">
            <span className="settings-current-label"><Icon name="book" size={16} /> Aktualny plan</span>
            {planName ?? <strong>{group.name}</strong>}
            <span>{member.name} <span aria-hidden="true">·</span> {member.isAdmin ? "Administrator" : "Uczestnik"}</span>
          </div>
          <button type="button" className="settings-plan-info-button" data-settings-target="plan" onClick={() => onNavigate("plan")}>
            Informacje o planie <Icon name="right" size={17} />
          </button>
        </div>
      </aside>
      <div className="settings-panel">
        {onOverview ? <div className="settings-overview">
          <section aria-labelledby="settings-reading-title">
            <h2 id="settings-reading-title">Moje czytanie</h2>
            <div className="settings-card settings-menu">
              <SettingsRow label={settingsTitles.days} note={tempo} icon="today" target="days" disabled={savingProgress} onClick={() => onNavigate("days")} />
              {bibleSettings && <SettingsRow label={settingsTitles.bible} note={bibleSummary} icon="book"
                target="bible" onClick={() => onNavigate("bible")} />}
              <SettingsRow label="Przypomnienia" note={reminderSummary} icon="bell" target="reminders" onClick={() => onNavigate("reminders")} />
            </div>
          </section>
          <section aria-labelledby="settings-access-title">
            <h2 id="settings-access-title">Plany, urządzenia i aplikacja</h2>
            <div className="settings-card settings-menu">
              {planPicker && <div className="settings-plan-picker">{planPicker}</div>}
              <SettingsRow label={account.method ? "Moje konto" : "Zaloguj się lub załóż konto"}
                note={account.method || "Twoje plany i postępy na różnych urządzeniach"}
                icon="group" dialog onClick={account.open} disabled={savingProgress} />
              <SettingsRow label={settingsTitles.access} note="Połącz urządzenie, odzyskaj dostęp lub wyloguj się" icon="devices"
                target="access" onClick={() => onNavigate("access")} />
              <SettingsRow label={settingsTitles.app} note={onboarding.installAvailable ? "Motyw i dodawanie do ekranu głównego" : "Motyw jasny lub ciemny"} icon="settings"
                target="app" onClick={() => onNavigate("app")} />
            </div>
          </section>
          {member.isAdmin && <section className="settings-admin" aria-labelledby="settings-admin-title">
            <div className="settings-admin-header">
              <Icon name="shield" size={19} />
              <div><h2 id="settings-admin-title">Zarządzanie grupą</h2><p>Zmiany dotyczą całej grupy „{group.name}”.</p></div>
            </div>
            <div className="settings-card settings-menu">
              <SettingsRow label={settingsTitles.members} note="Zarządzaj dostępem i rolami uczestników" icon="group"
                target="members" onClick={() => onNavigate("members")} />
              <SettingsRow label={settingsTitles.pause} icon="today" target="pause" disabled={savingProgress}
                note={activePause(group, todayIso()) ? "Plan grupy wstrzymany" : "Dla całej grupy na kilka dni lub do odwołania"} onClick={() => onNavigate("pause")} />
              <SettingsRow label={settingsTitles.groupPlan} note="Zmień harmonogram lub zacznij plan od początku" icon="book"
                target="groupPlan" onClick={() => onNavigate("groupPlan")} />
            </div>
          </section>}
        </div> : <>
          <button type="button" className="link-button settings-back" onClick={back}>
            <Icon name="left" size={17} /> {parent === "access" ? "Wróć do dostępu i urządzeń" : "Wróć do ustawień"}
          </button>
          <h2 className="settings-detail-title" tabIndex={-1}>{settingsTitles[page]}</h2>
        </>}
        {/* Keep the loaded reminder state and any in-flight auto-save while navigating inside settings. */}
        <div hidden={page !== "reminders"}>
          <NotificationSettings credentials={credentials} onSummaryChange={setReminderSummary} />
        </div>
        {page === "plan" && <section className="settings-card" aria-label="Harmonogram grupy">
          <dl className="settings-plan-dates">
            <Setting label="Rozpoczęcie" value={formatPolishDate(firstGroupReadingDate(group), "shortYear")} />
            <Setting label="Zakończenie" value={activePause(group, todayIso())?.until === null ? "Po wznowieniu" : formatPolishDate(pausedCalendar(group).at(-1)?.date ?? group.startDate, "shortYear")} />
            <Setting label="Dni czytania grupy" value={formatFrequency(group.frequency)} />
          </dl>
          <div className="plan-download">
            <button type="button" className="small-button" onClick={() => downloadPlanCsv({ ...group, planDays: pausedCalendar(group) })}>Pobierz plan CSV</button>
          </div>
        </section>}
        {page === "pause" && <PlanPause group={group} credentials={credentials} disabled={savingProgress}
          onSaved={next => { onReplace(next); if (!activePause(next, todayIso())) back(); }} />}
        {page === "days" && <>
          <p className="settings-intro">Wybierz dni dla swojego harmonogramu w tym planie.</p>
          <PersonalTempoSettings group={group} member={member} credentials={credentials} onSaved={onReplace}
            disabled={savingProgress} startEditing onCancel={back} />
        </>}
        {page === "access" && <div className="settings-detail-stack">
          <div className="settings-card settings-menu">
            <SettingsRow label="Otwórz ten plan na innym urządzeniu" note="Ten plan i Twój postęp na drugim telefonie lub komputerze" icon="devices"
              target="transfer" onClick={() => onNavigate("transfer")} />
            {onProfileSync && <SettingsRow label="Synchronizuj wszystkie moje plany" note="Ta sama lista zapisanych planów na obu urządzeniach" icon="refresh"
              onClick={onProfileSync} />}
            <SettingsRow label="Jak odzyskać dostęp?" note="Wróć do swojego profilu i postępu" icon="shield"
              target="recovery" onClick={() => onNavigate("recovery")} />
          </div>
          <div className="settings-card settings-menu">
            <SettingsRow label={settingsTitles.logout} note="Tylko na tym urządzeniu" icon="logout" target="logout" danger onClick={() => onNavigate("logout")} />
          </div>
        </div>}
        {page === "transfer" && <SettingsTransfer credentials={credentials} groupName={group.name} />}
        {page === "recovery" && <GroupAccessSettings group={group} member={member} />}
        {page === "logout" && <section className="settings-card logout-confirm">
          <p>Wylogujesz się z planu „{group.name}” na tym urządzeniu. Możesz wrócić przez link od administratora grupy lub połączenie z innym urządzeniem. Samo imię nie przywróci dostępu.</p>
          {member.isAdmin && !group.members.some(person => person.isAdmin && person.id !== member.id) &&
            <p className="replacement-warning">Jesteś jedynym administratorem. Zanim się wylogujesz, wyznacz drugiego administratora lub połącz inne urządzenie.</p>}
          <div className="access-actions">
            <button type="button" className="logout-button" onClick={onLeave}>Wyloguj z tego urządzenia</button>
            <button type="button" className="link-button" onClick={back}>Anuluj</button>
          </div>
        </section>}
        {page === "bible" && <section className="settings-card settings-app-options">
          {bibleSettings}
        </section>}
        {page === "app" && <section className="settings-card settings-app-options">
          <div role="group" aria-labelledby="settings-theme-label">
            <h3 id="settings-theme-label">Motyw</h3>
            <div className="simple-segmented settings-theme-options">
              <button type="button" className={theme === "light" ? "active" : ""} aria-pressed={theme === "light"} onClick={() => onThemeChange("light")}>
                <Icon name="sun" size={17} /> Jasny
              </button>
              <button type="button" className={theme === "dark" ? "active" : ""} aria-pressed={theme === "dark"} onClick={() => onThemeChange("dark")}>
                <Icon name="moon" size={17} /> Ciemny
              </button>
            </div>
          </div>
          {onboarding.installAvailable && <div>
            <h3>Ekran główny</h3>
            <button type="button" className="small-button" onClick={() => window.dispatchEvent(new Event("reading-install-request"))}>
              Dodaj aplikację do ekranu głównego
            </button>
          </div>}
        </section>}
        {page === "members" && <GroupMembersSettings credentials={credentials} group={group} member={member}
          onRemove={onRemove} onRoleChange={onRoleChange} busyMember={busyMember} />}
        {page === "groupPlan" && <>
          <p className="settings-intro">Zmiany dotyczą wszystkich osób w grupie „{group.name}”.</p>
          <PlanReplacement group={group} credentials={credentials} disabled={savingProgress} onReplace={onReplace} />
        </>}
      </div>
    </div>
  );
}

function SettingsTransfer({ credentials, groupName }: { credentials: Credentials; groupName: string }) {
  const [transfer, setTransfer] = useState<{ code: string; expiresAt: string } | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState("");
  const [copied, setCopied] = useState(false);

  async function prepareTransfer() {
    setTransferBusy(true);
    setTransferError("");
    setCopied(false);
    try {
      setTransfer(await createSessionTransfer(credentials));
    } catch {
      setTransferError("Nie udało się utworzyć kodu połączenia.");
    } finally {
      setTransferBusy(false);
    }
  }

  return <section className="settings-card transfer-card">
    <p>Utwórz jednorazowy kod dla planu „{groupName}”. Na drugim urządzeniu zeskanuj kod QR lub wpisz kod ręcznie. Kod jest ważny przez 10 minut. Na obu urządzeniach zobaczysz ten sam zapisany postęp.</p>
    {transferError && <p className="simple-alert" role="alert">{transferError}</p>}
    {transfer ? (
      <div className="transfer-result">
        <QrCode value={createSessionTransferLink(transfer.code)} label="Kod QR do połączenia urządzenia" />
        <strong>{transfer.code}</strong>
        <span>Ważny do {new Intl.DateTimeFormat("pl-PL", { hour: "2-digit", minute: "2-digit" }).format(new Date(transfer.expiresAt))}</span>
        <div className="transfer-actions">
          <button type="button" className="small-button" onClick={async () => {
            try {
              await copyText(transfer.code);
              setCopied(true);
            } catch {
              setTransferError("Nie udało się skopiować kodu. Możesz wpisać go ręcznie.");
            }
          }}>
            <Icon name="copy" size={16} /> {copied ? "Skopiowano" : "Kopiuj kod"}
          </button>
          <button type="button" className="small-button transfer-refresh" disabled={transferBusy} onClick={prepareTransfer}>
            {transferBusy ? "Tworzenie…" : "Utwórz nowy kod"}
          </button>
        </div>
      </div>
    ) : <button type="button" className="main-button" disabled={transferBusy} onClick={prepareTransfer}>
      {transferBusy ? "Tworzenie…" : "Utwórz kod połączenia"}
    </button>}
  </section>;
}

const bibleHintKey = "reading-bible-hint-dismissed";

export function DayCard({
  day,
  progress,
  onToggle,
  extraReading,
  header,
  restDay = false,
  afterSchedule = false,
  pendingReading = "",
  disabled = false,
  chapters,
  splitChapters = false,
  bibleEdition,
  onBibleOpened,
}: {
  header?: ReactNode;
  restDay?: boolean;
  afterSchedule?: boolean;
  pendingReading?: string;
  disabled?: boolean;
  day: PlanDay;
  progress: Record<string, string>;
  onToggle: (segmentId: string, chapterIndex?: number) => Promise<void>;
  chapters?: Record<string, { label: string; index: number; completed: boolean }[]>;
  splitChapters?: boolean;
  bibleEdition?: string;
  onBibleOpened?: () => void;
  extraReading?: {
    reading: RecoveryReading;
    completed: boolean;
    disabled: boolean;
    onToggle: () => Promise<void>;
  };
}) {
  const [hintDismissed, setHintDismissed] = useState(() => {
    try { return localStorage.getItem(bibleHintKey) === "1"; }
    catch { return false; }
  });
  function dismissHint() {
    setHintDismissed(true);
    try { localStorage.setItem(bibleHintKey, "1"); }
    catch { /* Keep the hint hidden for this view. */ }
  }

  // Offer the hint only once, even when the first custom label has no link.
  let hintAvailable = !hintDismissed;
  function passageProps(label: string) {
    const href = bibleEdition && bibleLink(label, bibleEdition);
    const showHint = hintAvailable && href;
    if (showHint) hintAvailable = false;
    return {
      bibleEdition, href, onDismissHint: showHint ? dismissHint : undefined,
      onBibleOpened: () => {
        if (!hintDismissed) dismissHint();
        onBibleOpened?.();
      },
    };
  }

  return (
    <section className="simple-day">
      {header}
      {afterSchedule && <p className="reading-rest-hint" role="note">
        Minął ostatni termin w Twoim harmonogramie. Możesz dokończyć czytania we własnym tempie.
      </p>}
      {restDay && <p className="reading-rest-hint" role="note">
        Dziś dzień wolny w planie. Możesz czytać dalej we własnym tempie.
      </p>}
      <div className="simple-readings">
        {day.segments.flatMap((segment) => splitChapters ? (chapters?.[segment.id] ?? readingChapters(segment).map((label, index) => ({
          label, index, completed: Boolean(progress[segment.id]),
        }))).map(chapter => (
          <ReadingRow
            key={`${segment.id}:${chapter.index}`}
            label={chapter.label}
            section={segment.section}
            completed={chapter.completed}
            disabled={disabled}
            pending={pendingReading === segment.id || pendingReading === `${segment.id}:${chapter.index}`}
            {...passageProps(chapter.label)}
            onToggle={() => onToggle(segment.id, chapter.index)}
          />
        )) : [<ReadingRow key={segment.id} label={segment.label} section={segment.section}
          completed={Boolean(progress[segment.id])} disabled={disabled} pending={pendingReading === segment.id}
          detail={chapters?.[segment.id]?.some(chapter => chapter.completed) && !progress[segment.id]
            ? `Przeczytano ${chapters[segment.id].filter(chapter => chapter.completed).length} z ${chapters[segment.id].length} części` : undefined}
          {...passageProps(segment.label)}
          onToggle={() => onToggle(segment.id)} />])}
        {extraReading && (
          <ReadingRow
            label={extraReading.reading.label}
            section="Nadrabianie"
            completed={extraReading.completed}
            disabled={disabled || extraReading.disabled}
            pending={pendingReading === "extra"}
            {...passageProps(extraReading.reading.label)}
            onToggle={extraReading.onToggle}
            isExtra
          />
        )}
      </div>
    </section>
  );
}

function ReadingRow({
  label,
  section,
  completed,
  disabled,
  onToggle,
  isExtra = false,
  pending = false,
  detail,
  href, onDismissHint,
  bibleEdition,
  onBibleOpened,
}: {
  href?: string;
  onDismissHint?: () => void;
  bibleEdition?: string;
  onBibleOpened?: () => void;
  label: string;
  section: string;
  completed: boolean;
  disabled: boolean;
  onToggle: () => Promise<void>;
  isExtra?: boolean;
  pending?: boolean;
  detail?: string;
}) {
  if (bibleEdition) return <div className={`reading-entry ${completed ? "checked" : ""} ${isExtra ? "reading-extra" : ""}`}>
    <button type="button" className="reading-mark" disabled={disabled}
      aria-label={`Zaznacz postęp · ${label}`} aria-pressed={completed} aria-busy={pending || undefined}
      onClick={() => { void onToggle().catch(() => undefined); }}>
      <span className="simple-checkbox">
        {pending ? <span className="reading-row-spinner" role="status" aria-label="Zapisywanie dnia" />
          : completed && <Icon name="check" size={16} />}
      </span>
    </button>
    <div className="reading-passage">
      {isExtra && <small className="reading-extra-label"><Icon name="plus" size={12} />{section} · 1 rozdział</small>}
      {href ? <a href={href} target="_blank" rel="noopener noreferrer" onClick={onBibleOpened}><strong>{label}</strong>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 16 16 4M5 4h11v11" />
        </svg>
      </a>
        : <strong>{label}</strong>}
      {detail && <small>{detail}</small>}
    </div>
    {onDismissHint && <aside className="bible-hint">
      <b>Czytaj prosto z planu</b>
      Dotknij „{label}”, żeby otworzyć rozdział w serwisie {bibleEdition === "BT" ? "DEON" : "YouVersion"}.
      Po lekturze zaznacz kwadrat po lewej.
      <button type="button" aria-label="Zamknij podpowiedź o Biblii" onClick={onDismissHint}>×</button>
    </aside>}
  </div>;
  return (
    <button
      type="button"
      className={`${completed ? "checked" : ""} ${isExtra ? "reading-extra" : ""}`}
      disabled={disabled}
      onClick={() => { void onToggle().catch(() => undefined); }}
      aria-pressed={completed}
      aria-busy={pending || undefined}
      title={pending ? "Zapisywanie dnia…" : isExtra && disabled && !completed
        ? "Najpierw dokończ fragmenty powyżej."
        : undefined}
    >
      <span className="simple-checkbox">
        {pending ? <span className="reading-row-spinner" role="status" aria-label="Zapisywanie dnia" />
          : completed && <Icon name="check" size={16} />}
      </span>
      <span>
        {isExtra && <small><span className="reading-extra-label">
          <Icon name="plus" size={12} />{section} · 1 rozdział
        </span></small>}
        <strong>{label}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </button>
  );
}

function InviteModal({
  credentials,
  onClose,
  onCredentialsChange,
}: {
  credentials: Credentials;
  onClose: () => void;
  onCredentialsChange: (credentials: Credentials) => void;
}) {
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    ensureInvite(credentials)
      .then((nextCredentials) => {
        if (cancelled) return;
        onCredentialsChange(nextCredentials);
        setLink(createJoinLink(nextCredentials));
      })
      .catch(() => {
        if (!cancelled) setError("Nie udało się utworzyć linku.");
      });
    return () => {
      cancelled = true;
    };
  }, [
    credentials.groupId,
    credentials.memberId,
    credentials.token,
    onCredentialsChange,
  ]);

  return (
    <div className="simple-modal-bg" onMouseDown={onClose}>
      <section
        className="simple-modal"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="icon-button" onClick={onClose} aria-label="Zamknij">
          <Icon name="close" />
        </button>
        <h2>Link zaproszenia</h2>
        {error ? (
          <div className="simple-alert">{error}</div>
        ) : link ? (
          <div className="invite-link">
            <QrCode value={link} label="Kod QR zaproszenia do planu" />
            <p className="invite-help">
              Zeskanuj kod QR aparatem telefonu, aby otworzyć zaproszenie.
            </p>
            <input value={link} readOnly aria-label="Link zaproszenia" />
            <button
              className="main-button"
              onClick={async () => {
                await copyText(link);
                setCopied(true);
              }}
            >
              <Icon name="copy" size={17} />
              {copied ? "Skopiowano" : "Kopiuj link"}
            </button>
          </div>
        ) : (
          <div className="simple-loader inline-loader">Tworzenie linku…</div>
        )}
      </section>
    </div>
  );
}

async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  try {
    if (!document.execCommand("copy")) throw new Error("Nie udało się skopiować tekstu.");
  } finally {
    input.remove();
  }
}

function TabButton({
  item,
  active,
  setTab,
}: {
  item: { id: Tab; label: string; icon: IconName };
  active: Tab;
  setTab: (tab: Tab) => void;
}) {
  return (
    <button
      className={active === item.id ? "active" : ""}
      aria-current={active === item.id ? "page" : undefined}
      onClick={() => setTab(item.id)}
    >
      <Icon name={item.icon} size={18} />
      {item.label}
    </button>
  );
}

function Brand() {
  return (
    <div className="simple-brand">
      <span><Icon name="book" size={20} /></span>
      <b>Plan czytania Biblii</b>
    </div>
  );
}

function PageTitle({
  title,
  meta,
  action,
}: {
  title: string;
  meta?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {meta && <span>{meta}</span>}
      </div>
      {action}
    </div>
  );
}

function ThemeToggle({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  const dark = theme === "dark";
  return (
    <button
      className="theme-toggle"
      aria-label={dark ? "Włącz tryb jasny" : "Włącz tryb ciemny"}
      onClick={() => onChange(dark ? "light" : "dark")}
    >
      <Icon name={dark ? "sun" : "moon"} size={18} />
    </button>
  );
}

function Setting({ label, value }: { label: string; value: string }) {
  return (
    <div className="setting-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="simple-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function formatFrequency(frequency: Frequency) {
  if (frequency.kind === "daily") return "Codziennie";
  if (frequency.kind === "weekdays") return "Pon–pt";
  const names = ["Nd", "Pn", "Wt", "Śr", "Cz", "Pt", "So"];
  return frequency.days
    .slice()
    .sort((a, b) => a - b)
    .map((day) => names[day])
    .join(", ");
}

