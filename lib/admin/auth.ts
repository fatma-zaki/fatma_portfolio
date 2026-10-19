/**
 * Password login for the /admin dashboard.
 *
 * A session is a cookie holding `<expiry>.<HMAC(expiry)>`, signed with
 * ADMIN_SESSION_SECRET. Web Crypto only, so this runs in middleware (edge)
 * and in route handlers (node) alike.
 *
 *   production   the dashboard exists only when ADMIN_PASSWORD and
 *                ADMIN_SESSION_SECRET are both set; otherwise /admin is a 404
 *   development  open without a password, or behind one if ADMIN_PASSWORD is set
 */

export const SESSION_COOKIE = "admin_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days, in seconds

export const isDev = process.env.NODE_ENV === "development";

export const adminEnabled = () =>
  isDev || (!!process.env.ADMIN_PASSWORD && !!process.env.ADMIN_SESSION_SECRET);

export const authRequired = () => !isDev || !!process.env.ADMIN_PASSWORD;

const encoder = new TextEncoder();

async function hmac(data: string): Promise<string> {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret) throw new Error("ADMIN_SESSION_SECRET is not set");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time for equal lengths; both sides are HMAC hex, so lengths always match. */
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function checkPassword(attempt: string) {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) return false;
  // Compare digests so the comparison never leaks the password's length.
  return safeEqual(await hmac(`pw:${attempt}`), await hmac(`pw:${password}`));
}

export async function createSession() {
  const expires = String(Date.now() + SESSION_MAX_AGE * 1000);
  return `${expires}.${await hmac(expires)}`;
}

export async function verifySession(value: string | undefined) {
  if (!value) return false;
  const [expires, sig] = value.split(".");
  if (!expires || !sig || Number(expires) < Date.now()) return false;
  try {
    return safeEqual(sig, await hmac(expires));
  } catch {
    return false;
  }
}
