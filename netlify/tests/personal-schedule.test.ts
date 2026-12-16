import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Context } from "@netlify/functions";

const memory = vi.hoisted(() => new Map<string, string>());
vi.mock("@netlify/blobs", () => ({ getStore: ({ name }: { name: string }) => ({
  get: async (key: string, options?: { type?: string }) => {
    const value = memory.get(`${name}/${key}`);
    return value === undefined ? null : options?.type === "json" ? JSON.parse(value) : value;
  },
  set: async (key: string, value: string, options?: { onlyIfNew?: boolean }) => {
    const fullKey = `${name}/${key}`;
    if (options?.onlyIfNew && memory.has(fullKey)) return { modified: false };
    memory.set(fullKey, value); return { modified: true };
  },
  list: async ({ prefix }: { prefix: string }) => ({ blobs: [...memory.keys()]
    .filter(key => key.startsWith(`${name}/${prefix}`)).map(key => ({ key: key.slice(name.length + 1) })) }),
}) }));
import handler from "../functions/api.mts";
import type { Credentials, Group } from "../../src/types";
const frequency = { kind: "daily", days: [] };
const days = (labels: string[]) => labels.map((label, index) => ({ id: `d${index}`, index,
  date: "2026-10-19", title: "Dzień", segments: [{ id: `s${index}`, label, section: "Fragment" }] }));
async function call(path: string, data?: unknown) {
  return handler(new Request(`https://example.com/api${path}`, data === undefined ? {} : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  }), {} as Context);
}
async function fixture() {
  const response = await call("/groups", { name: "Unit plan", ownerName: "Adam", startDate: "2026-10-19",
    frequency, planDays: days(["Rdz 1", "Mt 1", "Ps 1"]) });
  expect(response.status).toBe(201);
  return response.json() as Promise<{ group: Group; credentials: Credentials }>;
}
beforeEach(() => {
  memory.clear();
  // In-memory requests can finish in the same millisecond. Give sequential
  // writes distinct timestamps, the ordering resolution of the progress log.
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now++);
});
afterEach(() => vi.restoreAllMocks());
it("validates join choice and persists isolated personal start without inventing progress", async () => {
  const session = await fixture(); const base = `/groups/${session.group.id}`;
  // Make dates relative to the server clock to exercise the real join calculation.
  const planDays = days(["Rdz 1", "Rdz 2", "Rdz 3"]).map((day, index) => ({ ...day,
    date: new Date(Date.now() + (index - 1) * 86400000).toISOString().slice(0, 10) }));
  expect((await call(base + "/plan", { ...session.credentials, planDays, startDate: planDays[0].date, frequency, expectedRevision: "" })).status).toBe(200);
  expect((await call(base + "/join", { name: "Nowa", inviteToken: session.credentials.inviteToken, readingStart: "bad" })).status).toBe(400);
  expect((await call(base + "/join", { name: "Nowa", inviteToken: session.credentials.inviteToken, readingStart: "group", timeZone: "bad" })).status).toBe(400);
  const join = async (readingStart: string) => {
    const response = await call(base + "/join", { name: "Nowa", inviteToken: session.credentials.inviteToken, readingStart });
    expect(response.status).toBe(201); return response.json() as Promise<{ group: Group; credentials: Credentials }>;
  };
  const first = await join("beginning"), second = await join("group");
  const member = second.group.members.find(m => m.id === second.credentials.memberId)!;
  expect(member.readingStart?.skippedSegmentIds).toHaveLength(1);
  expect(member.readingStart?.autoRecoveryAt).toBeUndefined();
  expect(first.group.members.find(m => m.id === first.credentials.memberId)?.readingStart?.autoRecoveryAt).toBeTruthy();
  expect(second.group.progress[second.credentials.memberId]).toEqual({});
  expect(second.group.planDays).toEqual(first.group.planDays);
  expect((await call(base + "/include-skipped", { ...second.credentials, token: "wrong" })).status).toBe(401);
  expect((await call(base + "/include-skipped", { ...second.credentials, groupId: "other" })).status).toBe(401);
  const segmentId = second.group.planDays[1].segments[0].id;
  expect((await call(base + "/progress", { ...second.credentials, segmentId, completed: true })).status).toBe(200);
  const returned = await call(base + "/include-skipped", second.credentials); expect(returned.status).toBe(200);
  const group = await returned.json() as Group;
  expect(group.members.find(m => m.id === second.credentials.memberId)?.readingStart?.skippedSegmentIds).toEqual([]);
  expect(group.progress[second.credentials.memberId][segmentId]).toBeTruthy();
  expect(group.progress[session.credentials.memberId]).toEqual({});
  expect(group.members.find(m => m.id === first.credentials.memberId)?.readingStart?.autoRecoveryAt).toBeTruthy();
});

it("persists personal cadence for one authenticated member, rejects stale devices and preserves the group", async () => {
  const session = await fixture(); const base = `/groups/${session.group.id}`;
  const input = { ...session.credentials, days: [1, 3, 5], expectedVersion: 0, expectedPlanRevision: "", timeZone: "Europe/Warsaw" };
  expect((await call(base + "/personal-tempo", { ...input, token: "invalid" })).status).toBe(401);
  expect((await call(base + "/personal-tempo", { ...input, days: [] })).status).toBe(400);
  expect((await call(base + "/personal-tempo", { ...input, timeZone: "invalid" })).status).toBe(400);
  const saved = await call(base + "/personal-tempo", input); expect(saved.status).toBe(200);
  const next = await saved.json() as Group;
  const tempo = next.members[0].personalTempo!;
  expect(tempo.version).toBe(1); expect(tempo.changes[0].days).toEqual([1, 3, 5]);
  expect(next.planDays).toEqual(session.group.planDays); expect(next.progress).toEqual(session.group.progress);
  expect((await call(base + "/personal-tempo", { ...input, days: [6] })).status).toBe(409);
  const fetched = await (await call(base)).json() as Group;
  expect(fetched.members[0].personalTempo).toEqual(tempo);
  expect((await call(base + "/personal-tempo", { ...input, days: null, expectedVersion: 1 })).status).toBe(200);
  const cancelled = await (await call(base)).json() as Group;
  expect(cancelled.members[0].personalTempo?.changes).toHaveLength(0);
});

it("serializes competing cadence writes and never overwrites the winner", async () => {
  const session = await fixture(); const path = `/groups/${session.group.id}/personal-tempo`;
  const input = { ...session.credentials, expectedVersion: 0, expectedPlanRevision: "", timeZone: "UTC" };
  const responses = await Promise.all([call(path, { ...input, days: [1] }), call(path, { ...input, days: [6] })]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
  const winner = await responses.find(r => r.status === 200)!.json() as Group;
  const actual = await (await call(`/groups/${session.group.id}`)).json() as Group;
  expect(actual.members[0].personalTempo).toEqual(winner.members[0].personalTempo);
});

it("resumes only the authenticated profile, retaining chapters and rejecting stale dates and revisions", async () => {
  const { credentials, group } = await fixture();
  const base = `/groups/${group.id}`;
  const day = (delta: number) => new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);
  const planDays = days(["Rdz 1", "Mt 1–3", "Ps 1"]).map((d,i) => ({ ...d, date: day(i-2) }));
  const saved = await call(base + "/plan", { ...credentials, planDays, startDate: day(-2), frequency, expectedRevision: "" });
  const plan = await saved.json() as Group;
  const [first, second] = plan.planDays.map(d => d.segments[0].id);
  await call(base + "/progress", { ...credentials, segmentId: first, completed: true });
  await call(base + "/progress", { ...credentials, segmentId: second, completed: true, indices: [1] });
  const input = { ...credentials, today: day(0), timeZone: "UTC", expectedPlanRevision: plan.planRevision };
  for (const [changes, status] of [[{ token: "wrong" }, 401], [{ today: day(-1) }, 409],
    [{ expectedPlanRevision: "old" }, 409], [{ timeZone: "invalid" }, 400]] as const) {
    expect((await call(base + "/resume", { ...input, ...changes })).status).toBe(status);
  }
  const resumed = await (await call(base + "/resume", input)).json() as Group;
  expect(resumed.members[0].readingStart?.skippedSegmentIds).toEqual([second]);
  expect(resumed.progress[credentials.memberId][first]).toBeTruthy();
  expect(resumed.chapterProgress?.[credentials.memberId][second]).toEqual([1]);
  const restored = await (await call(base + "/include-skipped", credentials)).json() as Group;
  expect(restored.members[0].readingStart?.skippedSegmentIds).toEqual([]);
  expect(restored.chapterProgress).toEqual(resumed.chapterProgress);
});

it("develop limits invitations, sessions and writes to the authenticated viewer", async () => {
  const { credentials, group } = await fixture();
  const base = `/groups/${group.id}`;
  const dev = async (path: string, value?: unknown) => handler(new Request("https://example.com/api" + path,
    value ? { method: "POST", body: JSON.stringify(value) } : {}), { deploy: { context: "branch-deploy" } } as Context);
  await dev(base + "/progress", { ...credentials, completed: true, segmentId: "s0" });
  expect(((await (await dev(base)).json()) as Group).progress).toEqual({});
  const join = await dev(base + "/join", { inviteToken: credentials.inviteToken, name: "Test", memberId: credentials.memberId });
  const guest = await join.json() as { credentials: Credentials; group: Group };
  expect(guest.group.progress[credentials.memberId]).toBeUndefined();
  expect(guest.group.members[0].dailySummary?.percent).toBeGreaterThan(0);
  expect((await dev(base + "/view", { ...guest.credentials, memberId: credentials.memberId })).status).toBe(401);
  for (const path of [base + "/progress", base + "/view", "/session", base + "/include-skipped"]) {
    const response = await dev(path, { ...guest.credentials, segmentId: "s0", completed: true });
    expect(response.status).toBe(200);
    const result = await response.json() as Group & { group?: Group };
    const visible = result.group ?? result;
    expect(Object.keys(visible.progress)).toEqual([guest.credentials.memberId]);
    expect(visible.chapterCompletedAt?.[credentials.memberId]).toBeUndefined();
    expect(visible.members[0].readingStart).toBeUndefined();
  }
  const admin = await (await dev(base + "/view", credentials)).json() as Group;
  expect(admin.progress[guest.credentials.memberId].s0).toBeTruthy();
  expect(admin.progress[credentials.memberId].s0).toBeTruthy();
});

it("isolates disposable develop profiles and serves the correct view and schedule for each", async () => {
  const hostname = "develop--plan-czytania.netlify.app";
  const request = (path: string, body: unknown, context = "branch-deploy", host = hostname) =>
    handler(new Request(`https://${host}/api/${path}`, { method: "POST",
      headers: { "x-reading-zone": "Pacific/Kiritimati", "x-reading-demo": "create" },
      body: JSON.stringify(body) }), { deploy: { context } } as Context);
  for (const context of ["production", "deploy-preview", "dev"]) {
    expect((await request("dev/profiles", {}, context)).status).toBe(404);
  }
  expect((await request("dev/profiles", {}, "branch-deploy", "other.netlify.app")).status).toBe(404);
  expect(memory.size).toBe(0);
  const response = await request("dev/profiles", {});
  expect(response.status).toBe(201);
  expect(response.headers.has("set-cookie")).toBe(false);
  const { profiles, today } = await response.json() as { profiles: Credentials[]; today: string };
  expect(profiles).toHaveLength(6);
  expect(new Set(profiles.map(c => c.token)).size).toBe(6);
  expect(profiles.filter(c => c.inviteToken)).toEqual([profiles[0]]);
  expect([...memory.values()].join("")).not.toContain(profiles[0].token);
  const base = `groups/${profiles[0].groupId}/`;
  const view = async (c: Credentials) => (await request("groups/" + c.groupId + "/view", c)).json() as Promise<Group>;
  const admin = await view(profiles[0]);
  expect(admin.analyticsDisabled).toBe(true);
  expect(admin.members).toHaveLength(18);
  expect(Object.keys(admin.progress)).toHaveLength(18);
  expect(admin.planDays[11].date).toBe(today);
  expect(admin.planDays).toHaveLength(24);
  expect(admin.members.filter(m => m.isAdmin).map(m => m.id)).toEqual([profiles[0].memberId]);
  expect(profiles.map(c => Object.keys(admin.progress[c.memberId]).length)).toEqual([11,11,10,15,0,24]);
  expect(admin.members[4].readingStart?.skippedSegmentIds).toHaveLength(11);
  const segmentId = admin.planDays[11].segments[0].id;
  expect(admin.chapterProgress?.[profiles[1].memberId][segmentId]).toEqual([1]);
  for (const c of profiles.slice(1)) {
    const member = await view(c);
    expect(Object.keys(member.progress)).toEqual([c.memberId]);
    expect(member.members[0].dailySummary?.status).toBe("W trakcie");
    expect(member.members.filter(m => m.dailySummary?.status === "Przeczytane")).toHaveLength(
      admin.progress[c.memberId][segmentId] ? 6 : 7);
  }
  expect((await request(base + "view", { ...profiles[0], token: profiles[1].token })).status).toBe(401);
  expect((await request(base + "progress", { ...profiles[1], segmentId, completed: true })).status).toBe(200);
  expect((await view(profiles[0])).progress[profiles[1].memberId][segmentId]).toBeTruthy();
  const next = await (await request("dev/profiles", profiles[0])).json() as { profiles: Credentials[] };
  expect(next.profiles[0].groupId).not.toBe(profiles[0].groupId);
  expect((await view(next.profiles[0])).progress[next.profiles[1].memberId][segmentId]).toBeUndefined();
});

it("allows only group admins to pause or resume for every participant", async () => {
  const session = await fixture();
  const base = `/groups/${session.group.id}`;
  const joined = await call(base + "/join", { name: "Uczestnik", inviteToken: session.credentials.inviteToken, readingStart: "beginning" });
  expect(joined.status).toBe(201);
  const regular = (await joined.json() as { credentials: Credentials }).credentials;
  const input = { ...session.credentials, scope: "group", days: 7, expectedVersion: 0, expectedPlanRevision: "", timeZone: "Europe/Warsaw" };
  const path = base + "/plan-pause";
  expect((await call(path, { ...input, ...regular, isAdmin: true })).status).toBe(403);
  expect((await call(path, { ...input, scope: undefined })).status).toBe(409);
  expect((await call(path, { ...input, token: "invalid" })).status).toBe(401);
  for (const days of [0, -1, 1.5, "1", 3651]) expect((await call(path, { ...input, days })).status).toBe(400);
  expect((await call(path, input)).status).toBe(200);
  expect((await call(path, input)).status).toBe(409);
  const saved = await (await call(base)).json() as Group;
  expect(saved.planPause?.pauses[0].until).toBeTruthy();
  const segmentId = saved.planDays[0].segments[0].id;
  for (const completed of [true, false]) {
    expect((await call(base + "/progress", { ...regular, segmentId, completed })).status).toBe(200);
    const current = await (await call(base)).json() as Group;
    expect(Boolean(current.progress[regular.memberId][segmentId])).toBe(completed);
    expect(current.progress[session.credentials.memberId]).toEqual(saved.progress[session.credentials.memberId]);
    expect(current.planPause).toEqual(saved.planPause);
  }
  expect(saved.members.every(member => !member.personalTempo)).toBe(true);
  expect((await call(path, { ...input, ...regular, days: "resume", expectedVersion: 1 })).status).toBe(403);
  expect(saved.planDays).toEqual(session.group.planDays);
  expect((await call(path, { ...input, days: "resume", expectedVersion: 1 })).status).toBe(200);
  expect((await call(path, { ...input, days: null, expectedVersion: 2 })).status).toBe(200);
});
