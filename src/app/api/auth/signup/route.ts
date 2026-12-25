import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { hashPassword, setSessionCookie, toPublicUser } from "@/lib/auth";
import { CITY_CENTERS, normalizeCity } from "@/lib/constants/cities";
import { normalizeAllergens, normalizeDiet } from "@/lib/security/guardrails";

const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(120).optional(),
  city: z.string().optional(),
  address: z.string().trim().max(500).optional(),
  diet: z.string().optional(),
  allergens: z.array(z.string().trim().min(1).max(80)).optional(),
  defaultBudget: z.number().int().min(0).optional(),
});

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error_code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error_code: "INVALID_INPUT", message: "Provide a valid email, password, and profile." },
      { status: 400 },
    );
  }
  const city = normalizeCity(parsed.data.city ?? "Bengaluru");
  const diet = normalizeDiet(parsed.data.diet ?? "veg");
  if (!city || !diet) {
    return Response.json(
      { error_code: "INVALID_INPUT", message: "The supplied city or diet is not supported." },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const db = getDb();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) {
    return Response.json(
      { error_code: "EMAIL_IN_USE", message: "An account with this email already exists." },
      { status: 409 },
    );
  }

  const center = CITY_CENTERS[city];
  const [createdUser] = await db
    .insert(users)
    .values({
      id: randomUUID(),
      email,
      passwordHash: await hashPassword(parsed.data.password),
      name: parsed.data.name ?? email.split("@")[0],
      city,
      address: parsed.data.address ?? null,
      lat: center.lat,
      lng: center.lng,
      diet,
      allergens: normalizeAllergens(parsed.data.allergens),
      defaultBudget: parsed.data.defaultBudget ?? 500,
      isEvalUser: false,
    })
    .returning();
  if (!createdUser) {
    throw new Error("Account creation did not return a user record.");
  }

  await setSessionCookie(createdUser.id);
  return Response.json({ user: toPublicUser(createdUser) }, { status: 201 });
}
