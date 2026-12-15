import { devProfilesOpen } from "./dev-mode";
import type { PairingPreview, ProfileChoice, ProfileSnapshot } from "./profile-sync";
import type { PlanReplacementInput, PlanResetInput } from "./plan-replacement";
import type { RecoveryPromptPreference, RecoveryPromptAction } from "./recovery-prompt";
import type {
  Credentials,
  Frequency,
  Group,
  JoinInvite,
  PlanDay,
} from "../types";
import {
  localCreateGroup,
  localReplacePlan,
  localResetPlan,
  localRestorePlan,
  localRecoveryPrompt,
  localCreateRecoveryCode,
  localCreateMemberAccess,
  localEnsureInvite,
  localGetGroup,
  localJoinGroup,
  localIncludeSkippedReadings,
  localResumeWithGroup,
  localRemoveMember,
  localRecoveryCodeStatus,
  localRedeemRecoveryCode,
  localRedeemMemberAccess,
  localUpdateMemberRole,
  localUpdateProgress,
} from "./local-store";
import type { ReminderSettings, PushSubscriptionData } from "./notifications";

const CREDENTIALS_KEY = "plan-czytania-biblii-credentials";
type Session = { group: Group; credentials: Credentials };

export function getNotificationConfig() {
  return request<{ publicKey: string | null; scheduled: boolean }>("/notifications/config");
}

export function notificationSettings(
  credentials: Credentials,
  deviceId: string,
  action: "read" | "save" | "disable" | "test",
  settings?: ReminderSettings,
  subscription?: PushSubscriptionData,
) {
  return request<ReminderSettings | null>(`/groups/${credentials.groupId}/notifications`, {
    method: "POST",
    body: JSON.stringify({ ...credentials, deviceId, action, settings, subscription }),
  });
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...options,
    credentials: devProfilesOpen ? "omit" : "same-origin",
    headers: {
      "content-type": "application/json",
      ...(import.meta.env.VITE_UX_DEV ? { "x-reading-zone": Intl.DateTimeFormat().resolvedOptions().timeZone } : {}),
      ...options?.headers,
    },
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    let message = "Backend nie jest dostępny.";
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string" && body.error) message = body.error;
    } catch {
      // Keep the generic message when the backend does not return JSON.
    }
    throw new ApiError(message, response.status);
  }
  if (!contentType.includes("application/json")) {
    throw new Error("Backend nie jest dostępny.");
  }
  return response.json() as Promise<T>;
}

function canFallback() {
  return ["localhost", "127.0.0.1"].includes(window.location.hostname);
}

function useLocalOnly() {
  return canFallback() && ["5173", "4173"].includes(window.location.port);
}

export function saveCredentials(credentials: Credentials) {
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(credentials));
}

function isCredentials(value: unknown): value is Credentials {
  if (!value || typeof value !== "object") return false;
  const credentials = value as Partial<Credentials>;
  return typeof credentials.groupId === "string" &&
    typeof credentials.memberId === "string" &&
    typeof credentials.token === "string";
}

export function loadCredentials(): Credentials | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CREDENTIALS_KEY) ?? "null");
    return isCredentials(value) ? value : null;
  } catch {
    return null;
  }
}

export type SavedPlan = { credentials: Credentials; name: string };
export const SAVED_PLANS_KEY = "plan-czytania-biblii-saved-plans";

export function loadSavedPlans(): SavedPlan[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SAVED_PLANS_KEY) ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((plan): plan is SavedPlan =>
      plan && typeof plan.name === "string" && isCredentials(plan.credentials));
  } catch {
    return [];
  }
}

export function rememberPlan(credentials: Credentials, name?: string): SavedPlan[] {
  const plans = loadSavedPlans();
  const index = plans.findIndex(plan => plan.credentials.groupId === credentials.groupId);
  const plan = { credentials, name: name ?? plans[index]?.name ?? "Zapisany plan" };
  if (index === -1) plans.push(plan);
  else plans[index] = plan;
  localStorage.setItem(SAVED_PLANS_KEY, JSON.stringify(plans));
  return plans;
}

export function forgetPlan(groupId: string): SavedPlan[] {
  const plans = loadSavedPlans().filter(plan => plan.credentials.groupId !== groupId);
  localStorage.setItem(SAVED_PLANS_KEY, JSON.stringify(plans));
  return plans;
}

export function savePlanList(plans: SavedPlan[]) {
  localStorage.setItem(SAVED_PLANS_KEY, JSON.stringify(plans));
}

export function profileRequest<T>(action: string, data?: object) {
  return request<T>("/profile-sync/" + action, { method: "POST", body: JSON.stringify(data ?? {}) });
}

export function syncProfilePlans(plans: Credentials[], choices?: ProfileChoice[]) {
  return profileRequest<ProfileSnapshot>("sync", { plans, choices });
}

export function issueProfileCode(plans: Credentials[]) {
  return profileRequest<ProfileSnapshot & { code: string; expiresAt: string }>("issue", { plans });
}

export function previewProfileCode(code: string, attemptId: string, plans: Credentials[]) {
  return profileRequest<PairingPreview>("preview", { code, attemptId, plans });
}

export function redeemProfileCode(code: string, attemptId: string, plans: Credentials[], choices: ProfileChoice[]) {
  return profileRequest<ProfileSnapshot>("redeem", { code, attemptId, plans, choices });
}

export function disconnectProfileDevice() {
  return profileRequest<{ ok: boolean }>("disconnect");
}

export function clearCredentials() {
  localStorage.removeItem(CREDENTIALS_KEY);
}

export async function restoreSession() {
  if (useLocalOnly()) return null;
  try {
    return await request<{ group: Group; credentials: Credentials }>("/session");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function saveSession(credentials: Credentials): Promise<Session> {
  if (useLocalOnly()) {
    return { group: localGetGroup(credentials.groupId), credentials };
  }
  return request<Session>("/session", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
}

export async function clearSession() {
  if (useLocalOnly()) return;
  await request("/session", { method: "DELETE" });
}

export async function createSessionTransfer(credentials: Credentials) {
  if (useLocalOnly()) {
    throw new Error("Przenoszenie sesji jest dostępne po wdrożeniu aplikacji.");
  }
  return request<{ code: string; expiresAt: string }>("/session/transfers", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
}

export async function redeemSessionTransfer(code: string) {
  if (useLocalOnly()) {
    return localRedeemMemberAccess(code);
  }
  return request<{ group: Group; credentials: Credentials }>(
    "/session/transfers/redeem",
    {
      method: "POST",
      body: JSON.stringify({ code }),
    },
  );
}

export async function createMemberAccess(credentials: Credentials, memberId: string) {
  if (useLocalOnly()) return localCreateMemberAccess(credentials, memberId);
  return request<{ code: string; expiresAt: string }>(`/groups/${credentials.groupId}/members/${memberId}/access`, {
    method: "POST", body: JSON.stringify(credentials),
  });
}

export async function updateMemberRole(credentials: Credentials, memberId: string, isAdmin: boolean) {
  if (useLocalOnly()) return localUpdateMemberRole(credentials, memberId, isAdmin);
  return request<Group>(`/groups/${credentials.groupId}/members/${memberId}/role`, {
    method: "POST", body: JSON.stringify({ ...credentials, isAdmin }),
  });
}

export async function recoveryCodeStatus(credentials: Credentials) {
  if (useLocalOnly()) return localRecoveryCodeStatus(credentials);
  return request<{ hasCode: boolean }>("/session/recovery-code/status", {
    method: "POST", body: JSON.stringify(credentials),
  });
}

export async function createRecoveryCode(credentials: Credentials) {
  if (useLocalOnly()) return localCreateRecoveryCode(credentials);
  return request<{ code: string }>("/session/recovery-code", {
    method: "POST", body: JSON.stringify(credentials),
  });
}

export async function redeemRecoveryCode(code: string) {
  if (useLocalOnly()) return localRedeemRecoveryCode(code);
  return request<Session>("/session/recovery-code/redeem", {
    method: "POST", body: JSON.stringify({ code }),
  });
}

export async function createGroup(input: {
  name: string;
  ownerName: string;
  startDate: string;
  frequency: Frequency;
  planDays: PlanDay[];
}) {
  if (useLocalOnly()) return localCreateGroup(input);
  try {
    return await request<{ group: Group; credentials: Credentials }>("/groups", {
      method: "POST",
      body: JSON.stringify(input),
    });
  } catch (error) {
    if (!canFallback()) throw error;
    return localCreateGroup(input);
  }
}

export async function getGroup(groupId: string) {
  if (useLocalOnly()) return localGetGroup(groupId);
  try {
    return await request<Group>(`/groups/${groupId}`);
  } catch (error) {
    if (!canFallback()) throw error;
    return localGetGroup(groupId);
  }
}

export async function updateProgress(
  credentials: Credentials,
  segmentId: string,
  completed: boolean,
  indices?: number[],
  migrate?: boolean,
) {
  if (useLocalOnly()) {
    return localUpdateProgress(credentials, segmentId, completed, indices, migrate);
  }
  try {
    return await request<Group>(`/groups/${credentials.groupId}/progress`, {
      method: "POST",
      body: JSON.stringify({ ...credentials, segmentId, completed, indices, migrate: migrate || undefined }),
    });
  } catch (error) {
    if (!canFallback()) throw error;
    return localUpdateProgress(credentials, segmentId, completed, indices, migrate);
  }
}

export async function ensureInvite(credentials: Credentials) {
  if (useLocalOnly()) return localEnsureInvite(credentials);
  try {
    return await request<Credentials>(`/groups/${credentials.groupId}/invite`, {
      method: "POST",
      body: JSON.stringify(credentials),
    });
  } catch (error) {
    if (!canFallback()) throw error;
    return localEnsureInvite(credentials);
  }
}

export async function joinGroup(invite: JoinInvite, name: string, readingStart: "beginning" | "group" = "beginning") {
  if (useLocalOnly()) return localJoinGroup(invite, name, readingStart);
  try {
    return await request<{ group: Group; credentials: Credentials }>(
      `/groups/${invite.groupId}/join`,
      {
        method: "POST",
        body: JSON.stringify({ inviteToken: invite.inviteToken, name, readingStart, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      },
    );
  } catch (error) {
    if (!canFallback()) throw error;
    return localJoinGroup(invite, name, readingStart);
  }
}

export async function removeMember(
  credentials: Credentials,
  memberId: string,
) {
  if (useLocalOnly()) return localRemoveMember(credentials, memberId);
  try {
    return await request<Group>(
      `/groups/${credentials.groupId}/members/${memberId}`,
      {
        method: "DELETE",
        body: JSON.stringify(credentials),
      },
    );
  } catch (error) {
    if (!canFallback()) throw error;
    return localRemoveMember(credentials, memberId);
  }
}


export async function recoveryPromptSettings(credentials: Credentials, action: "read" | RecoveryPromptAction) {
  if (useLocalOnly()) return localRecoveryPrompt(credentials, action);
  return request<RecoveryPromptPreference>(`/groups/${credentials.groupId}/recovery-prompt`, {
    method: "POST", body: JSON.stringify({ ...credentials, action }),
  });
}

export async function replacePlan(credentials: Credentials, input: PlanReplacementInput) {
  if (useLocalOnly()) return localReplacePlan(credentials, input);
  return request<Group>(`/groups/${credentials.groupId}/plan`, {
    method: "POST", body: JSON.stringify({ ...credentials, ...input }),
  });
}

export async function resetPlan(credentials: Credentials, input: PlanResetInput) {
  if (useLocalOnly()) return localResetPlan(credentials, input);
  return request<Group>(`/groups/${credentials.groupId}/plan/reset`, {
    method: "POST", body: JSON.stringify({ ...credentials, ...input }),
  });
}

export async function restorePlan(credentials: Credentials, expectedRevision: string) {
  if (useLocalOnly()) return localRestorePlan(credentials, expectedRevision);
  return request<Group>(`/groups/${credentials.groupId}/plan/restore`, {
    method: "POST", body: JSON.stringify({ ...credentials, expectedRevision }),
  });
}

export async function includeSkippedReadings(credentials: Credentials) {
  if (useLocalOnly()) return localIncludeSkippedReadings(credentials);
  return request<Group>(`/groups/${credentials.groupId}/include-skipped`, {
    method: "POST", body: JSON.stringify(credentials),
  });
}

export function savePlanPause(credentials: Credentials, days: number | null | "resume", expectedVersion: number, expectedPlanRevision: string) {
  return request<Group>(`/groups/${credentials.groupId}/plan-pause`, {
    method: "POST", body: JSON.stringify({ ...credentials, scope: "group", days, expectedVersion, expectedPlanRevision,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
}

export function savePersonalTempo(credentials: Credentials, days: number[] | null, expectedVersion: number, expectedPlanRevision: string, timeZone: string) {
  return request<Group>(`/groups/${credentials.groupId}/personal-tempo`, {
    method: "POST", body: JSON.stringify({ ...credentials, days, expectedVersion, expectedPlanRevision, timeZone }),
  });
}

export function resumeAtGroup(credentials: Credentials, expectedPlanRevision: string, today: string) {
  if (useLocalOnly()) return Promise.resolve(localResumeWithGroup(credentials, expectedPlanRevision, today));
  return request<Group>(`/groups/${credentials.groupId}/resume`, {
    method: "POST", body: JSON.stringify({ ...credentials, expectedPlanRevision, today,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
}

export function refreshMembers(credentials: Credentials) {
  if (!devProfilesOpen && (import.meta.env.VITE_DEPLOY_CONTEXT !== "branch-deploy" || useLocalOnly())) return getGroup(credentials.groupId);
  return request<Group>(`/groups/${credentials.groupId}/view`, {
    method: "POST", body: JSON.stringify(credentials),
  });
}
