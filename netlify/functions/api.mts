import { newDemoGroup } from "./_shared/dev-profiles";
import { scenarios } from "../../src/lib/dev-profiles";
import { changePause, nextTempo } from "../../src/lib/personal-tempo";
import { groupForViewer } from "../../src/lib/participation";
import { createReadingStart, readingStartDate, resumeWithGroup } from "../../src/lib/personal-schedule";
import { isPlanDate, resetGroupPlan, replaceGroupPlan, restoreGroupPlan, planRestoreAvailable, replacementPlanError, type SavedPlan, type PlanReplacementInput, type PlanResetInput } from "../../src/lib/plan-replacement";
import { DEFAULT_RECOVERY_PROMPT, recoveryPromptPreference, type RecoveryPromptPreference } from "../../src/lib/recovery-prompt";
import { getStore } from "@netlify/blobs";
import { profileSync } from "./_shared/profile-sync";
import type { ProfilePlan } from "../../src/lib/profile-sync";
import { planTemplate } from "../../src/lib/plan-template";
import { cleanupE2e, e2eRunHash, e2eRunToken, registerE2eGroup, trackE2eResource } from "./_shared/e2e-cleanup";
import { changeGroupState, readGroupState, type GroupStateStore } from "../../src/lib/group-state";
import { readingChapters } from "../../src/lib/reading-parts";
import { applyProgressLog, chapterProgressLogKey, progressLogKey, progressLogPrefix } from "../../src/lib/progress-log";
import type { Config, Context } from "@netlify/functions";
import { validReminderSettings, validPushSubscription, testReminder } from "../../src/lib/notifications";
import { reminderStore, reminderKey, pushConfigured, missingPushConfiguration, sendReminder, type StoredReminder } from "./_shared/notifications";
import type {
  Credentials,
  Frequency,
  Group,
  Member,
  PlanDay,
} from "../../src/types";
import { cleanPersonName } from "../../src/lib/name";
import {
  formatRecoveryCode, generateRecoveryCode, hashRecoveryCode,
  normalizeRecoveryCode,
} from "../../src/lib/access-recovery";

type StoredMember = Member & {
  recoveryPrompt?: RecoveryPromptPreference;
  recoveryPromptSnoozeVersion?: number;
  tokenHash?: string;
  tokenHashes?: string[];
};
type StoredGroup = Omit<Group, "members"> & {
  members: StoredMember[];
  previousPlan?: SavedPlan;
  inviteTokenHash?: string;
  e2eRunHash?: string;
};
type SessionTransfer = {
  groupId: string;
  memberId: string;
  issuedByAdminId?: string;
  inviteToken?: string;
  expiresAt: string;
  usedAt?: string;
};
type AccessRecovery = { groupId: string; memberId: string };

const COLORS = ["#47634f", "#bf6f54", "#65778e", "#9a7245", "#765b7d"];
const SESSION_COOKIE = "plan-czytania-session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const TRANSFER_TTL_MS = 10 * 60 * 1000;
const TRANSFER_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function groupStore() {
  return getStore({
    name: "plan-czytania-biblii-groups",
    consistency: "strong",
  });
}

function recoveryStore() {
  return getStore({ name: "plan-czytania-biblii-recovery", consistency: "strong" });
}

function recoveryProfileKey(credentials: Pick<Credentials, "groupId" | "memberId">) {
  return `profile-${credentials.groupId}-${credentials.memberId}`;
}

function json(
  data: unknown,
  status = 200,
  headers?: Record<string, string>,
) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers,
    },
  });
}

function error(message: string, status = 400) {
  return json({ error: message }, status);
}

function keyFor(groupId: string) {
  return `group-${groupId}`;
}

function groupStateStore(groupId: string): GroupStateStore<StoredGroup> {
  const store = groupStore();
  const prefix = `group-state-v1/${groupId}/`;
  const versionKey = (version: number) => prefix + String(version).padStart(10, "0");
  return {
    baseline: async () => store.get(keyFor(groupId), { type: "json", consistency: "strong" }) as Promise<StoredGroup | null>,
    versions: async () => {
      const { blobs } = await store.list({ prefix });
      return blobs.map((blob) => blob.key.slice(prefix.length))
        .filter((version) => /^\d{10}$/.test(version)).map(Number);
    },
    read: async (version) => store.get(versionKey(version), { type: "json", consistency: "strong" }) as Promise<StoredGroup | null>,
    create: async (version, group) => (await store.set(versionKey(version), JSON.stringify(group), { onlyIfNew: true })).modified,
  };
}

function transferKey(code: string) {
  return hashToken(code).then((hash) => `session-transfer-${hash}`);
}

function randomToken() {
  return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", "");
}

function randomTransferCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(
    bytes,
    (byte) => TRANSFER_CODE_ALPHABET[byte % TRANSFER_CODE_ALPHABET.length],
  ).join("");
}

function formatTransferCode(code: string) {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function cleanTransferCode(value: unknown) {
  return typeof value === "string"
    ? value.toUpperCase().replace(/[\s-]/g, "")
    : "";
}

async function hashToken(token: string) {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function publicGroup(group: StoredGroup): Group {
  const {
    members,
    previousPlan: _previousPlan,
    inviteTokenHash: _inviteTokenHash,
    e2eRunHash: _e2eRunHash,
    ...publicFields
  } = group;
  return {
    ...publicFields,
    analyticsDisabled: Boolean(group.e2eRunHash || group.analyticsDisabled),
    planRestore: planRestoreAvailable(group.planRestore) ? group.planRestore : undefined,
    members: members.map(
      ({
        recoveryPrompt: _recoveryPrompt,
        recoveryPromptSnoozeVersion: _recoveryPromptSnoozeVersion,
        tokenHash: _tokenHash,
        tokenHashes: _tokenHashes,
        ...member
      }) => member,
    ),
  };
}

function cleanText(value: unknown, maxLength = 80) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function cleanCredentials(value: unknown): Credentials | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<Credentials>;
  const groupId = cleanText(candidate.groupId, 100);
  const memberId = cleanText(candidate.memberId, 100);
  const token = cleanText(candidate.token, 200);
  const inviteToken = cleanText(candidate.inviteToken, 200);
  if (!groupId || !memberId || !token) return null;
  return {
    groupId,
    memberId,
    token,
    ...(inviteToken ? { inviteToken } : {}),
  };
}

function sessionCookie(credentials: Credentials) {
  const value = encodeURIComponent(JSON.stringify(credentials));
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

function clearedSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

function credentialsFromCookie(request: Request) {
  const cookie = request.headers.get("cookie") ?? "";
  const encoded = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  if (!encoded) return null;
  try {
    return cleanCredentials(JSON.parse(decodeURIComponent(encoded)));
  } catch {
    return null;
  }
}

function tokenHashes(member: StoredMember) {
  return [
    ...(member.tokenHashes ?? []),
    ...(member.tokenHash ? [member.tokenHash] : []),
  ];
}

function validatePlanDays(value: unknown): PlanDay[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5000) {
    return null;
  }

  const valid = value.every((day) => {
    if (!day || typeof day !== "object") return false;
    const candidate = day as PlanDay;
    return (
      typeof candidate.id === "string" &&
      typeof candidate.index === "number" &&
      /^\d{4}-\d{2}-\d{2}$/.test(candidate.date) &&
      typeof candidate.title === "string" &&
      Array.isArray(candidate.segments) &&
      candidate.segments.length > 0 &&
      candidate.segments.length <= 20 &&
      candidate.segments.every(
        (segment) =>
          typeof segment.id === "string" &&
          typeof segment.label === "string" &&
          typeof segment.section === "string",
      )
    );
  });
  if (!valid) return null;

  return value.map((day) => {
    const candidate = day as PlanDay;
    return {
      id: cleanText(candidate.id, 100),
      index: candidate.index,
      date: candidate.date,
      title: cleanText(candidate.title, 120),
      segments: candidate.segments.map((segment) => ({
        id: cleanText(segment.id, 120),
        label: cleanText(segment.label, 180),
        section: cleanText(segment.section, 80),
        referenceVersion: 1 as const,
      })),
    };
  });
}

async function authenticate(
  group: StoredGroup,
  credentials: Partial<Credentials>,
) {
  const member = group.members.find(
    (candidate) => candidate.id === credentials.memberId,
  );
  if (!member || !credentials.token) return null;
  const candidateHash = await hashToken(credentials.token);
  return tokenHashes(member).includes(candidateHash) ? member : null;
}

async function verifiedProfilePlans(values: unknown[], scope: string | null): Promise<ProfilePlan[]> {
  const candidates = new Map<string, Credentials>();
  for (const value of values) {
    const credentials = cleanCredentials(value);
    if (credentials && /^[a-f0-9-]{36}$/.test(credentials.groupId)) candidates.set(credentials.groupId, credentials);
  }
  const plans: ProfilePlan[] = [];
  const credentialsList = [...candidates.values()];
  for (let start = 0; start < credentialsList.length; start += 8) {
    const batch = await Promise.all(credentialsList.slice(start, start + 8).map(async credentials => {
      const state = await readGroupState(groupStateStore(credentials.groupId));
      if (!state || (state.group.e2eRunHash ?? null) !== scope) return null;
      const member = await authenticate(state.group, credentials);
      if (!member) return null;
      if (!member.isAdmin || !credentials.inviteToken ||
          await hashToken(credentials.inviteToken) !== state.group.inviteTokenHash) {
        delete credentials.inviteToken;
      }
      return { credentials, name: state.group.name, memberName: member.name };
    }));
    plans.push(...batch.filter(plan => plan !== null));
  }
  return plans;
}

const progressClocks = new WeakMap<Group, number>();

export async function storedGroup(groupId: string) {
  const store = groupStore();
  const state = await readGroupState(groupStateStore(groupId));
  if (!state) return null;
  // Older groups get a separate, write-once analytics identity. Do not rewrite
  // their baseline/progress or compete with group-state revisions on a read.
  if (!state.group.analyticsPlanId) {
    const key = `analytics-plan-v1/${groupId}`;
    try {
      let identity = await store.get(key, { type: "json" }) as { id: string } | null;
      if (!identity) {
        const candidate = { id: crypto.randomUUID() };
        await trackE2eResource(groupId, "plan-czytania-biblii-groups", key);
        const result = await store.set(key, JSON.stringify(candidate), { onlyIfNew: true });
        identity = result.modified ? candidate : await store.get(key, { type: "json" }) as { id: string } | null;
      }
      state.group.analyticsPlanId = identity?.id;
    } catch { /* Missing analytics metadata must not prevent reading or saves. */ }
  }
  const { blobs } = await store.list({ prefix: progressLogPrefix(groupId) });
  const keys = blobs.map(blob => blob.key);
  const group = applyProgressLog(state.group, keys);
  // Sequential requests must order after every observed operation even if the
  // function clocks share a millisecond or differ slightly across instances.
  progressClocks.set(group, keys.reduce((latest, key) => Math.max(latest,
    Number(key.split("/")[4]?.slice(0, 13)) || 0), 0));
  return group;
}

// Provision an isolated copy only. Never accept an existing group, member or role.
async function createDevProfiles(request: Request) {
  let today: string;
  try { today = readingStartDate(request.headers.get("x-reading-zone")); }
  catch { return error("Nieprawidłowa strefa czasowa."); }
  const group: StoredGroup = newDemoGroup(today, COLORS);
  const profiles: Credentials[] = [];
  for (const member of group.members.slice(0, scenarios.length)) {
    const token = randomToken();
    member.tokenHashes = [await hashToken(token)];
    profiles.push({ groupId: group.id, memberId: member.id, token });
  }
  profiles[0].inviteToken = randomToken();
  group.inviteTokenHash = await hashToken(profiles[0].inviteToken);
  const created = await groupStore().set(keyFor(group.id), JSON.stringify(group), { onlyIfNew: true });
  if (!created.modified) return error("Spróbuj ponownie.", 409);
  // Do not write a session cookie or return the admin’s view of the group.
  return json({ profiles, today }, 201);
}

async function createGroup(request: Request) {
  const store = groupStore();
  const body = (await request.json()) as {
    name?: unknown;
    ownerName?: unknown;
    startDate?: unknown;
    frequency?: Frequency;
    planDays?: unknown;
  };
  const name = cleanText(body.name);
  const ownerName = cleanPersonName(cleanText(body.ownerName));
  const planDays = validatePlanDays(body.planDays);
  const startDate = cleanText(body.startDate, 10);
  const frequency = body.frequency;

  if (!name || !ownerName || !planDays) {
    return error("Brakuje poprawnej nazwy, właściciela lub planu.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return error("Nieprawidłowa data rozpoczęcia.");
  }
  if (
    !frequency ||
    !["daily", "weekdays", "custom"].includes(frequency.kind) ||
    !Array.isArray(frequency.days) ||
    !frequency.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
  ) {
    return error("Nieprawidłowa częstotliwość.");
  }

  const groupId = crypto.randomUUID();
  const testRunHash = await e2eRunHash(request);
  if (testRunHash && !name.startsWith("E2E ")) return error("Test plans must start with E2E.");
  if (testRunHash) await registerE2eGroup(testRunHash, groupId);
  const memberId = crypto.randomUUID();
  const token = randomToken();
  const inviteToken = randomToken();
  const group: StoredGroup = {
    id: groupId,
    analyticsPlanId: crypto.randomUUID(),
    planTemplate: planTemplate(planDays),
    ...(testRunHash ? { e2eRunHash: testRunHash } : {}),
    name,
    createdAt: new Date().toISOString(),
    startDate,
    frequency,
    planDays,
    members: [
      {
        id: memberId,
        name: ownerName,
        color: COLORS[0],
        isAdmin: true,
        tokenHashes: [await hashToken(token)],
      },
    ],
    progress: { [memberId]: {} },
    inviteTokenHash: await hashToken(inviteToken),
  };

  const result = await store.set(keyFor(groupId), JSON.stringify(group), {
    onlyIfNew: true,
  });
  if (!result.modified) return error("Spróbuj ponownie.", 409);

  const credentials = { groupId, memberId, token, inviteToken };
  return json(
    { group: publicGroup(group), credentials },
    201,
    { "set-cookie": sessionCookie(credentials) },
  );
}

async function getGroup(groupId: string) {
  const group = await storedGroup(groupId);
  if (!group) return error("Nie znaleziono grupy.", 404);
  return json(publicGroup(group));
}

async function saveSession(request: Request) {
  const credentials = cleanCredentials(await request.json());
  if (!credentials) return error("Nieprawidłowa sesja.", 400);
  const group = await storedGroup(credentials.groupId);
  if (!group) return error("Nie znaleziono grupy.", 404);
  if (!(await authenticate(group, credentials))) {
    return error("Sesja wygasła.", 401);
  }
  return json(
    { group: publicGroup(group), credentials },
    200,
    { "set-cookie": sessionCookie(credentials) },
  );
}

async function restoreSession(request: Request) {
  const credentials = credentialsFromCookie(request);
  if (!credentials) return error("Brak zapisanej sesji.", 401);
  const group = await storedGroup(credentials.groupId);
  if (!group || !(await authenticate(group, credentials))) {
    return json(
      { error: "Sesja wygasła." },
      401,
      { "set-cookie": clearedSessionCookie() },
    );
  }
  return json({ group: publicGroup(group), credentials });
}

function clearSession() {
  return json(
    { ok: true },
    200,
    { "set-cookie": clearedSessionCookie() },
  );
}

async function recoveryCodeStatus(request: Request) {
  const credentials = cleanCredentials(await request.json());
  if (!credentials) return error("Nieprawidłowy dostęp.", 401);
  const group = await storedGroup(credentials.groupId);
  if (!group || !(await authenticate(group, credentials))) {
    return error("Nieprawidłowy dostęp.", 401);
  }
  const record = await recoveryStore().get(recoveryProfileKey(credentials), { type: "json" });
  return json({ hasCode: Boolean(record) });
}

async function createRecoveryCode(request: Request) {
  const credentials = cleanCredentials(await request.json());
  if (!credentials) return error("Nieprawidłowy dostęp.", 401);
  const group = await storedGroup(credentials.groupId);
  if (!group || !(await authenticate(group, credentials))) {
    return error("Nieprawidłowy dostęp.", 401);
  }
  const store = recoveryStore();
  const code = generateRecoveryCode();
  const codeHash = await hashRecoveryCode(code);
  const record: AccessRecovery = {
    groupId: credentials.groupId, memberId: credentials.memberId,
  };
  const created = await store.set(`code-${codeHash}`, JSON.stringify(record), { onlyIfNew: true });
  if (!created.modified) return error("Nie udało się utworzyć kodu. Spróbuj ponownie.", 409);
  // A collision must never register another group's existing code for deletion.
  await trackE2eResource(credentials.groupId, "plan-czytania-biblii-recovery", `code-${codeHash}`);
  await trackE2eResource(credentials.groupId, "plan-czytania-biblii-recovery", recoveryProfileKey(credentials));
  // One pointer per profile makes a newly issued code replace the old one.
  // Plaintext codes are never stored, including in the lookup record.
  await store.set(recoveryProfileKey(credentials), JSON.stringify({ codeHash }));
  return json({ code: formatRecoveryCode(code) }, 201);
}

async function redeemRecoveryCode(request: Request) {
  const body = (await request.json()) as { code?: unknown } | null;
  const code = normalizeRecoveryCode(body?.code);
  if (!code) return error("Kod odzyskiwania ma nieprawidłowy format.", 400);
  const store = recoveryStore();
  const codeHash = await hashRecoveryCode(code);
  const record = await store.get(`code-${codeHash}`, { type: "json" }) as AccessRecovery | null;
  if (!record) return error("Kod odzyskiwania jest nieprawidłowy lub został zastąpiony nowym.", 401);
  let credentials: Credentials | null = null;
  const response = await updateStoredGroup(record.groupId, async (group) => {
    const active = await store.get(recoveryProfileKey(record), { type: "json" }) as { codeHash: string } | null;
    const member = group.members.find((candidate) => candidate.id === record.memberId);
    if (!member || active?.codeHash !== codeHash) {
      return error("Kod odzyskiwania jest nieprawidłowy lub został zastąpiony nowym.", 401);
    }
    const token = randomToken();
    member.tokenHashes = [...tokenHashes(member), await hashToken(token)];
    delete member.tokenHash;
    credentials = { groupId: record.groupId, memberId: record.memberId, token };
  });
  if (response.status === 404) return error("Kod odzyskiwania jest nieprawidłowy lub został zastąpiony nowym.", 401);
  if (response.status !== 200 || !credentials) return response;
  return json(
    { group: await response.json(), credentials }, 201,
    { "set-cookie": sessionCookie(credentials) },
  );
}

async function createSessionTransfer(request: Request) {
  const credentials = cleanCredentials(await request.json());
  if (!credentials) return error("Nieprawidłowa sesja.", 400);
  const group = await storedGroup(credentials.groupId);
  if (!group) return error("Nie znaleziono grupy.", 404);
  const member = await authenticate(group, credentials);
  if (!member) return error("Sesja wygasła.", 401);

  let inviteToken: string | undefined;
  if (
    member.isAdmin &&
    credentials.inviteToken &&
    group.inviteTokenHash &&
    (await hashToken(credentials.inviteToken)) === group.inviteTokenHash
  ) {
    inviteToken = credentials.inviteToken;
  }

  return issueSessionTransfer({
    groupId: credentials.groupId, memberId: credentials.memberId,
    ...(inviteToken ? { inviteToken } : {}),
  });
}

async function issueSessionTransfer(profile: Omit<SessionTransfer, "expiresAt" | "usedAt">) {
  const store = groupStore();
  const expiresAt = new Date(Date.now() + TRANSFER_TTL_MS).toISOString();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = randomTransferCode();
    const transfer: SessionTransfer = {
      ...profile, expiresAt,
    };
    const key = await transferKey(code);
    const result = await store.set(
      key,
      JSON.stringify(transfer),
      { onlyIfNew: true },
    );
    if (result.modified) {
      await trackE2eResource(profile.groupId, "plan-czytania-biblii-groups", key);
      await trackE2eResource(profile.groupId, "plan-czytania-biblii-groups", `used-${key}`);
      return json({ code: formatTransferCode(code), expiresAt }, 201);
    }
  }
  return error("Nie udało się utworzyć kodu. Spróbuj ponownie.", 409);
}

async function redeemSessionTransfer(request: Request) {
  const store = groupStore();
  const body = (await request.json()) as { code?: unknown } | null;
  const code = cleanTransferCode(body?.code);
  if (!/^[2-9A-HJ-NP-Z]{8}$/.test(code)) return error("Kod ma nieprawidłowy format.", 400);

  const key = await transferKey(code);
  const entry = await store.getWithMetadata(key, {
    type: "json",
    consistency: "strong",
  });
  if (!entry) return error("Kod jest nieprawidłowy lub wygasł.", 404);
  const transfer = entry.data as SessionTransfer;
  if (transfer.usedAt || Date.parse(transfer.expiresAt) <= Date.now()) {
    return error("Kod jest nieprawidłowy lub wygasł.", 410);
  }

  const claimed = await store.set(`used-${key}`, "used", { onlyIfNew: true });
  if (!claimed.modified) return error("Kod został już wykorzystany.", 410);

  let credentials: Credentials | null = null;
  const response = await updateStoredGroup(
    transfer.groupId,
    async (group) => {
      if (transfer.issuedByAdminId && !group.members.some(
        (person) => person.id === transfer.issuedByAdminId && person.isAdmin,
      )) {
        return error("Administrator nie ma już uprawnień. Poproś o nowy link dostępu.", 403);
      }
      const member = group.members.find(
        (candidate) => candidate.id === transfer.memberId,
      );
      if (!member) return error("Użytkownik nie ma już dostępu.", 403);
      const token = randomToken();
      member.tokenHashes = [
        ...tokenHashes(member),
        await hashToken(token),
      ];
      delete member.tokenHash;
      credentials = {
        groupId: transfer.groupId,
        memberId: transfer.memberId,
        token,
        ...(transfer.inviteToken
          ? { inviteToken: transfer.inviteToken }
          : {}),
      };
    },
  );

  if (response.status !== 200 || !credentials) return response;
  const group = (await response.json()) as Group;
  return json(
    { group, credentials },
    201,
    { "set-cookie": sessionCookie(credentials) },
  );
}

async function updateStoredGroup(
  groupId: string,
  updater: (group: StoredGroup) => Promise<Response | void>,
) {
  const rejected = await changeGroupState(groupStateStore(groupId), updater);
  if (rejected) {
    const body = await rejected.json() as { error: string };
    return error(body.error, rejected.status);
  }
  const current = await storedGroup(groupId);
  return current ? json(publicGroup(current)) : error("Nie znaleziono grupy.", 404);
}

async function updateProgress(request: Request, groupId: string) {
  const body = (await request.json()) as Partial<Credentials> & {
    segmentId?: unknown;
    completed?: unknown;
    indices?: unknown;
    migrate?: unknown;
  };
  const segmentId = cleanText(body.segmentId, 120);
  const group = await storedGroup(groupId);
  if (!group) return error("Nie znaleziono grupy.", 404);
  const member = await authenticate(group, body);
  if (!member) return error("Nieprawidłowy link dostępu.", 401);
  const segments = group.planDays.flatMap(day => day.segments);
  const segmentIndex = (group.progressSegmentIds ?? segments.map(segment => segment.id)).indexOf(segmentId);
  if (segmentIndex < 0 || !segments.some(segment => segment.id === segmentId) || typeof body.completed !== "boolean") {
    return error("Nieprawidłowy fragment.");
  }

  if (body.groupId !== groupId) return error("Nieprawidłowy link dostępu.", 401);
  const count = readingChapters(segments.find(segment => segment.id === segmentId)!).length;
  if (body.indices !== undefined && (!Array.isArray(body.indices) || !body.indices.length ||
    body.indices.length > count || body.indices.some(index => !Number.isInteger(index) || index < 0 || index >= count))) {
    return error("Nieprawidłowe rozdziały.");
  }
  if (body.migrate !== undefined && (body.migrate !== true || body.completed !== true || !Array.isArray(body.indices))) {
    return error("Nieprawidłowa migracja.");
  }
  // Each operation has its own key. Parallel writes never replace another
  // person's progress or another reading's update, unlike whole-group writes.
  const timestamp = Math.max(Date.now(), (progressClocks.get(group) ?? 0) + 1);
  await groupStore().set(
    body.indices === undefined ? progressLogKey(groupId, member.id, segmentIndex, body.completed, timestamp)
      : chapterProgressLogKey(groupId, member.id, segmentIndex, body.completed, body.indices as number[], body.migrate === true, timestamp),
    "{}",
  );
  const current = await storedGroup(groupId);
  return json(publicGroup(current ?? group));
}

async function replacePlan(request: Request, groupId: string) {
  const body = await request.json() as Partial<Credentials & PlanReplacementInput> | null;
  if (!body) return error("Nieprawidłowy plan.");
  if (body.groupId !== groupId) return error("Nieprawidłowy link dostępu.", 401);
  const planDays = validatePlanDays(body.planDays);
  const frequency = body.frequency;
  if (!planDays || !isPlanDate(body.startDate) || typeof body.expectedRevision !== "string" ||
      !frequency || !["daily", "weekdays", "custom"].includes(frequency.kind) ||
      !Array.isArray(frequency.days) || (frequency.kind === "custom" && !frequency.days.length) ||
      !frequency.days.every(day => Number.isInteger(day) && day >= 0 && day <= 6) ||
      planDays.some(day => !isPlanDate(day.date) || day.segments.some(segment => !segment.label))) {
    return error("Nieprawidłowy plan, daty lub dni czytania.");
  }
  // Reject oversized text before normalization; otherwise preview and save could match different passages.
  const planError = replacementPlanError(body.planDays!);
  if (planError) return error(planError);
  return updateStoredGroup(groupId, async group => {
    const member = await authenticate(group, body);
    if (!member) return error("Nieprawidłowy link dostępu.", 401);
    if (!member.isAdmin) return error("Tylko administrator może podmienić plan.", 403);
    if ((group.planRevision ?? "") !== body.expectedRevision) {
      return error("Plan został już podmieniony. Odśwież plan i sprawdź podgląd ponownie.", 409);
    }
    // Keep the existing log index forever: requests already in flight still
    // refer to the same reading even when its position changes in the new plan.
    const { blobs } = await groupStore().list({ prefix: progressLogPrefix(groupId) });
    const hydrated = applyProgressLog(group, blobs.map(blob => blob.key));
    Object.assign(group, replaceGroupPlan(hydrated, {
      planDays, startDate: body.startDate!, frequency, expectedRevision: body.expectedRevision!,
    }));
  });
}

async function resetPlan(request: Request, groupId: string) {
  const body = await request.json() as Partial<Credentials & PlanResetInput> | null;
  if (!body || body.groupId !== groupId) return error("Nieprawidłowy link dostępu.", 401);
  const { startDate, expectedRevision } = body;
  if (!isPlanDate(startDate) || typeof expectedRevision !== "string") {
    return error("Nieprawidłowa data rozpoczęcia lub wersja planu.");
  }
  return updateStoredGroup(groupId, async group => {
    const member = await authenticate(group, body);
    if (!member) return error("Nieprawidłowy link dostępu.", 401);
    if (!member.isAdmin) return error("Tylko administrator może zresetować plan.", 403);
    if ((group.planRevision ?? "") !== expectedRevision) {
      return error("Plan został już zmieniony. Odśwież plan i spróbuj ponownie.", 409);
    }
    const { blobs } = await groupStore().list({ prefix: progressLogPrefix(groupId) });
    const hydrated = applyProgressLog(group, blobs.map(blob => blob.key));
    try {
      Object.assign(group, resetGroupPlan(hydrated, { startDate, expectedRevision }));
    } catch (caught) {
      if (caught instanceof RangeError) return error("Nowy harmonogram wykracza poza zakres obsługiwanych dat.");
      throw caught;
    }
  });
}

async function restorePlan(request: Request, groupId: string) {
  const body = await request.json() as Partial<Credentials & { expectedRevision: string }> | null;
  if (!body || body.groupId !== groupId) return error("Nieprawidłowy link dostępu.", 401);
  if (typeof body.expectedRevision !== "string") return error("Brak wersji planu.");
  return updateStoredGroup(groupId, async group => {
    const member = await authenticate(group, body);
    if (!member) return error("Nieprawidłowy link dostępu.", 401);
    if (!member.isAdmin) return error("Tylko administrator może przywrócić plan.", 403);
    if ((group.planRevision ?? "") !== body.expectedRevision) return error("Plan został już zmieniony. Odśwież plan i spróbuj ponownie.", 409);
    if (!group.previousPlan) return error("Brak poprzedniego planu do przywrócenia.", 404);
    if (!planRestoreAvailable(group.previousPlan)) return error("Minęło 7 dni. Przywrócenie poprzedniego planu nie jest już dostępne.", 410);
    Object.assign(group, restoreGroupPlan(group, body.expectedRevision));
  });
}

async function ensureInvite(request: Request, groupId: string) {
  const body = (await request.json()) as Partial<Credentials>;
  let inviteCredentials: Credentials | null = null;

  const response = await updateStoredGroup(groupId, async (group) => {
    const current = await authenticate(group, body);
    if (!current?.isAdmin || !body.memberId || !body.token) {
      return error("Tylko administrator może zapraszać.", 403);
    }

    let inviteToken = cleanText(body.inviteToken, 200);
    const tokenMatches =
      inviteToken &&
      group.inviteTokenHash &&
      (await hashToken(inviteToken)) === group.inviteTokenHash;

    if (!tokenMatches) {
      inviteToken = randomToken();
      group.inviteTokenHash = await hashToken(inviteToken);
    }

    inviteCredentials = {
      groupId,
      memberId: body.memberId,
      token: body.token,
      inviteToken,
    };
  });

  if (response.status !== 200 || !inviteCredentials) return response;
  return json(
    inviteCredentials,
    200,
    { "set-cookie": sessionCookie(inviteCredentials) },
  );
}

async function joinGroup(request: Request, groupId: string) {
  const body = (await request.json()) as {
    name?: unknown;
    inviteToken?: unknown;
    readingStart?: unknown;
    timeZone?: unknown;
  };
  if (body.readingStart !== undefined && body.readingStart !== "beginning" && body.readingStart !== "group") return error("Nieprawidłowe miejsce startu.");
  let today: string;
  try { today = readingStartDate(body.timeZone); }
  catch (caught) { return error((caught as Error).message); }
  const name = cleanPersonName(cleanText(body.name));
  const inviteToken = cleanText(body.inviteToken, 200);
  if (!name) return error("Podaj imię.");
  if (!inviteToken) return error("Link zaproszenia jest nieprawidłowy.", 401);

  let createdCredentials: Credentials | null = null;
  const response = await updateStoredGroup(groupId, async (group) => {
    if (
      !group.inviteTokenHash ||
      (await hashToken(inviteToken)) !== group.inviteTokenHash
    ) {
      return error("Link zaproszenia jest nieprawidłowy.", 401);
    }
    let readingStart: Member["readingStart"];
    try { readingStart = createReadingStart(group, body.readingStart === "group" ? "group" : "beginning", today); }
    catch (caught) { return error((caught as Error).message, 409); }
    const memberId = crypto.randomUUID();
    const token = randomToken();
    if (group.members.length >= 100) {
      return error("Grupa osiągnęła limit 100 osób.", 409);
    }
    group.members.push({
      id: memberId,
      name,
      readingStart,
      color: COLORS[group.members.length % COLORS.length],
      isAdmin: false,
      tokenHashes: [await hashToken(token)],
    });
    group.progress[memberId] = {};
    createdCredentials = { groupId, memberId, token };
  });

  if (response.status !== 200 || !createdCredentials) return response;
  const group = (await response.json()) as Group;
  return json(
    { group, credentials: createdCredentials },
    201,
    { "set-cookie": sessionCookie(createdCredentials) },
  );
}

async function removeMember(
  request: Request,
  groupId: string,
  memberId: string,
) {
  const body = (await request.json()) as Partial<Credentials>;

  return updateStoredGroup(groupId, async (group) => {
    const current = await authenticate(group, body);
    if (!current?.isAdmin) {
      return error("Tylko administrator może usuwać osoby.", 403);
    }
    const member = group.members.find((candidate) => candidate.id === memberId);
    if (!member) return error("Nie znaleziono osoby.", 404);
    if (member.isAdmin) {
      return error("Nie można usunąć administratora.", 409);
    }

    group.members = group.members.filter(
      (candidate) => candidate.id !== memberId,
    );
    delete group.progress[memberId];
  });
}

async function includeSkippedReadings(request: Request, groupId: string) {
  const credentials = cleanCredentials(await request.json());
  if (!credentials || credentials.groupId !== groupId) return error("Nieprawidłowy dostęp.", 401);
  return updateStoredGroup(groupId, async group => {
    const member = await authenticate(group, credentials);
    if (!member) return error("Nieprawidłowy dostęp.", 401);
    member.readingStart = { skippedSegmentIds: [] };
  });
}

async function createMemberAccess(request: Request, groupId: string, memberId: string) {
  const credentials = cleanCredentials(await request.json());
  if (!credentials || credentials.groupId !== groupId) return error("Nieprawidłowy dostęp.", 401);
  const group = await storedGroup(groupId);
  if (!group) return error("Nie znaleziono grupy.", 404);
  const current = await authenticate(group, credentials);
  if (!current?.isAdmin) return error("Tylko administrator może przywracać dostęp.", 403);
  if (!group.members.some((person) => person.id === memberId)) return error("Nie znaleziono osoby.", 404);
  // The code points to the selected member, never to the issuing admin.
  // No invitation secret is copied into the restored member's session.
  return issueSessionTransfer({ groupId, memberId, issuedByAdminId: current.id });
}

async function updateMemberRole(request: Request, groupId: string, memberId: string) {
  const value = await request.json();
  const credentials = cleanCredentials(value);
  if (!credentials || credentials.groupId !== groupId) return error("Nieprawidłowy dostęp.", 401);
  const isAdmin = (value as { isAdmin?: unknown }).isAdmin;
  if (typeof isAdmin !== "boolean") return error("Nieprawidłowa rola.", 400);
  return updateStoredGroup(groupId, async (group) => {
    const current = await authenticate(group, credentials);
    if (!current?.isAdmin) return error("Tylko administrator może zmieniać role.", 403);
    const member = group.members.find((person) => person.id === memberId);
    if (!member) return error("Nie znaleziono osoby.", 404);
    if (!isAdmin && member.isAdmin && !group.members.some(
      (person) => person.id !== memberId && person.isAdmin,
    )) return error("Grupa musi mieć co najmniej jednego administratora.", 409);
    member.isAdmin = isAdmin;
  });
}

async function changeSchedule(request: Request, groupId: string, pause: boolean) {
  const value = await request.json() as Record<string, unknown>;
  const credentials = cleanCredentials(value);
  if (!credentials || credentials.groupId !== groupId) return error("Nieprawidłowy dostęp.", 401);
  if (!value || !Number.isSafeInteger(value.expectedVersion) || Number(value.expectedVersion) < 0 ||
      typeof value.expectedPlanRevision !== "string") return error("Nieprawidłowa wersja.");
  let today: string;
  try { today = readingStartDate(value.timeZone); } catch { return error("Nieprawidłowa strefa czasowa."); }
  const rejected = await changeGroupState(groupStateStore(groupId), async group => {
    const member = await authenticate(group, credentials);
    if (!member) return error("Nieprawidłowy dostęp.", 401);
    const current = await storedGroup(groupId);
    if (!current) return error("Nie znaleziono grupy.", 404);
    try {
      const schedule = { ...group, progress: current.progress, chapterProgress: current.chapterProgress };
      if (pause) {
        if (!member.isAdmin) return error("Tylko administrator może wstrzymać lub wznowić plan grupy.", 403);
        if (value.scope !== "group") return error("Odśwież aplikację przed zmianą planu grupy.", 409);
        group.planPause = changePause(schedule, value.days, today, value.expectedVersion as number, value.expectedPlanRevision as string);
      } else {
        member.personalTempo = nextTempo(schedule, member.id, value.days as number[] | null, today,
          value.expectedVersion as number, value.expectedPlanRevision as string);
      }
    }
    catch (cause) { return error((cause as Error).message, /zmienion|zmieniono/.test((cause as Error).message) ? 409 : 400); }
  });
  if (rejected) return rejected;
  return json(publicGroup((await storedGroup(groupId))!));
}

async function recoveryPrompt(request: Request, groupId: string, resetLegacySnoozes: boolean) {
  const value = await request.json();
  const credentials = cleanCredentials(value);
  if (!credentials || credentials.groupId !== groupId) return error("Nieprawidłowy dostęp.", 401);
  const action = (value as { action?: unknown }).action;
  if (action !== "read" && action !== "later" && action !== "never" && action !== "reset" && action !== "stop") return error("Nieprawidłowa operacja.");
  if (action === "read") {
    const group = await storedGroup(groupId);
    if (!group) return error("Nie znaleziono grupy.", 404);
    const member = await authenticate(group, credentials);
    const preference = member?.recoveryPrompt ?? DEFAULT_RECOVERY_PROMPT;
    // Branch deploys invalidate legacy snoozes; opt-outs and new decisions survive.
    const effective = resetLegacySnoozes && !preference.disabled && member?.recoveryPromptSnoozeVersion !== 1
      ? { ...preference, snoozedUntil: null } : preference;
    return member ? json(effective) : error("Nieprawidłowy dostęp.", 401);
  }
  let preference = recoveryPromptPreference(action);
  const rejected = await changeGroupState(groupStateStore(groupId), async group => {
    const member = await authenticate(group, credentials);
    if (!member) return error("Nieprawidłowy dostęp.", 401);
    if (action === "stop" && member.recoveryPrompt?.disabled) preference = member.recoveryPrompt;
    member.recoveryPrompt = preference;
    member.recoveryPromptSnoozeVersion = 1;
  });
  return rejected ?? json(preference);
}

async function notifications(request: Request, groupId: string, scope: string) {
  const value = await request.json();
  if (!value || typeof value !== "object") return error("Nieprawidłowa operacja.");
  const body = value as Partial<Credentials> & { deviceId?: unknown; settings?: unknown; subscription?: unknown; action?: unknown };
  const credentials = cleanCredentials(value);
  if (!credentials) return error("Nieprawidłowy link dostępu.", 401);
  const group = await storedGroup(groupId);
  if (!group) return error("Nie znaleziono grupy.", 404);
  const member = await authenticate(group, credentials);
  if (!member) return error("Nieprawidłowy link dostępu.", 401);
  // Synthetic subscriptions never enter the production scheduler, even if a
  // secondary test browser omits the run header.
  if (group.e2eRunHash) scope = `e2e-${group.e2eRunHash}`;
  if (typeof body.deviceId !== "string" || !/^[a-f0-9-]{36}$/.test(body.deviceId)) {
    return error("Nieprawidłowe urządzenie.");
  }
  const store = reminderStore();
  const key = reminderKey(scope, body.deviceId, groupId, member.id);
  const record = await store.get(key, { type: "json" }) as StoredReminder | null;
  const ownRecord = record?.groupId === groupId && record.memberId === member.id ? record : null;
  const publicSettings = (value: StoredReminder | null) => value ? {
    enabled: value.enabled, time: value.time, timeZone: value.timeZone,
  } : null;
  if (body.action === "read") return json(publicSettings(ownRecord));
  if (body.action === "disable") {
    if (ownRecord) await store.delete(key);
    return json({ enabled: false });
  }
  if (body.action === "save") {
    const subscription = body.subscription === undefined ? ownRecord?.subscription : body.subscription;
    if (!validReminderSettings(body.settings) || !body.settings.enabled || !validPushSubscription(subscription)) {
      return error("Nieprawidłowa godzina, strefa czasowa lub subskrypcja powiadomień.");
    }
    if (!pushConfigured()) return error("Powiadomienia nie są jeszcze skonfigurowane na serwerze.", 503);
    const reminder: StoredReminder = {
      enabled: true, time: body.settings.time, timeZone: body.settings.timeZone,
      deviceId: body.deviceId, groupId, memberId: member.id,
      subscription: { endpoint: subscription.endpoint, keys: {
        p256dh: subscription.keys.p256dh, auth: subscription.keys.auth,
      } },
      origin: new URL(request.url).origin,
    };
    await trackE2eResource(groupId, "plan-czytania-notifications", key);
    await store.setJSON(key, reminder);
    return json(publicSettings(reminder));
  }
  if (body.action === "test") {
    if (!ownRecord?.enabled) return error("Najpierw włącz powiadomienia.", 409);
    const payload = testReminder(group, member.id, body.deviceId, new Date(), ownRecord.timeZone);
    if (!payload) return error("W planie nie ma fragmentów do pokazania w powiadomieniu testowym.", 409);
    const rateKey = `tests/${encodeURIComponent(scope)}/${body.deviceId}/${Math.floor(Date.now() / 60000)}`;
    await trackE2eResource(groupId, "plan-czytania-notifications", rateKey);
    const claim = await store.set(rateKey, "sent", { onlyIfNew: true });
    if (!claim.modified) return error("Poczekaj minutę przed kolejnym testem.", 429);
    try {
      await sendReminder(ownRecord, payload);
      return json({ ok: true });
    } catch (caught) {
      const status = (caught as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await store.delete(key);
        return error("Subskrypcja wygasła. Włącz powiadomienia ponownie.", 410);
      }
      return error("Nie udało się wysłać powiadomienia. Spróbuj ponownie za minutę.", 503);
    }
  }
  return error("Nieprawidłowa operacja.");
}

async function resumeReading(request: Request, groupId: string) {
  const input = await request.json() as Record<string, unknown>;
  const credentials = cleanCredentials(input);
  if (!credentials || credentials.groupId !== groupId) return error("Nieprawidłowy dostęp.", 401);
  let today: string;
  try { today = readingStartDate(input.timeZone); }
  catch { return error("Nieprawidłowa strefa czasowa."); }
  return updateStoredGroup(groupId, async group => {
    const member = await authenticate(group, credentials);
    if (!member) return error("Nieprawidłowy dostęp.", 401);
    if (input.today !== today || (group.planRevision ?? "") !== input.expectedPlanRevision)
      return error("Zmieniła się data lub plan. Odśwież dane.", 409);
    const current = await storedGroup(groupId);
    if (!current) return error("Nie znaleziono grupy.", 404);
    try {
      member.readingStart = resumeWithGroup(current, member.id, today);
    }
    catch (cause) { return error((cause as Error).message, 409); }
  });
}

async function dispatch(request: Request, context: Context) {
  try {
    const url = new URL(request.url);
    const marker = url.pathname.includes("/.netlify/functions/api/")
      ? "/.netlify/functions/api/"
      : "/api/";
    const route = url.pathname.split(marker)[1]?.split("/").filter(Boolean) ?? [];

    if (route.join("/") === "dev/profiles") {
      if (context.deploy?.context !== "branch-deploy" || url.hostname !== "develop--plan-czytania.netlify.app" ||
          request.method !== "POST" || request.headers.get("x-reading-demo") !== "create" || e2eRunToken(request))
        return error("Nie znaleziono.", 404);
      return await createDevProfiles(request);
    }

    if (request.method === "POST" && route.length === 3 && route[0] === "groups") {
      if (route[2] === "resume") return resumeReading(request, route[1]);
      if (route[2] === "view") {
        const credentials = cleanCredentials(await request.json());
        const group = await storedGroup(route[1]);
        if (!group || !credentials || credentials.groupId !== route[1] || !await authenticate(group, credentials))
          return error("Nieprawidłowy dostęp.", 401);
        return json(publicGroup(group));
      }
    }
    if (route[0] === "e2e" && route[1] === "cleanup") {
      if (request.method === "GET" && route.length === 2) return cleanupE2e(request);
      if (request.method === "DELETE" && route.length === 3) return cleanupE2e(request, route[2]);
      return error("Nieprawidłowa operacja.", 405);
    }

    if (route[0] === "profile-sync" && route.length === 2) {
      return await profileSync(request, route[1], verifiedProfilePlans, context.ip ?? "local");
    }

    if (request.method === "GET" && route.join("/") === "notifications/config") {
      return json({
        publicKey: pushConfigured() ? Netlify.env.get("READING_PUSH_VAPID_PUBLIC_KEY") : null,
        scheduled: context.deploy.context === "production" && !e2eRunToken(request),
        missingKeys: missingPushConfiguration(),
      });
    }
    if (request.method === "POST" && route.length === 3 && route[0] === "groups" && (route[2] === "personal-tempo" || route[2] === "plan-pause")) {
      return changeSchedule(request, route[1], route[2] === "plan-pause");
    }
    if (request.method === "POST" && route.length === 3 && route[0] === "groups" && route[2] === "recovery-prompt") {
      return recoveryPrompt(request, route[1], context.deploy.context === "branch-deploy");
    }
    if (request.method === "POST" && route.length === 3 && route[0] === "groups" && route[2] === "notifications") {
      const scope = context.deploy.context === "production" ? "production" : url.origin;
      return await notifications(request, route[1], scope);
    }

    if (request.method === "POST" && route.length === 1 && route[0] === "groups") {
      return createGroup(request);
    }
    if (request.method === "GET" && route.length === 1 && route[0] === "session") {
      return restoreSession(request);
    }
    if (request.method === "POST" && route.length === 1 && route[0] === "session") {
      return saveSession(request);
    }
    if (
      request.method === "POST" &&
      route.length === 5 && route[0] === "groups" && route[2] === "members"
    ) {
      if (route[4] === "access") return createMemberAccess(request, route[1], route[3]);
      if (route[4] === "role") return updateMemberRole(request, route[1], route[3]);
    }
    if (
      request.method === "DELETE" &&
      route.length === 1 &&
      route[0] === "session"
    ) {
      return clearSession();
    }
    if (
      request.method === "POST" &&
      route.length === 2 &&
      route[0] === "session" &&
      route[1] === "recovery-code"
    ) {
      return createRecoveryCode(request);
    }
    if (
      request.method === "POST" &&
      route.length === 3 &&
      route[0] === "session" &&
      route[1] === "recovery-code"
    ) {
      if (route[2] === "status") return recoveryCodeStatus(request);
      if (route[2] === "redeem") return redeemRecoveryCode(request);
    }
    if (
      request.method === "POST" &&
      route.length === 2 &&
      route[0] === "session" &&
      route[1] === "transfers"
    ) {
      return createSessionTransfer(request);
    }
    if (
      request.method === "POST" &&
      route.length === 3 &&
      route[0] === "session" &&
      route[1] === "transfers" &&
      route[2] === "redeem"
    ) {
      return redeemSessionTransfer(request);
    }
    if (
      request.method === "GET" &&
      route.length === 2 &&
      route[0] === "groups"
    ) {
      return getGroup(route[1]);
    }
    if (request.method === "POST" && route.length === 4 && route[0] === "groups" &&
      route[2] === "plan" && route[3] === "reset") return resetPlan(request, route[1]);
    if (request.method === "POST" && route.length === 4 && route[0] === "groups" &&
      route[2] === "plan" && route[3] === "restore") return restorePlan(request, route[1]);
    if (
      request.method === "POST" &&
      route.length === 3 &&
      route[0] === "groups" &&
      route[2] === "plan"
    ) {
      return replacePlan(request, route[1]);
    }
    if (
      request.method === "POST" &&
      route.length === 3 &&
      route[0] === "groups" &&
      route[2] === "progress"
    ) {
      return updateProgress(request, route[1]);
    }
    if (
      request.method === "POST" &&
      route.length === 3 &&
      route[0] === "groups" &&
      route[2] === "invite"
    ) {
      return ensureInvite(request, route[1]);
    }
    if (
      request.method === "POST" &&
      route.length === 3 &&
      route[0] === "groups" &&
      route[2] === "join"
    ) {
      return joinGroup(request, route[1]);
    }
    if (request.method === "POST" && route.length === 3 && route[0] === "groups" && route[2] === "include-skipped") {
      return includeSkippedReadings(request, route[1]);
    }
    if (
      request.method === "DELETE" &&
      route.length === 4 &&
      route[0] === "groups" &&
      route[2] === "members"
    ) {
      return removeMember(request, route[1], route[3]);
    }
    return error("Nie znaleziono endpointu.", 404);
  } catch (caught) {
    console.error(caught);
    return error("Wewnętrzny błąd serwera.", 500);
  }
}

// Filter at the response boundary so a session, a transfer, and a progress
// write cannot accidentally return different views of the same group.
export default async (request: Request, context: Context) => {
  if (context.deploy?.context !== "branch-deploy") return dispatch(request, context);
  const isWrite = request.method === "POST" || request.method === "DELETE";
  const body = isWrite && request.body ? request.clone() : null;
  const response = await dispatch(request, context);
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) return response;
  const data = await response.clone().json() as Group & { group?: Group; credentials?: Credentials };
  if (!data || typeof data !== "object") return response;
  const group: Group = data.group ?? data;
  if (!Array.isArray(group.members) || !Array.isArray(group.planDays)) return response;
  // Session endpoints issue verified credentials. Bare group responses to
  // writes always authenticate the actor in dispatch. Public GET has no actor.
  const viewer = data.group ? data.credentials?.memberId : (await body?.json() as Partial<Credentials> | undefined)?.memberId;
  let zone = request.headers.get("x-reading-zone") || "Europe/Warsaw";
  try { readingStartDate(zone); } catch { zone = "Europe/Warsaw"; }
  const visible = groupForViewer(group, viewer, readingStartDate(zone), zone);
  return Response.json(data.group ? { ...data, group: visible } : visible,
    { status: response.status, headers: response.headers });
};

export const config: Config = {
  path: "/api/*",
};
