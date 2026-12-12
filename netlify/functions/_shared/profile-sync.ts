import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { allowAttempt, emailSecret } from "./account";
import { availableProviders, oauthSecret, startOAuth } from "./oauth";
import { getStore } from "@netlify/blobs";
import {
  mergeProfilePlans, normalizeProfileCode, PROFILE_CODE_PATTERN,
  type ProfileChoice, type ProfilePlan, type ProfileSnapshot,
} from "../../../src/lib/profile-sync";
import { e2eRunHash, trackE2eResource } from "./e2e-cleanup";

const STORE = "plan-czytania-profile-sync";
const COOKIE = "__Host-reading-profile";
const COOKIE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_TTL = 10 * 60 * 1000;
const MAX_PLANS = 200;

type Scope = { run: string | null; anchor: string };
type Vault = Scope & { data: string };
type Ticket = Scope & { expiresAt: number; data: string; attemptId?: string };

type VerifyPlans = (values: unknown[], scope: string | null) => Promise<ProfilePlan[]>;
const store = () => getStore({ name: STORE, consistency: "strong" });

function key(kind: string, value: string) {
  return kind + "/" + createHash("sha256").update(kind).update(":").update(value).digest("hex");
}

function encryptionKey(kind: string, secret: string) {
  return createHash("sha256").update(kind).update(":").update(secret).digest();
}

function seal(kind: string, secret: string, value: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(kind, secret), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function open<T>(kind: string, secret: string, value: string): T {
  const data = Buffer.from(value, "base64url");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(kind, secret), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8")) as T;
}

function readSecret(request: Request) {
  const prefix = COOKIE + "=";
  const secret = request.headers.get("cookie")?.split(";").map(value => value.trim())
    .find(value => value.startsWith(prefix))?.slice(prefix.length);
  return secret && COOKIE_PATTERN.test(secret.replace(/^a\./, "")) ? secret : null;
}

function response(data: unknown, status = 200, secret?: string) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(secret ? { "set-cookie": `${COOKIE}=${secret}; Path=/; Max-Age=${secret.startsWith("a.") ? SESSION_SECONDS : 31536000}; Secure; HttpOnly; SameSite=Strict` } : {}),
    },
  });
}

function problem(error: string, status = 400) {
  return response({ error }, status);
}

function missingCode() {
  return problem("Kod jest nieprawidłowy, wygasł lub został już wykorzystany.", 410);
}

async function readVault(secret: string, scope: string | null) {
  const entry = await store().getWithMetadata(key("profile", secret), { type: "json" });
  if (!entry || (entry.data as Vault).run !== scope) return null;
  const vault = entry.data as Vault;
  return { vault, etag: entry.etag, plans: open<ProfilePlan[]>("profile", secret, vault.data) };
}

async function createVault(plans: ProfilePlan[], scope: string | null,
  secret = randomBytes(32).toString("base64url"), anchor = plans[0]?.credentials.groupId ?? "") {
  const profileKey = key("profile", secret);
  if (anchor) await trackE2eResource(anchor, STORE, profileKey);
  const result = await store().setJSON(profileKey, { run: scope, anchor, data: seal("profile", secret, plans) }, { onlyIfNew: true });
  if (!result.modified && !await readVault(secret, scope)) throw new Error("Cannot allocate profile");
  return secret;
}

async function updateVault(
  secret: string, scope: string | null, local: ProfilePlan[], choices: ProfileChoice[], requireAllChoices: boolean,
): Promise<ProfileSnapshot | Response> {
  const blobs = store();
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = await readVault(secret, scope);
    if (!current) return problem("Połącz urządzenie ponownie.", 401);
    for (const choice of choices) {
      const sharedId = current.plans.find(plan => plan.credentials.groupId === choice.groupId)?.credentials.memberId;
      const localId = local.find(plan => plan.credentials.groupId === choice.groupId)?.credentials.memberId;
      const desired = choice.use === "local" ? choice.localMemberId : choice.sharedMemberId;
      if (sharedId !== desired && (sharedId !== choice.sharedMemberId || localId !== choice.localMemberId)) {
        return problem("Lista planów się zmieniła. Sprawdź najnowsze profile.", 409);
      }
    }
    const merged = mergeProfilePlans(current.plans, local, choices);
    if (requireAllChoices && merged.conflicts.length) {
      return problem("Lista planów się zmieniła. Sprawdź kod i wybierz profile ponownie.", 409);
    }
    if (merged.plans.length > MAX_PLANS) return problem("Lista planów jest za długa.", 413);
    if (JSON.stringify(merged.plans) === JSON.stringify(current.plans)) return merged;
    const result = await blobs.setJSON(key("profile", secret),
      { ...current.vault, data: seal("profile", secret, merged.plans) },
      { onlyIfMatch: current.etag });
    if (result.modified) return merged;
  }
  return problem("Lista jest aktualizowana. Spróbuj ponownie.", 409);
}

function parseChoices(value: unknown): ProfileChoice[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PLANS) return null;
  return value.every(item => item && typeof item.groupId === "string" &&
    typeof item.sharedMemberId === "string" && typeof item.localMemberId === "string" &&
    ["local", "shared"].includes(item.use)) ? value : null;
}

function randomCode() {
  return Array.from(randomBytes(16), byte => CODE_ALPHABET[byte & 31]).join("");
}

const SESSION_SECONDS = 30 * 86400;
type AccountSession = { run: string | null; expires: number; data: string };

async function accountSession(token: string, scope: string | null) {
  const session = await store().get(key("session", token), { type: "json" }) as AccountSession | null;
  if (!session || session.run !== scope || session.expires <= Date.now()) return null;
  return open<string>("session", token, session.data);
}

async function signIn(request: Request, action: string, body: Record<string, unknown>, local: ProfilePlan[], scope: string | null) {
  let anchor = local[0]?.credentials.groupId ?? "";
  let secret: string | null;
  if (action === "oauth") {
    if (scope) return problem("Logowanie niedostępne.", 403);
    secret = await oauthSecret(request, String(body.provider), body.state, body.code).catch(() => null);
    if (!secret) return problem("Logowanie przerwane lub wygasło. Spróbuj ponownie.", 401);
  } else {
    const register = action === "register";
    const login = await emailSecret(body.email, body.password, register, scope, anchor);
    if (!login) return register
      ? problem("Nie udało się utworzyć konta. Sprawdź dane lub spróbuj się zalogować.", 409)
      : problem("Nieprawidłowy e-mail lub hasło.", 401);
    secret = login.secret;
    anchor = login.anchor;
  }
  if (!await readVault(secret, scope)) await createVault([], scope, secret, anchor);
  const snapshot = await updateVault(secret, scope, local, [], false);
  if (snapshot instanceof Response) return snapshot;
  const token = "a." + randomBytes(32).toString("base64url");
  const sessionKey = key("session", token);
  if (scope) await trackE2eResource(anchor, STORE, sessionKey);
  const session = { run: scope, expires: Date.now() + SESSION_SECONDS * 1000, data: seal("session", token, secret) };
  const result = await store().setJSON(sessionKey, session, { onlyIfNew: true });
  if (!result.modified) throw new Error("Cannot allocate session");
  return response(snapshot, 200, token);
}

export async function profileSync(request: Request, action: string, verify: VerifyPlans, ip: string) {
  if (request.method !== "POST") return problem("Nieprawidłowa operacja.", 405);
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return problem("Nieprawidłowe źródło żądania.", 403);
  const token = readSecret(request);
  const account = token?.startsWith("a.");
  if (action === "providers") return response({ providers: availableProviders() });
  if (action === "oauth-start" || ["register", "login", "oauth"].includes(action)) {
    if (!origin || !request.headers.get("content-type")?.startsWith("application/json")) return problem("Nieprawidłowe żądanie.", 403);
    if (!await allowAttempt(ip)) return problem("Za dużo prób. Spróbuj ponownie za 10 minut.", 429);
    if (action === "oauth-start") {
      const input = await request.json() as { provider?: string };
      return startOAuth(origin, String(input?.provider)) ?? problem("Ta metoda nie jest jeszcze dostępna.", 503);
    }
  }
  if (action === "disconnect") {
    if (account && token) await store().delete(key("session", token));
    return Response.json({ ok: true }, { headers: {
      "cache-control": "no-store",
      "set-cookie": `${COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict`,
    } });
  }
  const body = await request.json() as Record<string, unknown> | null;
  const choices = parseChoices(body?.choices);
  if (!body || !Array.isArray(body.plans) || body.plans.length > MAX_PLANS || !choices) {
    return problem("Nieprawidłowa lista planów.");
  }
  const scope = await e2eRunHash(request);
  if (["register", "login", "oauth"].includes(action)) {
    return signIn(request, action, body, await verify(body.plans, scope), scope);
  }
  const currentSecret = token && account ? await accountSession(token, scope) : token;
  if (account && !currentSecret) return problem("Zaloguj się ponownie.", 401);
  if (account && action !== "sync") return problem("Najpierw wyloguj się z konta.", 409);

  if (action === "sync") {
    if (!currentSecret) return problem("To urządzenie nie jest połączone.", 401);
    const local = await verify(body.plans, scope);
    const result = await updateVault(currentSecret, scope, local, choices, choices.length > 0);
    return result instanceof Response ? result : response(result);
  }
  if (action === "issue") {
    const local = await verify(body.plans, scope);
    let secret = currentSecret;
    let current = secret ? await readVault(secret, scope) : null;
    if (!secret || !current) {
      if (!local.length) return problem("Otwórz zapisany plan przed utworzeniem kodu.", 409);
      secret = await createVault(local, scope);
      current = await readVault(secret, scope);
    }
    if (!current) throw new Error("New profile is missing");
    const result = await updateVault(secret, scope, local, [], false);
    if (result instanceof Response) return result;
    const code = randomCode();
    const ticketKey = key("ticket", code);
    const expiresAt = Date.now() + CODE_TTL;
    await trackE2eResource(current.vault.anchor, STORE, ticketKey);
    const issued = await store().setJSON(ticketKey, {
      run: scope, anchor: current.vault.anchor, expiresAt, data: seal("ticket", code, secret),
    }, { onlyIfNew: true });
    if (!issued.modified) return problem("Utwórz kod ponownie.", 409);
    return response({ ...result, code: code.match(/.{4}/g)!.join("-"), expiresAt: new Date(expiresAt).toISOString() }, 201, secret);
  }
  if (action !== "preview" && action !== "redeem") return problem("Nieznana operacja.", 404);
  const code = typeof body.code === "string" ? normalizeProfileCode(body.code) : "";
  const attemptId = body.attemptId;
  if (!PROFILE_CODE_PATTERN.test(code) || typeof attemptId !== "string" ||
    !/^[a-f0-9-]{36}$/.test(attemptId)) return problem("Podaj kod połączenia profilu.");
  const blobs = store();
  const ticketKey = key("ticket", code);
  const entry = await blobs.getWithMetadata(ticketKey, { type: "json" });
  if (!entry) return missingCode();
  const ticket = entry.data as Ticket;
  if (ticket.run !== scope || ticket.expiresAt <= Date.now() || (ticket.attemptId && ticket.attemptId !== attemptId)) {
    return missingCode();
  }
  const secret = open<string>("ticket", code, ticket.data);
  const source = await readVault(secret, scope);
  if (!source) return missingCode();
  const local = await verify(body.plans, scope);
  const combined = mergeProfilePlans(source.plans, local, choices);
  if (action === "preview") {
    return response({ sharedCount: source.plans.length, localCount: local.length, conflicts: combined.conflicts });
  }
  if (combined.conflicts.length) return problem("Wybierz profil dla każdego planu.", 409);
  if (!ticket.attemptId) {
    const claim = await blobs.setJSON(ticketKey, { ...ticket, attemptId }, { onlyIfMatch: entry.etag });
    if (!claim.modified) return missingCode();
  }
  const result = await updateVault(secret, scope, local, choices, true);
  return result instanceof Response ? result : response(result, 200, secret);
}
