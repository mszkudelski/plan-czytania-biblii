import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { trackE2eResource } from "./e2e-cleanup";

const STORE = "plan-czytania-profile-sync";
const store = () => getStore({ name: STORE, consistency: "strong" });
type Login = { salt: string; proof: string; anchor: string };

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 ** 2 },
      (error, bytes) => error ? reject(error) : resolve(bytes));
  });
}

// Keep a single rolling counter per source, with conditional writes across function instances.
export async function allowAttempt(ip: string) {
  const key = "attempts/" + digest(ip);
  const blobs = store();
  for (let i = 0; i < 4; i++) {
    const current = await blobs.getWithMetadata(key, { type: "json" });
    const data = current?.data as { until: number; count: number } | undefined;
    const next = data && data.until > Date.now() ? { ...data, count: data.count + 1 }
      : { until: Date.now() + 600000, count: 1 };
    if (next.count > 30) return false;
    const result = await blobs.setJSON(key, next, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (result.modified) return true;
  }
  return false;
}

export async function emailSecret(email: unknown, password: unknown, register: boolean, scope: string | null, anchor: string) {
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      typeof password !== "string" || password.length < 12 || password.length > 256) return null;
  const key = "email/" + digest(JSON.stringify([scope, email.trim().toLowerCase()]));
  const blobs = store();
  const existing = await blobs.get(key, { type: "json" }) as Login | null;
  const salt = existing?.salt ?? randomBytes(24).toString("base64url");
  const material = await derive(password, salt);
  const proof = material.subarray(0, 32);
  if (register) {
    if (existing || (scope && !anchor)) return null;
    if (scope) await trackE2eResource(anchor, STORE, key);
    const result = await blobs.setJSON(key, { salt, proof: proof.toString("hex"), anchor }, { onlyIfNew: true });
    if (!result.modified) return null;
  } else if (!existing || !timingSafeEqual(proof, Buffer.from(existing.proof, "hex"))) return null;
  // The verifier alone cannot decrypt the plan vault.
  return { secret: material.subarray(32).toString("base64url"), anchor: existing?.anchor ?? anchor };
}
