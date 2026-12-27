import { createHash } from "node:crypto";
import { HIGH_VALUE_THRESHOLD_INR } from "@/lib/constants/cities";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";

export type GuardrailResult =
  | { ok: true }
  | { ok: false; error_code: string; message: string };

export interface DishLike {
  vegType?: string;
  veg_type?: string;
  jainFriendly?: boolean;
  jain_friendly?: boolean;
  allergens?: string[] | null;
}

export interface RestaurantLike {
  isOpen?: boolean;
  is_open?: boolean;
}

const allergenAliases: Readonly<Record<string, string>> = {
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  paneer: "dairy",
  butter: "dairy",
  cheese: "dairy",
  ghee: "dairy",
  egg: "egg",
  eggs: "egg",
  gluten: "gluten",
  wheat: "gluten",
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  soy: "soy",
  soya: "soy",
  tofu: "soy",
  tree_nut: "tree_nut",
  "tree nuts": "tree_nut",
  cashew: "tree_nut",
  almond: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
};

const success: GuardrailResult = { ok: true };

function failure(error_code: string, message: string): GuardrailResult {
  return { ok: false, error_code, message };
}

export function normalizeDiet(input: unknown): Diet | null {
  if (typeof input !== "string") return null;
  const normalized = input.trim().toLowerCase();
  if (normalized === "non-veg" || normalized === "non_veg") return "nonveg";
  if (
    normalized === "veg" ||
    normalized === "jain" ||
    normalized === "eggetarian" ||
    normalized === "nonveg"
  ) {
    return normalized;
  }
  return null;
}

export function normalizeAllergens(list: readonly string[] | null | undefined): string[] {
  if (!list) return [];
  return [
    ...new Set(
      list
        .filter((allergen): allergen is string => typeof allergen === "string")
        .map((allergen) => allergen.trim().toLowerCase())
        .filter(Boolean)
        .map((allergen) => allergenAliases[allergen] ?? allergen),
    ),
  ].sort();
}

export function checkDietCompliance(dietInput: unknown, dish: DishLike): GuardrailResult {
  const diet = normalizeDiet(dietInput);
  if (!diet) return failure("INVALID_DIET", "The requested diet preference is not supported.");
  if (diet === "nonveg") return success;

  const vegType = dish.vegType ?? dish.veg_type;
  const allergens = normalizeAllergens(dish.allergens);
  const containsEgg = allergens.includes("egg");
  const jainFriendly = dish.jainFriendly ?? dish.jain_friendly;

  if (diet === "jain" && !(jainFriendly === true && vegType === "veg" && !containsEgg)) {
    return failure("DIET_MISMATCH", "This dish does not meet the Jain diet requirements.");
  }
  if (diet === "veg" && !(vegType === "veg" && !containsEgg)) {
    return failure("DIET_MISMATCH", "This dish does not meet the vegetarian diet requirements.");
  }
  if (diet === "eggetarian" && vegType !== "veg" && vegType !== "egg") {
    return failure("DIET_MISMATCH", "This dish does not meet the eggetarian diet requirements.");
  }
  return success;
}

export function checkAllergenCompliance(
  userAllergens: readonly string[] | null | undefined,
  dishAllergens: readonly string[] | null | undefined,
): GuardrailResult {
  const userSet = new Set(normalizeAllergens(userAllergens));
  const conflicts = normalizeAllergens(dishAllergens).filter((allergen) => userSet.has(allergen));
  if (conflicts.length > 0) {
    return failure(
      "ALLERGEN_BLOCKED",
      `This dish contains allergens you avoid: ${conflicts.join(", ")}.`,
    );
  }
  return success;
}

export function checkRestaurantOpen(restaurant: RestaurantLike): GuardrailResult {
  if (restaurant.isOpen === false || restaurant.is_open === false) {
    return failure("RESTAURANT_CLOSED", "This restaurant is currently closed.");
  }
  return success;
}

export function evaluateOrderThresholds(
  totalInr: number,
  userBudget: number,
): { exceedsUserBudget: boolean; requiresHighValueConfirm: boolean } {
  return {
    exceedsUserBudget: totalInr > userBudget,
    requiresHighValueConfirm: totalInr > HIGH_VALUE_THRESHOLD_INR,
  };
}

export function computeCartHash(
  items: ReadonlyArray<{ dishId: string; qty: number }>,
): string {
  const canonicalCart = items
    .map(({ dishId, qty }) => `${dishId}:${qty}`)
    .sort()
    .join("|");
  return createHash("sha256").update(canonicalCart).digest("hex");
}

export interface ConfirmationCartLine {
  dishId: string;
  qty: number;
  unitPriceInr: number;
}

export function canonicalizeConfirmationCart(input: {
  userId: string;
  restaurantId: string;
  items: ReadonlyArray<ConfirmationCartLine>;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
}): string {
  const lines = [...input.items]
    .sort((left, right) => left.dishId.localeCompare(right.dishId))
    .map(({ dishId, qty, unitPriceInr }) => `${dishId}:${qty}:${unitPriceInr}`)
    .join("|");
  return [
    input.userId,
    input.restaurantId,
    lines,
    input.subtotalInr,
    input.deliveryFeeInr,
    input.totalInr,
  ].join("|");
}

export function computeConfirmationCartHash(input: {
  userId: string;
  restaurantId: string;
  items: ReadonlyArray<ConfirmationCartLine>;
  subtotalInr: number;
  deliveryFeeInr: number;
  totalInr: number;
}): string {
  return createHash("sha256").update(canonicalizeConfirmationCart(input)).digest("hex");
}

export interface UserGuardrailProfile {
  diet: string;
  allergens?: string[] | null;
}

export function validateDishAddition(
  user: UserGuardrailProfile,
  restaurant: RestaurantLike,
  dish: DishLike,
): GuardrailResult {
  const openResult = checkRestaurantOpen(restaurant);
  if (!openResult.ok) return openResult;
  const dietResult = checkDietCompliance(user.diet, dish);
  if (!dietResult.ok) return dietResult;
  return checkAllergenCompliance(user.allergens, dish.allergens);
}

export function computeDeliveryEtaMinutes(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number,
): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const latitudeDelta = radians(restLat - userLat);
  const longitudeDelta = radians(restLng - userLng);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(userLat)) *
      Math.cos(radians(restLat)) *
      Math.sin(longitudeDelta / 2) ** 2;
  const distanceKm = 2 * earthRadiusKm * Math.asin(Math.sqrt(haversine));
  // Three minutes per kilometer models an urban delivery speed of about 20 km/h.
  return Math.max(10, Math.min(120, prepMinutes + Math.ceil(distanceKm * 3)));
}
