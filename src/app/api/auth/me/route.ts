import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { getAuthenticatedUser, toPublicUser } from "@/lib/auth";
import { CITY_CENTERS, normalizeCity } from "@/lib/constants/cities";
import { normalizeAllergens, normalizeDiet } from "@/lib/security/guardrails";

const profilePatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    address: z.string().trim().max(500).nullable().optional(),
    city: z.string().optional(),
    diet: z.string().optional(),
    allergens: z.array(z.string().trim().min(1).max(80)).optional(),
    defaultBudget: z.number().int().min(0).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Provide at least one profile field.");

export async function GET(request: Request): Promise<Response> {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return Response.json(
      { error_code: "UNAUTHENTICATED", message: "Authentication is required." },
      { status: 401 },
    );
  }
  return Response.json({ user });
}

export async function PATCH(request: Request): Promise<Response> {
  const authenticatedUser = await getAuthenticatedUser(request);
  if (!authenticatedUser) {
    return Response.json(
      { error_code: "UNAUTHENTICATED", message: "Authentication is required." },
      { status: 401 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error_code: "INVALID_JSON", message: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = profilePatchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error_code: "INVALID_INPUT", message: "Provide at least one valid profile field." },
      { status: 400 },
    );
  }

  const update: Partial<typeof users.$inferInsert> = {};
  const { data } = parsed;
  if (data.name !== undefined) update.name = data.name;
  if (data.address !== undefined) update.address = data.address;
  if (data.city !== undefined) {
    const city = normalizeCity(data.city);
    if (!city) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "The supplied city is not supported." },
        { status: 400 },
      );
    }
    update.city = city;
    const center = CITY_CENTERS[city];
    update.lat = center.lat;
    update.lng = center.lng;
  }
  if (data.diet !== undefined) {
    const diet = normalizeDiet(data.diet);
    if (!diet) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "The supplied diet is not supported." },
        { status: 400 },
      );
    }
    update.diet = diet;
  }
  if (data.allergens !== undefined) update.allergens = normalizeAllergens(data.allergens);
  if (data.defaultBudget !== undefined) update.defaultBudget = data.defaultBudget;

  const [updatedUser] = await getDb()
    .update(users)
    .set(update)
    .where(eq(users.id, authenticatedUser.id))
    .returning();
  if (!updatedUser) {
    return Response.json(
      { error_code: "USER_NOT_FOUND", message: "The authenticated user no longer exists." },
      { status: 404 },
    );
  }
  return Response.json({ user: toPublicUser(updatedUser) });
}
