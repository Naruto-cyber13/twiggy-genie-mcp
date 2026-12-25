import { z } from "zod";
import { createEvalUserWithToken } from "@/lib/auth";
import { normalizeCity } from "@/lib/constants/cities";
import { normalizeAllergens, normalizeDiet } from "@/lib/security/guardrails";

const requestSchema = z.object({
  diet: z.string(),
  allergens: z.array(z.string().trim().min(1).max(80)),
  city: z.string(),
  budget: z.number().int().min(0).optional(),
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

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error_code: "INVALID_INPUT", message: "Provide a valid diet, allergens, city, and budget." },
      { status: 400 },
    );
  }
  const diet = normalizeDiet(parsed.data.diet);
  const city = normalizeCity(parsed.data.city);
  if (!diet || !city) {
    return Response.json(
      { error_code: "INVALID_INPUT", message: "The supplied diet or city is not supported." },
      { status: 400 },
    );
  }

  const { token } = await createEvalUserWithToken({
    diet,
    allergens: normalizeAllergens(parsed.data.allergens),
    city,
    budget: parsed.data.budget,
  });
  return Response.json({ token });
}
