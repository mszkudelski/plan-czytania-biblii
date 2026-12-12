import { beforeEach, expect, it, vi } from "vitest";
import type { Context } from "@netlify/functions";
import type { PairingPreview, ProfileSnapshot } from "../../src/lib/profile-sync";
import type { Credentials } from "../../src/types";

const memory = vi.hoisted(() => ({ blobs: new Map<string, { value: string; etag: string }>(), revision: 0 }));
vi.mock("@netlify/blobs", () => ({
  getStore: ({ name }: { name: string }) => {
    const full = (key: string) => name + "/" + key;
    function write(key: string, value: string, options?: { onlyIfNew?: boolean; onlyIfMatch?: string }) {
      const current = memory.blobs.get(full(key));
      if ((options?.onlyIfNew && current) || (options?.onlyIfMatch && options.onlyIfMatch !== current?.etag)) {
        return { modified: false };
      }
      memory.blobs.set(full(key), { value, etag: String(++memory.revision) });
      return { modified: true };
    }
    function readData(value: string, options?: { type?: string }) {
      return options?.type === "json" ? JSON.parse(value) : value;
    }
    return {
      delete: async (key: string) => memory.blobs.delete(full(key)),
      get: async (key: string, options?: { type?: string }) => {
        const entry = memory.blobs.get(full(key));
        return entry ? readData(entry.value, options) : null;
      },
      getWithMetadata: async (key: string, options?: { type?: string }) => {
        const entry = memory.blobs.get(full(key));
        return entry ? { etag: entry.etag, data: readData(entry.value, options) } : null;
      },
      set: async (...args: Parameters<typeof write>) => write(...args),
      setJSON: async (key: string, data: unknown, options?: Parameters<typeof write>[2]) => write(key, JSON.stringify(data), options),
      list: async ({ prefix }: { prefix: string }) => ({ blobs: [...memory.blobs.keys()]
        .filter(key => key.startsWith(full(prefix))).map(key => ({ key: key.slice(name.length + 1) })) }),
    };
  },
}));
import handler from "../functions/api.mts";

async function post(path: string, data: object, cookie = "", origin = "https://example.com") {
  return handler(new Request("https://example.com/api/" + path, {
    method: "POST",
    headers: { "content-type": "application/json", cookie, origin },
    body: JSON.stringify(data),
  }), {} as Context);
}

async function json<T>(result: Response | Promise<Response>): Promise<T> {
  return (await result).json() as Promise<T>;
}

async function makePlan(name: string) {
  const result = await post("groups", {
    name, ownerName: name + " owner", startDate: "2026-12-08",
    frequency: { kind: "daily", days: [0, 1, 2, 3, 4, 5, 6] },
    planDays: [{ id: "d", index: 0, date: "2026-12-08", title: "", segments: [{ id: "s", label: "Flp 1:1–4", section: "List" }] }],
  });
  expect(result.status).toBe(201);
  return (await json<{ credentials: Credentials }>(result)).credentials;
}

function readCookie(result: Response) {
  const value = result.headers.get("set-cookie");
  expect(value).toContain("HttpOnly");
  expect(value).toContain("Secure");
  expect(value).toContain("SameSite=Strict");
  return value!.split(";")[0];
}

beforeEach(() => {
  memory.blobs.clear();
  vi.useRealTimers();
});

it("pairs once, preserves plans from both devices and merges concurrent additions without storing raw credentials", async () => {
  const [first, second, third, fourth] = await Promise.all(["First", "Second", "Third", "Fourth"].map(makePlan));
  const source = await post("profile-sync/issue", { plans: [first] });
  expect(source.status).toBe(201);
  const a = readCookie(source);
  const { code } = await json<{ code: string }>(source);
  const attemptId = crypto.randomUUID();
  const payload = { code, attemptId, plans: [second] };
  const previews = await post("profile-sync/preview", payload);
  expect(await previews.json()).toEqual({ sharedCount: 1, localCount: 1, conflicts: [] });
  const result = await post("profile-sync/redeem", payload);
  expect(result.status).toBe(200);
  const b = readCookie(result);
  expect((await json<ProfileSnapshot>(result)).plans.map(plan => plan.name)).toEqual(["First", "Second"]);
  expect((await post("profile-sync/redeem", { ...payload, attemptId: crypto.randomUUID() })).status).toBe(410);
  const writes = await Promise.all([
    post("profile-sync/sync", { plans: [third] }, a),
    post("profile-sync/sync", { plans: [fourth] }, b),
  ]);
  expect(writes.map(item => item.status)).toEqual([200, 200]);
  const all = await json<ProfileSnapshot>(post("profile-sync/sync", { plans: [] }, b));
  expect(all.plans.map(plan => plan.name).sort()).toEqual(["First", "Fourth", "Second", "Third"]);
  for (const [key, blob] of memory.blobs) {
    if (!key.startsWith("plan-czytania-profile-sync/")) continue;
    for (const credentials of [first, second, third, fourth]) expect(blob.value).not.toContain(credentials.token);
    expect(blob.value).not.toContain(a.split("=")[1]);
  }
});

it("checks plan access and requires an explicit choice when members differ", async () => {
  const owner = await makePlan("Same plan");
  const join = await post(`groups/${owner.groupId}/join`, { name: "Other profile", inviteToken: owner.inviteToken });
  expect(join.status).toBe(201);
  const other = (await json<{ credentials: Credentials }>(join)).credentials;
  expect((await post("profile-sync/issue", { plans: [{ ...owner, token: "wrong" }] })).status).toBe(409);
  expect((await post("profile-sync/sync", { plans: [] })).status).toBe(401);
  const issued = await post("profile-sync/issue", { plans: [owner] });
  const cookie = readCookie(issued);
  const { code } = await json<{ code: string }>(issued);
  const payload = { code, attemptId: crypto.randomUUID(), plans: [other] };
  const preview = await json<PairingPreview>(post("profile-sync/preview", payload));
  expect(preview.conflicts).toEqual([{
    groupId: owner.groupId, planName: "Same plan",
    shared: { memberId: owner.memberId, memberName: "Same plan owner" },
    local: { memberId: other.memberId, memberName: "Other profile" },
  }]);
  expect((await post("profile-sync/redeem", payload)).status).toBe(409);
  const joined = await post("profile-sync/redeem", { ...payload, choices: [{
    groupId: owner.groupId, sharedMemberId: owner.memberId, localMemberId: other.memberId, use: "local",
  }] });
  expect(joined.status).toBe(200);
  const synced = await json<ProfileSnapshot>(post("profile-sync/sync", { plans: [owner] }, cookie));
  expect(synced.plans[0].credentials).toEqual(other);
  expect(synced.conflicts).toHaveLength(1);
  expect((await post("profile-sync/sync", { plans: [] }, cookie, "https://other.example.com")).status).toBe(403);
  const disconnected = await post("profile-sync/disconnect", {}, cookie);
  expect(disconnected.headers.get("set-cookie")).toContain("Max-Age=0");
});

it("updates the shared invitation only when the enrolled administrator proves the new token", async () => {
  const owner = await makePlan("Invitation");
  const source = await post("profile-sync/issue", { plans: [owner] });
  const cookie = readCookie(source);
  const updated = await json<Credentials>(post(`groups/${owner.groupId}/invite`, { ...owner, inviteToken: undefined }));
  expect(updated.inviteToken).toBeTruthy();
  expect(updated.inviteToken).not.toBe(owner.inviteToken);
  const synced = await json<ProfileSnapshot>(post("profile-sync/sync", { plans: [updated] }, cookie));
  expect(synced.plans[0].credentials.inviteToken).toBe(updated.inviteToken);
  const old = await json<ProfileSnapshot>(post("profile-sync/sync", { plans: [owner] }, cookie));
  expect(old.plans[0].credentials.inviteToken).toBe(updated.inviteToken);
});

it("registers an email, restores only verified plans and revokes only the signed-out device", async () => {
  const plan = await makePlan("E2E account");
  const invalid = await makePlan("Private");
  const data = { email: "Reader@example.org", password: crypto.randomUUID(), plans: [plan, { ...invalid, token: "wrong" }] };
  const path = "profile-sync/";
  expect((await post(path + "register", data, "", "https://other.example")).status).toBe(403);
  expect((await post(path + "register", { ...data, password: "short" })).ok).toBe(false);
  const created = await post(path + "register", data);
  expect(created.status).toBe(200);
  const first = readCookie(created);
  expect((await post(path + "register", data)).status).toBe(409);
  expect((await post(path + "login", { ...data, password: crypto.randomUUID() })).status).toBe(401);
  const login = await post(path + "login", { ...data, email: data.email.toLowerCase(), plans: [] });
  const second = readCookie(login);
  expect(second).not.toBe(first);
  expect((await json<ProfileSnapshot>(login)).plans.map(p => p.credentials.memberId)).toEqual([plan.memberId]);
  expect((await post(path + "disconnect", {}, first)).ok).toBe(true);
  expect((await post(path + "sync", { plans: [] }, first)).status).toBe(401);
  expect((await post(path + "sync", { plans: [] }, second)).status).toBe(200);
  for (const [key, blob] of memory.blobs) {
    if (!key.startsWith("plan-czytania-profile-sync/")) continue;
    for (const value of [data.email, data.password, plan.token, second.split("=")[1]]) expect(blob.value).not.toContain(value);
  }
});

it("supports registration before joining any plans and expires the session on the server", async () => {
  const data = { email: "new@example.org", password: crypto.randomUUID(), plans: [] };
  const cookie = readCookie(await post("profile-sync/register", data));
  const plan = await makePlan("E2E added");
  expect((await post("profile-sync/sync", { plans: [plan] }, cookie)).ok).toBe(true);
  const restored = await json<ProfileSnapshot>(post("profile-sync/login", data));
  expect(restored.plans[0].credentials.memberId).toBe(plan.memberId);
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(31 * 86400000);
    expect((await post("profile-sync/sync", { plans: [] }, cookie)).status).toBe(401);
  } finally { vi.useRealTimers(); }
});

it("binds OAuth to the initiating browser and provider, and uses the verified Facebook subject", async () => {
  const fetchProvider = vi.fn();
  vi.stubGlobal("fetch", fetchProvider);
  vi.stubEnv("READING_ACCOUNT_KEY", crypto.randomUUID());
  try {
    for (const provider of ["google", "apple", "facebook"]) {
      vi.stubEnv("READING_" + provider.toUpperCase() + "_CLIENT_ID", "client");
      vi.stubEnv("READING_" + provider.toUpperCase() + "_CLIENT_SECRET", "private-key");
      const start = await post("profile-sync/oauth-start", { provider });
      const { url } = await json<{ url: string }>(start);
      expect(url).not.toContain("private-key");
      const params = new URL(url).searchParams;
      expect(params.get("redirect_uri")).toBe("https://example.com/account/" + provider);
      const data = { provider, code: "authorization-code", state: params.get("state"), plans: [] };
      const path = "profile-sync/oauth";
      expect((await post(path, data)).status).toBe(401);
      const cookie = readCookie(start);
      expect((await post(path, { ...data, state: "wrong" }, cookie)).status).toBe(401);
      if (provider === "facebook") {
        fetchProvider.mockResolvedValueOnce(Response.json({ access_token: "access" }))
          .mockResolvedValueOnce(Response.json({ id: "verified" }));
        expect((await post(path, data, cookie)).status).toBe(200);
      } else {
        fetchProvider.mockResolvedValueOnce(Response.json({ id_token: "invalid" }));
        expect((await post(path, data, cookie)).status).toBe(401);
      }
    }
    expect(fetchProvider).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});
