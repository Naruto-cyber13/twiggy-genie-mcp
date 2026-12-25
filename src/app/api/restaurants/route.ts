import { z } from "zod";
import { searchRestaurants } from "@/lib/commerce";
import { errorResponse, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

const querySchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).optional(),
  openOnly: z.enum(["true", "false"]).optional(),
  priceBand: z.coerce.number().int().min(1).max(4).optional(),
  diet: z.string().optional(),
  allergens: z.string().optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  maxSpice: z.coerce.number().int().min(0).max(5).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const params = new URL(request.url).searchParams;
    const parsed = querySchema.safeParse(Object.fromEntries(params.entries()));
    if (!parsed.success) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "One or more restaurant filters are invalid." },
        { status: 400 },
      );
    }
    const filters = parsed.data;
    const results = await searchRestaurants(user.id, {
      city: filters.city,
      cuisine: filters.cuisine,
      query: filters.q,
      openOnly: filters.openOnly === "true",
      priceBand: filters.priceBand,
      diet: filters.diet,
      allergens: filters.allergens?.split(",").map((allergen) => allergen.trim()).filter(Boolean),
      maxPrice: filters.maxPrice,
      maxSpice: filters.maxSpice,
      minRating: filters.minRating,
    });
    return Response.json({ restaurants: results });
  } catch (error) {
    return errorResponse(error);
  }
}
