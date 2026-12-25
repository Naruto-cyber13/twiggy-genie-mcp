import { randomBytes, randomUUID, createHash, createHmac, timingSafeEqual } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb } from "@/db";
import { apiTokens, users, type User } from "@/db/schema";
import { CITY_CENTERS, type City } from "@/lib/constants/cities";
import { normalizeAllergens, type Diet } from "@/lib/security/guardrails";

export const SESSION_COOKIE_NAME = "twiggy_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export type PublicUser = Omit<User, "passwordHash">;

export interface EvalUserInput {
  diet: Diet;
  allergens: string[];
  city: City;
  budget?: number;
}

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    city: user.city,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    diet: user.diet,
    allergens: user.allergens,
    defaultBudget: user.defaultBudget,
    isEvalUser: user.isEvalUser,
    createdAt: user.createdAt,
  };
}

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters to use sessions.");
  }
  return secret;
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, 12);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return compare(password, passwordHash);
}

export function generateBearerToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashBearerToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function getUserByBearerToken(token: string): Promise<PublicUser | null> {
  const tokenHash = hashBearerToken(token);
  const now = new Date();
  const result = await getDb()
    .select({ user: users })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .where(
      and(
        eq(apiTokens.tokenHash, tokenHash),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
      ),
    )
    .limit(1);
  return result[0] ? toPublicUser(result[0].user) : null;
}

export function createSignedSession(userId: string, expiresAt = Date.now() + SESSION_MAX_AGE_SECONDS * 1000): string {
  const payload = `${userId}:${expiresAt}`;
  const encodedPayload = Buffer.from(payload).toString("base64url");
  const signature = createHmac("sha256", sessionSecret()).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

export function verifySignedSession(value: string): { userId: string; expiresAt: number } | null {
  const [encodedPayload, signature, extra] = value.split(".");
  if (!encodedPayload || !signature || extra !== undefined) return null;

  const expectedSignature = createHmac("sha256", sessionSecret())
    .update(encodedPayload)
    .digest("base64url");
  const supplied = Buffer.from(signature);
  const expected = Buffer.from(expectedSignature);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

  try {
    const payload = Buffer.from(encodedPayload, "base64url").toString("utf8");
    const separator = payload.lastIndexOf(":");
    if (separator <= 0) return null;
    const userId = payload.slice(0, separator);
    const expiresAt = Number(payload.slice(separator + 1));
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
    return { userId, expiresAt };
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string): Promise<void> {
  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, createSignedSession(userId, expires.getTime()), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

function sessionValueFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  const cookie = cookieHeader.split(";").map((part) => part.trim()).find((part) =>
    part.startsWith(`${SESSION_COOKIE_NAME}=`),
  );
  if (!cookie) return null;
  try {
    return decodeURIComponent(cookie.slice(SESSION_COOKIE_NAME.length + 1));
  } catch {
    return null;
  }
}

export async function getUserFromBearerToken(request: Request): Promise<PublicUser | null> {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  return getUserByBearerToken(match[1]);
}

export async function getAuthenticatedUser(request: Request): Promise<PublicUser | null> {
  const authorization = request.headers.get("authorization");
  if (authorization && /^Bearer\s+/i.test(authorization)) {
    return getUserFromBearerToken(request);
  }

  const cookieValue = sessionValueFromRequest(request);
  if (!cookieValue) return null;
  const session = verifySignedSession(cookieValue);
  if (!session) return null;
  const result = await getDb().select().from(users).where(eq(users.id, session.userId)).limit(1);
  return result[0] ? toPublicUser(result[0]) : null;
}

export async function createEvalUserWithToken(
  input: EvalUserInput,
): Promise<{ token: string; user: PublicUser }> {
  const token = generateBearerToken();
  const center = CITY_CENTERS[input.city];
  const user: User = {
    id: randomUUID(),
    email: null,
    passwordHash: null,
    name: "Evaluation User",
    city: input.city,
    address: null,
    lat: center.lat,
    lng: center.lng,
    diet: input.diet,
    allergens: normalizeAllergens(input.allergens),
    defaultBudget: input.budget ?? 500,
    isEvalUser: true,
    createdAt: new Date(),
  };
  const db = getDb();
  await db.insert(users).values(user);
  await db.insert(apiTokens).values({
    id: randomUUID(),
    tokenHash: hashBearerToken(token),
    userId: user.id,
    label: "evaluation",
    expiresAt: null,
  });
  return { token, user: toPublicUser(user) };
}
