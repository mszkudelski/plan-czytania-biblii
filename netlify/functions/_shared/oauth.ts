import { createHash, createHmac, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const providers = {
  google: {
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    keys: createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")),
    issuer: ["https://accounts.google.com", "accounts.google.com"],
  },
  facebook: {
    authorize: "https://www.facebook.com/v24.0/dialog/oauth",
    token: "https://graph.facebook.com/v24.0/oauth/access_token",
  },
  apple: {
    authorize: "https://appleid.apple.com/auth/authorize",
    token: "https://appleid.apple.com/auth/token",
    keys: createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys")),
    issuer: "https://appleid.apple.com",
  },
};
type Provider = keyof typeof providers;
const COOKIE = "__Host-reading-oauth";

function config(name: string) {
  if (!Object.hasOwn(providers, name)) return null;
  const prefix = "READING_" + name.toUpperCase();
  const id = process.env[prefix + "_CLIENT_ID"];
  const secret = process.env[prefix + "_CLIENT_SECRET"];
  const key = process.env.READING_ACCOUNT_KEY;
  if (!id || !secret || !key || key.length < 32) return null;
  return { id, secret, key, provider: providers[name as Provider] };
}

export function availableProviders() {
  return Object.keys(providers).filter(config);
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

export function startOAuth(origin: string, name: string) {
  const settings = config(name);
  if (!settings) return null;
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(settings.provider.authorize);
  url.search = new URLSearchParams({
    client_id: settings.id, redirect_uri: origin + "/account/" + name, response_type: "code",
    state: hash(name + ":" + verifier),
    ...(name === "google" ? { scope: "openid", code_challenge_method: "S256", code_challenge: hash(verifier) } : {}),
    ...(name !== "facebook" ? { nonce: hash("nonce:" + verifier) } : {}),
  }).toString();
  return Response.json({ url: url.href }, { headers: {
    "cache-control": "no-store",
    "set-cookie": COOKIE + "=" + verifier + "; Secure; HttpOnly; Path=/; Max-Age=600; SameSite=Strict",
  } });
}

// Only the provider's stable, verified subject identifies an account. Never link by email.
export async function oauthSecret(request: Request, name: string, state: unknown, code: unknown) {
  const settings = config(name);
  const verifier = request.headers.get("cookie")?.split(";").map(v => v.trim())
    .find(v => v.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  if (!settings || !verifier || state !== hash(name + ":" + verifier) ||
      typeof code !== "string" || !code || code.length > 4096) return null;
  const { provider, id, secret, key } = settings;
  const response = await fetch(provider.token, {
    method: "POST", signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: id, client_secret: secret, code,
      redirect_uri: new URL(request.url).origin + "/account/" + name,
      ...(name === "google" ? { code_verifier: verifier } : {}),
    }),
  });
  if (!response.ok) return null;
  const tokens = await response.json() as { access_token?: string; id_token?: string };
  let subject: unknown;
  if ("keys" in provider) {
    if (!tokens.id_token) return null;
    const { payload } = await jwtVerify(tokens.id_token, provider.keys, {
      issuer: provider.issuer, audience: id, algorithms: ["RS256"], requiredClaims: ["exp", "sub", "iat"],
    });
    if (payload.nonce !== hash("nonce:" + verifier)) return null;
    subject = payload.sub;
  } else {
    if (!tokens.access_token) return null;
    const me = await fetch("https://graph.facebook.com/v24.0/me?fields=id", {
      headers: { authorization: "Bearer " + tokens.access_token }, signal: AbortSignal.timeout(10000),
    });
    if (!me.ok) return null;
    subject = (await me.json() as { id?: unknown }).id;
  }
  if (typeof subject !== "string" || !subject) return null;
  return createHmac("sha256", key).update(JSON.stringify([name, id, subject])).digest("base64url");
}
