const SECRET = (process.env.AUTH_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  "replace_this_with_strong_secret") as string;

function toBase64UrlFromBytes(bytes: Uint8Array) {
  // base64
  let base64 = "";
  if (typeof Buffer !== "undefined") {
    base64 = Buffer.from(bytes).toString("base64");
  } else {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    base64 = typeof btoa !== "undefined" ? btoa(binary) : "";
  }
  return base64.replace(/=+$/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function fromBase64UrlToBytes(str: string): Uint8Array {
  str = str.replace(/-/g, "+").replace(/_/g, "/");
  while (str.length % 4) str += "=";
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(str, "base64"));
  }
  const binary = typeof atob !== "undefined" ? atob(str) : "";
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacSha256(key: string, data: string): Promise<Uint8Array> {
  if (typeof globalThis?.crypto?.subtle !== "undefined") {
    const enc = new TextEncoder();
    const keyData = enc.encode(key);
    const cryptoKey = await globalThis.crypto.subtle.importKey(
      "raw",
      keyData,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await globalThis.crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
    return new Uint8Array(sig);
  }

  throw new Error("Web Crypto API is required for HMAC-SHA256 signing.");
}

function constantTimeCompare(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a[i] ^ b[i];
  return result === 0;
}

export async function hashPassword(password: string) {
  const crypto = await import("crypto");
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.pbkdf2Sync(password, salt, 100_000, 64, "sha512").toString("hex");
  return `${salt}:${derived}`;
}

export async function verifyPassword(password: string, storedHash: string | null | undefined) {
  if (!storedHash) return false;
  const [salt, expectedHash] = storedHash.split(":");
  if (!salt || !expectedHash) return false;

  const crypto = await import("crypto");
  const derived = crypto.pbkdf2Sync(password, salt, 100_000, 64, "sha512").toString("hex");
  const expectedBuf = Buffer.from(expectedHash);
  const derivedBuf = Buffer.from(derived);
  if (expectedBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derivedBuf);
}

export async function signJWT(payload: Record<string, any>, expiresInSec = 60 * 60 * 24 * 7) {
  const header = { alg: "HS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSec };

  const headerB = toBase64UrlFromBytes(new TextEncoder().encode(JSON.stringify(header)));
  const bodyB = toBase64UrlFromBytes(new TextEncoder().encode(JSON.stringify(body)));
  const sigBytes = await hmacSha256(SECRET, `${headerB}.${bodyB}`);
  const sigB = toBase64UrlFromBytes(sigBytes);

  return `${headerB}.${bodyB}.${sigB}`;
}

export async function verifyJWT(token: string) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerB, bodyB, sigB] = parts;
    const expectedBytes = await hmacSha256(SECRET, `${headerB}.${bodyB}`);

    const sigBytes = fromBase64UrlToBytes(sigB);
    if (!constantTimeCompare(sigBytes, expectedBytes)) return null;

    const bodyBytes = fromBase64UrlToBytes(bodyB);
    const bodyStr = new TextDecoder().decode(bodyBytes);
    const body = JSON.parse(bodyStr);
    const now = Math.floor(Date.now() / 1000);
    if (body.exp && now > body.exp) return null;
    return body;
  } catch (e) {
    return null;
  }
}

export async function getSessionFromToken(token?: string) {
  if (!token) return null;
  return verifyJWT(token);
}

export function buildSurveyAccessFilter(session: Record<string, any> | null) {
  if (!session) {
    return { id: "__no_access__" };
  }

  return {
    OR: [
      { createdBy: session.userId },
      {
        isShared: true,
        accessGrants: {
          some: {
            userId: session.userId,
            OR: [{ canRespond: true }, { canEdit: true }],
          },
        },
      },
    ],
  };
}

export function buildSurveyManagementAccessFilter(session: Record<string, any> | null) {
  if (!session) {
    return { id: "__no_access__" };
  }

  return {
    OR: [
      { createdBy: session.userId },
      {
        isShared: true,
        accessGrants: {
          some: { userId: session.userId, canEdit: true },
        },
      },
    ],
  };
}

type SurveyAccessSession = { userId: string };
type SurveyAccessGrant = { userId: string; canRespond: boolean; canEdit: boolean };
type SurveyForAccess = {
  createdBy: string;
  isPublished?: boolean;
  isShared?: boolean;
  accessGrants?: SurveyAccessGrant[] | false;
};

function hasSurveyGrant(
  session: SurveyAccessSession | null,
  survey: SurveyForAccess,
  permission: "canRespond" | "canEdit" | "either"
) {
  return (
    !!session &&
    survey.isShared === true &&
    Array.isArray(survey.accessGrants) &&
    survey.accessGrants.some(
      (grant) =>
        grant.userId === session.userId &&
        (permission === "either" ? grant.canRespond || grant.canEdit : grant[permission])
    )
  );
}

export function canViewSurvey(session: SurveyAccessSession | null, survey: SurveyForAccess | null) {
  if (!survey) return false;
  if (survey.isPublished) return true;
  return session?.userId === survey.createdBy || hasSurveyGrant(session, survey, "either");
}

export function canEditSurvey(session: SurveyAccessSession | null, survey: SurveyForAccess | null) {
  if (!survey || !session) return false;
  return survey.createdBy === session.userId || hasSurveyGrant(session, survey, "canEdit");
}

export function canRespondSurvey(session: SurveyAccessSession | null, survey: SurveyForAccess | null) {
  if (!survey) return false;
  if (survey.isPublished) return true;
  if (!session) return false;
  return survey.createdBy === session.userId || hasSurveyGrant(session, survey, "canRespond");
}

export function canManageSurvey(session: Record<string, any> | null, survey: any) {
  if (!survey || !session) return false;
  return survey.createdBy === session.userId;
}

export function canBypassParticipationThreshold(session: Record<string, any> | null) {
  return (
    typeof session?.email === "string" &&
    session.email.trim().toLowerCase() === "kholguin@sanchezbusinesscorp.com"
  );
}

// Magic link helpers (short-lived tokens)
export async function generateMagicToken(payload: Record<string, any>, ttlSec = 60 * 15) {
  return signJWT(payload, ttlSec);
}

export async function verifyMagicToken(token: string) {
  return verifyJWT(token);
}

// Helper to require an authenticated session from a NextRequest cookie.
// Returns the session or null.
export async function getSessionFromRequest(request: { cookies: { get(name: string): { value?: string } | undefined } }) {
  const token = request.cookies.get("sdc_session")?.value;
  if (!token) return null;
  return verifyJWT(token);
}

// CSRF protection: validate the Origin/Referer header for state-changing
// requests to prevent cross-site request forgery.
// Returns true when the request is allowed.
export function isAllowedOrigin(request: { headers: { get(name: string): string | null } }) {
  if (process.env.NODE_ENV === "development") return true;

  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const source = origin || referer;
  if (!source) return false;

  try {
    const sourceUrl = new URL(source);
    const host = request.headers.get("host");
    if (host && sourceUrl.host === host) return true;

    const sourceOrigin = sourceUrl.origin;
    const allowedOrigins = [
      process.env.APP_URL,
      process.env.NEXTAUTH_URL,
      process.env.NEXT_PUBLIC_BASE_URL,
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null,
    ].filter(Boolean) as string[];

    if (allowedOrigins.length === 0) return true;
    return allowedOrigins.some((o) => o === sourceOrigin);
  } catch {
    return false;
  }
}
