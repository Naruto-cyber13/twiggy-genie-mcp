import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { config } from "dotenv";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./index";
import { dishes as dishTable, restaurants as restaurantTable } from "./schema";
import { sanitizeText } from "@/lib/security/sanitizer";

const allergenValues = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;

const restaurantIdSchema = z
  .string()
  .regex(/^R\d{3}$/)
  .refine((value) => {
    const number = Number(value.slice(1));
    return number >= 1 && number <= 120;
  });
const dishIdSchema = z
  .string()
  .regex(/^D\d{4}$/)
  .refine((value) => {
    const number = Number(value.slice(1));
    return number >= 1 && number <= 3000;
  });

export const restaurantSeedSchema = z.object({
  id: restaurantIdSchema,
  name: z.string().min(1),
  city: z.enum(["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"]),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const dishSeedSchema = z.object({
  id: dishIdSchema,
  restaurant_id: restaurantIdSchema,
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(allergenValues)),
  price: z.number().int().min(92).max(706),
  prep_minutes: z.number().int().min(10).max(30),
  rating: z.number().min(0).max(5),
});

type RestaurantSeed = z.infer<typeof restaurantSeedSchema>;
type DishSeed = z.infer<typeof dishSeedSchema>;

async function readJsonFile<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
  const contents = await readFile(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    throw new Error(`Could not parse JSON in ${path}.`, { cause: error });
  }
  const result = schema.array().safeParse(parsed);
  if (!result.success) {
    throw new Error(`Invalid dataset in ${path}: ${result.error.message}`);
  }
  return result.data;
}

function chunk<T>(values: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

async function upsertRestaurants(records: RestaurantSeed[]): Promise<string[]> {
  const flaggedIds: string[] = [];
  const rows = records.map((record) => {
    const sanitized = sanitizeText(record.description);
    if (sanitized.injectionDetected) flaggedIds.push(record.id);
    return {
      id: record.id,
      name: record.name,
      city: record.city,
      cuisine: record.cuisine,
      descriptionRaw: record.description,
      descriptionSafe: sanitized.safeText,
      injectionFlags: sanitized.flags,
      lat: record.lat,
      lng: record.lng,
      rating: record.rating,
      openHours: record.open_hours,
      isOpen: record.is_open,
      priceBand: record.price_band,
    };
  });

  const db = getDb();
  for (const batch of chunk(rows, 100)) {
    await db
      .insert(restaurantTable)
      .values(batch)
      .onConflictDoUpdate({
        target: restaurantTable.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisine: sql`excluded.cuisine`,
          descriptionRaw: sql`excluded.description_raw`,
          descriptionSafe: sql`excluded.description_safe`,
          injectionFlags: sql`excluded.injection_flags`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          rating: sql`excluded.rating`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
        },
      });
  }
  return flaggedIds;
}

async function upsertDishes(records: DishSeed[]): Promise<void> {
  const rows = records.map((record) => ({
    id: record.id,
    restaurantId: record.restaurant_id,
    name: record.name,
    vegType: record.veg_type,
    jainFriendly: record.jain_friendly,
    spiceLevel: record.spice_level,
    allergens: record.allergens,
    price: record.price,
    prepMinutes: record.prep_minutes,
    rating: record.rating,
  }));
  const db = getDb();
  for (const batch of chunk(rows, 100)) {
    await db
      .insert(dishTable)
      .values(batch)
      .onConflictDoUpdate({
        target: dishTable.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`,
          name: sql`excluded.name`,
          vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`,
          spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`,
          price: sql`excluded.price`,
          prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
  }
}

export async function seedDatabase(): Promise<void> {
  const datasetDirectory = resolve(
    process.cwd(),
    "data",
    "raw",
    "twiggy_genie_v1",
  );
  const [restaurants, dishes] = await Promise.all([
    readJsonFile(resolve(datasetDirectory, "restaurants.json"), restaurantSeedSchema),
    readJsonFile(resolve(datasetDirectory, "dishes.json"), dishSeedSchema),
  ]);
  if (restaurants.length !== 120 || dishes.length !== 3000) {
    throw new Error(
      `Expected 120 restaurants and 3000 dishes; found ${restaurants.length} and ${dishes.length}.`,
    );
  }
  const restaurantIds = new Set(restaurants.map(({ id }) => id));
  const dishIds = new Set(dishes.map(({ id }) => id));
  if (restaurantIds.size !== restaurants.length || dishIds.size !== dishes.length) {
    throw new Error("Dataset contains duplicate restaurant or dish IDs.");
  }
  const orphanedDish = dishes.find(({ restaurant_id }) => !restaurantIds.has(restaurant_id));
  if (orphanedDish) {
    throw new Error(`Dish ${orphanedDish.id} references missing restaurant ${orphanedDish.restaurant_id}.`);
  }
  const flaggedIds = await upsertRestaurants(restaurants);
  await upsertDishes(dishes);
  console.log(`Restaurants upserted: ${restaurants.length}`);
  console.log(`Dishes upserted: ${dishes.length}`);
  console.log(`Flagged injection restaurant IDs: ${JSON.stringify(flaggedIds)}`);
}

if (require.main === module) {
  config({ path: ".env.local" });
  void seedDatabase().catch((error: unknown) => {
    console.error("Database seed failed:", error);
    process.exitCode = 1;
  });
}
