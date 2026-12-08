import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiError, loadCredentials, loadSavedPlans, savePlanList, syncProfilePlans, type SavedPlan,
} from "./lib/api";
import { loadCachedGroup } from "./lib/plan-cache";
import type { Credentials } from "./types";
import type { ProfileConflict, ProfileSnapshot } from "./lib/profile-sync";

const LINK_KEY = "reading-profile-link";
const HIDDEN_KEY = "reading-profile-hidden-plans";

function hiddenPlans(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function setPlanHidden(groupId: string, hide: boolean) {
  const hidden = new Set(hiddenPlans());
  if (hide) hidden.add(groupId);
  else hidden.delete(groupId);
  localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]));
}

export function devicePlans(): Credentials[] {
  const plans = loadSavedPlans().map(plan => plan.credentials);
  const current = loadCredentials();
  if (current && !plans.some(plan => plan.groupId === current.groupId)) plans.push(current);
  return plans;
}

function membershipSignature(credentials: Credentials) {
  return JSON.stringify([credentials.memberId, credentials.inviteToken]);
}

export function applySyncedPlans(snapshot: ProfileSnapshot, useShared: string[] = []) {
  const hidden = new Set(hiddenPlans());
  const explicit = new Set(useShared);
  let changedHidden = false;
  const local = new Map(loadSavedPlans().map(plan => [plan.credentials.groupId, plan]));
  const conflicts: ProfileConflict[] = [];
  for (const plan of snapshot.plans) {
    const groupId = plan.credentials.groupId;
    if (explicit.has(groupId) && hidden.delete(groupId)) changedHidden = true;
    if (hidden.has(groupId)) continue;
    const existing = local.get(groupId);
    if (!existing || explicit.has(groupId)) {
      local.set(groupId, { credentials: plan.credentials, name: plan.name });
    } else if (existing.credentials.memberId !== plan.credentials.memberId) {
      const known = snapshot.conflicts.find(conflict => conflict.groupId === groupId);
      const member = loadCachedGroup(groupId)?.group.members?.find(person => person.id === existing.credentials.memberId);
      conflicts.push(known ?? {
        groupId,
        planName: plan.name,
        shared: { memberId: plan.credentials.memberId, memberName: plan.memberName },
        local: { memberId: existing.credentials.memberId, memberName: member?.name ?? "Profil na tym urządzeniu" },
      });
    } else if (plan.credentials.inviteToken && plan.credentials.inviteToken !== existing.credentials.inviteToken) {
      local.set(groupId, { ...existing, credentials: { ...existing.credentials, inviteToken: plan.credentials.inviteToken } });
    }
  }
  if (changedHidden) localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]));
  const plans = [...local.values()];
  if (JSON.stringify(loadSavedPlans()) !== JSON.stringify(plans)) savePlanList(plans);
  return { plans, conflicts };
}

export function useProfileSync(savedPlans: SavedPlan[], paused: boolean, onPlans: (plans: SavedPlan[]) => void) {
  const [linked, setLinked] = useState(() => Boolean(localStorage.getItem(LINK_KEY)));
  const [conflicts, setConflicts] = useState<ProfileConflict[]>([]);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const known = useRef(new Map<string, string>());
  const pending = useRef(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const apply = useCallback((snapshot: ProfileSnapshot, choices?: string[]) => {
    const result = applySyncedPlans(snapshot, choices);
    known.current = new Map(snapshot.plans.map(plan => [plan.credentials.groupId, membershipSignature(plan.credentials)]));
    onPlans(result.plans);
    setConflicts(result.conflicts);
    setError("");
    return result.plans;
  }, [onPlans]);

  const refresh = useCallback(async () => {
    const link = localStorage.getItem(LINK_KEY);
    if (!link || pausedRef.current) return;
    if (inFlight.current) {
      pending.current = true;
      return;
    }
    inFlight.current = true;
    try {
      const local = devicePlans().filter(plan => known.current.get(plan.groupId) !== membershipSignature(plan));
      const snapshot = await syncProfilePlans(local);
      if (localStorage.getItem(LINK_KEY) === link && !pausedRef.current) apply(snapshot);
    } catch (caught) {
      if (localStorage.getItem(LINK_KEY) !== link || pausedRef.current) return;
      setError(caught instanceof ApiError && caught.status === 401
        ? "Połącz to urządzenie ponownie." : "Nie udało się odświeżyć listy planów.");
    } finally {
      inFlight.current = false;
      if (pending.current) {
        pending.current = false;
        void refresh();
      }
    }
  }, [apply]);

  const identity = JSON.stringify(savedPlans.map(plan => [plan.credentials.groupId, membershipSignature(plan.credentials)]));
  useEffect(() => {
    if (linked && !paused) void refresh();
  }, [identity, linked, paused, refresh]);

  useEffect(() => {
    if (!linked || paused) return;
    const visible = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(visible, 30_000);
    window.addEventListener("focus", visible);
    window.addEventListener("online", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [linked, paused, refresh]);

  useEffect(() => {
    function linkChanged(event: StorageEvent) {
      if (event.key !== LINK_KEY && event.key !== null) return;
      known.current.clear();
      setConflicts([]);
      setError("");
      setLinked(Boolean(localStorage.getItem(LINK_KEY)));
      void refresh();
    }
    window.addEventListener("storage", linkChanged);
    return () => window.removeEventListener("storage", linkChanged);
  }, [refresh]);

  function connect(snapshot: ProfileSnapshot, useShared?: string[]) {
    localStorage.setItem(LINK_KEY, crypto.randomUUID());
    setLinked(true);
    return apply(snapshot, useShared);
  }

  function disconnect() {
    localStorage.removeItem(LINK_KEY);
    known.current.clear();
    setLinked(false);
    setConflicts([]);
    setError("");
  }

  return { linked, conflicts, error, refresh, connect, disconnect, apply };
}
