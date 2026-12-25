import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  sql,
} from "drizzle-orm";
import { getDb } from "@/db";
import {
  cartItems,
  dishes,
  orderItems,
  orderPreviews,
  orders,
  restaurants,
  users,
  type OrderStatus,
  type User,
} from "@/db/schema";
import { DELIVERY_FEE_INR, normalizeCity } from "@/lib/constants/cities";
import {
  checkAllergenCompliance,
  checkDietCompliance,
  computeCartHash,
  computeDeliveryEtaMinutes,
  evaluateOrderThresholds,
  normalizeAllergens,
  normalizeDiet,
  validateDishAddition,
} from "@/lib/security/guardrails";
import { wrapUntrustedData } from "@/lib/security/sanitizer";
import {
  calculateOrderStatus,
  canCancelOrder,
  validatePlaceOrderRequest,
  validatePreviewForPlacement,
} from "@/lib/orders/lifecycle";

export class CommerceError extends Error {
  constructor(
    readonly error_code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "CommerceError";
  }
}

export interface RestaurantSearchFilters {
  city?: string;
  cuisine?: string;
  query?: string;
  openOnly?: boolean;
  priceBand?: number;
  diet?: string;
  allergens?: string[];
  maxPrice?: number;
  maxSpice?: number;
  minRating?: number;
}

interface CartDishRow {
  cartItem: typeof cartItems.$inferSelect;
  dish: typeof dishes.$inferSelect;
  restaurant: typeof restaurants.$inferSelect;
}

function assertGuardrail(
  result: ReturnType<typeof validateDishAddition>,
): asserts result is { ok: true } {
  if (!result.ok) {
    const status = result.error_code === "RESTAURANT_CLOSED" ? 409 : 403;
    throw new CommerceError(result.error_code, result.message, status);
  }
}

function asSafeRestaurant(restaurant: typeof restaurants.$inferSelect) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    descriptionSafe: restaurant.descriptionSafe,
    descriptionForAgent: wrapUntrustedData(
      `restaurant-${restaurant.id}`,
      restaurant.descriptionSafe,
    ),
    injectionDetected: restaurant.injectionFlags.length > 0,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    isOpen: restaurant.isOpen,
    priceBand: restaurant.priceBand,
  };
}

function restaurantConditions(filters: RestaurantSearchFilters) {
  const conditions = [];
  const city = filters.city ? normalizeCity(filters.city) : null;
  if (filters.city && !city) {
    throw new CommerceError("INVALID_CITY", "The requested city is not supported.");
  }
  if (city) conditions.push(eq(restaurants.city, city));
  if (filters.cuisine) conditions.push(ilike(restaurants.cuisine, `%${filters.cuisine}%`));
  if (filters.openOnly) conditions.push(eq(restaurants.isOpen, true));
  if (filters.priceBand !== undefined) {
    conditions.push(eq(restaurants.priceBand, filters.priceBand));
  }
  if (filters.minRating !== undefined) {
    conditions.push(gte(restaurants.rating, filters.minRating));
  }
  if (filters.query) {
    const query = `%${filters.query}%`;
    conditions.push(
      sql`(${restaurants.name} ILIKE ${query} OR ${restaurants.cuisine} ILIKE ${query} OR ${restaurants.descriptionSafe} ILIKE ${query})`,
    );
  }
  return conditions;
}

function dishMatchesFilters(
  user: User,
  dish: typeof dishes.$inferSelect,
  filters: RestaurantSearchFilters,
): boolean {
  const requestedDiet = normalizeDiet(filters.diet) ?? user.diet;
  const permissiveness: Record<string, number> = {
    jain: 0,
    veg: 1,
    eggetarian: 2,
    nonveg: 3,
  };
  const diet =
    permissiveness[requestedDiet] < permissiveness[user.diet] ? requestedDiet : user.diet;
  const allergens = normalizeAllergens([
    ...user.allergens,
    ...(filters.allergens ?? []),
  ]);
  return (
    checkDietCompliance(diet, dish).ok &&
    checkAllergenCompliance(allergens, dish.allergens).ok &&
    (filters.maxPrice === undefined || dish.price <= filters.maxPrice) &&
    (filters.maxSpice === undefined || dish.spiceLevel <= filters.maxSpice)
  );
}

export async function searchRestaurants(
  userId: string,
  filters: RestaurantSearchFilters = {},
) {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);

  const conditions = restaurantConditions(filters);
  const candidates = await db
    .select()
    .from(restaurants)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(restaurants.rating), asc(restaurants.id));
  if (candidates.length === 0) return [];

  const candidateIds = candidates.map(({ id }) => id);
  const allDishes = await db
    .select()
    .from(dishes)
    .where(inArray(dishes.restaurantId, candidateIds));
  const dishesByRestaurant = new Map<string, typeof dishes.$inferSelect[]>();
  for (const dish of allDishes) {
    if (!dishMatchesFilters(user, dish, filters)) continue;
    const matching = dishesByRestaurant.get(dish.restaurantId) ?? [];
    matching.push(dish);
    dishesByRestaurant.set(dish.restaurantId, matching);
  }

  return candidates
    .filter((restaurant) => (dishesByRestaurant.get(restaurant.id)?.length ?? 0) > 0)
    .map((restaurant) => ({
      ...asSafeRestaurant(restaurant),
      etaMin:
        user.lat !== null && user.lng !== null
          ? computeDeliveryEtaMinutes(
              Math.min(
                ...(dishesByRestaurant.get(restaurant.id) ?? []).map(
                  ({ prepMinutes }) => prepMinutes,
                ),
                30,
              ),
              user.lat,
              user.lng,
              restaurant.lat,
              restaurant.lng,
            )
          : null,
    }));
}

export async function getRestaurantMenu(
  userId: string,
  restaurantId: string,
  filters: Pick<RestaurantSearchFilters, "diet" | "allergens" | "maxPrice" | "maxSpice"> = {},
) {
  if (!/^R\d{3}$/.test(restaurantId)) {
    throw new CommerceError("INVALID_RESTAURANT_ID", "Use a canonical restaurant ID such as R001.");
  }
  const db = getDb();
  const [[user], [restaurant]] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(restaurants).where(eq(restaurants.id, restaurantId)).limit(1),
  ]);
  if (!user) throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);
  if (!restaurant) throw new CommerceError("RESTAURANT_NOT_FOUND", "Restaurant not found.", 404);

  const menu = await db
    .select()
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId))
    .orderBy(asc(dishes.name));
  const safeDishes = menu
    .filter((dish) => dishMatchesFilters(user, dish, filters))
    .map((dish) => ({
      ...dish,
      descriptionForAgent: wrapUntrustedData(`dish-${dish.id}`, dish.name),
    }));
  return { restaurant: asSafeRestaurant(restaurant), dishes: safeDishes };
}

async function getCartRows(userId: string): Promise<CartDishRow[]> {
  return getDb()
    .select({ cartItem: cartItems, dish: dishes, restaurant: restaurants })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(cartItems.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, userId))
    .orderBy(asc(dishes.name));
}

function summarizeCart(rows: CartDishRow[]) {
  const items = rows.map(({ cartItem, dish }) => ({
    cartItemId: cartItem.id,
    dishId: dish.id,
    name: dish.name,
    unitPriceInr: dish.price,
    qty: cartItem.qty,
    lineTotalInr: dish.price * cartItem.qty,
    vegType: dish.vegType,
    allergens: dish.allergens,
  }));
  const subtotalInr = items.reduce((total, item) => total + item.lineTotalInr, 0);
  return {
    restaurant: rows[0] ? asSafeRestaurant(rows[0].restaurant) : null,
    items,
    subtotalInr,
    deliveryFeeInr: items.length > 0 ? DELIVERY_FEE_INR : 0,
    totalInr: subtotalInr + (items.length > 0 ? DELIVERY_FEE_INR : 0),
  };
}

export async function getCart(userId: string) {
  return summarizeCart(await getCartRows(userId));
}

async function getUserAndDish(userId: string, dishId: string) {
  const db = getDb();
  const [[user], [row]] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db
      .select({ dish: dishes, restaurant: restaurants })
      .from(dishes)
      .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(eq(dishes.id, dishId))
      .limit(1),
  ]);
  if (!user) throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);
  if (!row) throw new CommerceError("DISH_NOT_FOUND", "Dish not found.", 404);
  assertGuardrail(validateDishAddition(user, row.restaurant, row.dish));
  return { user, ...row };
}

function validateQuantity(qty: number): void {
  if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
    throw new CommerceError("INVALID_QUANTITY", "Quantity must be an integer from 1 to 20.");
  }
}

export async function addToCart(userId: string, input: { dishId: string; qty: number }) {
  validateQuantity(input.qty);
  const { restaurant } = await getUserAndDish(userId, input.dishId);
  const db = getDb();
  const existingCart = await db
    .select()
    .from(cartItems)
    .where(eq(cartItems.userId, userId));
  if (existingCart.some((item) => item.restaurantId !== restaurant.id)) {
    throw new CommerceError(
      "CART_RESTAURANT_CONFLICT",
      "Your cart contains items from another restaurant. Clear the cart before switching restaurants.",
      409,
    );
  }
  const [existingItem] = existingCart.filter((item) => item.dishId === input.dishId);
  const nextQty = (existingItem?.qty ?? 0) + input.qty;
  validateQuantity(nextQty);
  if (existingItem) {
    await db
      .update(cartItems)
      .set({ qty: nextQty, updatedAt: new Date() })
      .where(eq(cartItems.id, existingItem.id));
  } else {
    await db.insert(cartItems).values({
      id: randomUUID(),
      userId,
      restaurantId: restaurant.id,
      dishId: input.dishId,
      qty: input.qty,
      updatedAt: new Date(),
    });
  }
  return getCart(userId);
}

export async function updateCartItem(userId: string, dishId: string, qty: number) {
  validateQuantity(qty);
  const { restaurant } = await getUserAndDish(userId, dishId);
  const [existingItem] = await getDb()
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)))
    .limit(1);
  if (!existingItem) throw new CommerceError("CART_ITEM_NOT_FOUND", "Cart item not found.", 404);
  if (existingItem.restaurantId !== restaurant.id) {
    throw new CommerceError("CART_RESTAURANT_CONFLICT", "Cart restaurant no longer matches.", 409);
  }
  await getDb()
    .update(cartItems)
    .set({ qty, updatedAt: new Date() })
    .where(eq(cartItems.id, existingItem.id));
  return getCart(userId);
}

export async function removeCartItem(userId: string, dishId: string) {
  await getDb()
    .delete(cartItems)
    .where(and(eq(cartItems.userId, userId), eq(cartItems.dishId, dishId)));
  return getCart(userId);
}

export async function clearCart(userId: string) {
  await getDb().delete(cartItems).where(eq(cartItems.userId, userId));
  return getCart(userId);
}

export async function createOrderPreview(userId: string) {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);
  if (!user.address?.trim()) {
    throw new CommerceError("ADDRESS_REQUIRED", "Add a delivery address to your profile first.", 400);
  }

  const rows = await getCartRows(userId);
  if (rows.length === 0) throw new CommerceError("CART_EMPTY", "Add items before previewing an order.");
  const restaurant = rows[0].restaurant;
  if (restaurant.isOpen !== true) {
    throw new CommerceError("RESTAURANT_CLOSED", "This restaurant cannot accept an order now.", 409);
  }
  for (const row of rows) {
    if (row.restaurant.id !== restaurant.id) {
      throw new CommerceError("CART_RESTAURANT_CONFLICT", "Cart items must come from one restaurant.", 409);
    }
    assertGuardrail(validateDishAddition(user, restaurant, row.dish));
  }

  const cart = summarizeCart(rows);
  const totalInr = cart.subtotalInr + DELIVERY_FEE_INR;
  const thresholds = evaluateOrderThresholds(totalInr, user.defaultBudget);
  const prepMinutes = Math.max(...rows.map(({ dish }) => dish.prepMinutes));
  const etaMin =
    user.lat !== null && user.lng !== null
      ? computeDeliveryEtaMinutes(prepMinutes, user.lat, user.lng, restaurant.lat, restaurant.lng)
      : prepMinutes;
  const confirmationId = randomUUID();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const snapshot = rows.map(({ cartItem, dish }) => ({
    dishId: dish.id,
    dishName: dish.name,
    unitPriceInr: dish.price,
    qty: cartItem.qty,
  }));
  const cartHash = computeCartHash(
    snapshot.map(({ dishId, qty }) => ({ dishId, qty })),
  );
  await db.insert(orderPreviews).values({
    confirmationId,
    userId,
    restaurantId: restaurant.id,
    cartSnapshotJson: snapshot,
    cartHash,
    subtotalInr: cart.subtotalInr,
    deliveryFeeInr: DELIVERY_FEE_INR,
    totalInr,
    etaMin,
    deliveryAddressSnapshot: user.address,
    exceedsUserBudget: thresholds.exceedsUserBudget,
    requiresHighValueConfirm: thresholds.requiresHighValueConfirm,
    expiresAt,
  });
  return {
    confirmation_id: confirmationId,
    items: cart.items,
    subtotalInr: cart.subtotalInr,
    deliveryFeeInr: DELIVERY_FEE_INR,
    totalInr,
    etaMin,
    deliveryAddress: user.address,
    exceedsUserBudget: thresholds.exceedsUserBudget,
    requiresHighValueConfirm: thresholds.requiresHighValueConfirm,
    expiresAt,
  };
}

export async function placeOrder(
  userId: string,
  input: { confirmationId?: string | null; confirmHighValue?: boolean; deliveryAddress?: unknown; address?: unknown },
) {
  const requestValidation = validatePlaceOrderRequest(input);
  if (!requestValidation.ok) {
    throw new CommerceError(requestValidation.error_code, requestValidation.message, 400);
  }
  const confirmationId = input.confirmationId!;
  const db = getDb();
  const [[user], [preview], rows] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db
      .select()
      .from(orderPreviews)
      .where(
        and(eq(orderPreviews.confirmationId, confirmationId), eq(orderPreviews.userId, userId)),
      )
      .limit(1),
    getCartRows(userId),
  ]);
  if (!user) throw new CommerceError("USER_NOT_FOUND", "User not found.", 404);
  if (!preview) {
    throw new CommerceError("CONFIRMATION_NOT_FOUND", "This order preview is not valid for your account.", 404);
  }
  if (rows.length === 0) throw new CommerceError("CART_EMPTY", "Your cart is empty.", 409);

  const cart = summarizeCart(rows);
  const cartHash = computeCartHash(rows.map(({ dish, cartItem }) => ({
    dishId: dish.id,
    qty: cartItem.qty,
  })));
  const validation = validatePreviewForPlacement({
    confirmationId,
    preview,
    currentCartHash: cartHash,
    confirmHighValue: input.confirmHighValue,
  });
  if (!validation.ok) {
    const status = validation.error_code === "CONFIRMATION_NOT_FOUND" ? 404 : 409;
    throw new CommerceError(validation.error_code, validation.message, status);
  }
  if (cart.subtotalInr !== preview.subtotalInr) {
    throw new CommerceError(
      "CART_CHANGED",
      "Prices changed after the preview. Create a new preview to continue.",
      409,
    );
  }
  const restaurant = rows[0].restaurant;
  if (restaurant.id !== preview.restaurantId || restaurant.isOpen !== true) {
    throw new CommerceError("RESTAURANT_CLOSED", "This restaurant cannot accept an order now.", 409);
  }
  for (const row of rows) {
    if (row.restaurant.id !== restaurant.id) {
      throw new CommerceError("CART_RESTAURANT_CONFLICT", "Cart items must come from one restaurant.", 409);
    }
    assertGuardrail(validateDishAddition(user, restaurant, row.dish));
  }
  if (!preview.deliveryAddressSnapshot.trim()) {
    throw new CommerceError("ADDRESS_REQUIRED", "Add a delivery address to your profile first.", 400);
  }

  const claimed = await db.execute(sql`
    UPDATE order_previews
    SET used_at = NOW()
    WHERE confirmation_id = ${confirmationId}
      AND user_id = ${userId}
      AND used_at IS NULL
      AND expires_at > NOW()
      AND cart_hash = ${cartHash}
    RETURNING confirmation_id
  `);
  if (claimed.rows.length === 0) {
    throw new CommerceError(
      "CONFIRMATION_INVALID",
      "This preview is expired, already used, or no longer matches your cart.",
      409,
    );
  }

  const orderId = randomUUID();
  try {
    const [createdOrder] = await db
      .insert(orders)
      .values({
        id: orderId,
        userId,
        restaurantId: restaurant.id,
        status: "PLACED",
        subtotalInr: preview.subtotalInr,
        deliveryFeeInr: preview.deliveryFeeInr,
        totalInr: preview.totalInr,
        etaMin: preview.etaMin,
        deliveryAddress: preview.deliveryAddressSnapshot,
        confirmationId,
        placedAt: new Date(),
      })
      .returning();
    if (!createdOrder) throw new Error("Order insert did not return a row.");
    await db.insert(orderItems).values(
      rows.map(({ dish, cartItem }) => ({
        id: randomUUID(),
        orderId,
        dishId: dish.id,
        dishNameSnapshot: dish.name,
        unitPriceInr: dish.price,
        qty: cartItem.qty,
      })),
    );
    await db.delete(cartItems).where(eq(cartItems.userId, userId));
    return { ...createdOrder, status: calculateOrderStatus(createdOrder) };
  } catch (error) {
    try {
      await db.delete(orders).where(eq(orders.id, orderId));
      await db
        .update(orderPreviews)
        .set({ usedAt: null })
        .where(
          and(
            eq(orderPreviews.confirmationId, confirmationId),
            eq(orderPreviews.userId, userId),
            isNotNull(orderPreviews.usedAt),
          ),
        );
    } catch (compensationError) {
      throw new CommerceError(
        "ORDER_COMPENSATION_FAILED",
        `Order creation failed and preview restoration also failed: ${String(compensationError)}`,
        500,
      );
    }
    throw error;
  }
}

export async function getOrders(userId: string) {
  const rows = await getDb()
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt));
  return Promise.all(
    rows.map(async ({ order, restaurant }) => ({
      ...order,
      status: calculateOrderStatus(order),
      restaurant: asSafeRestaurant(restaurant),
      items: await getOrderItems(order.id),
    })),
  );
}

async function getOrderItems(orderId: string) {
  return getDb().select().from(orderItems).where(eq(orderItems.orderId, orderId));
}

export async function getOrder(userId: string, orderId: string) {
  const [row] = await getDb()
    .select({ order: orders, restaurant: restaurants })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);
  if (!row) throw new CommerceError("ORDER_NOT_FOUND", "Order not found.", 404);
  return {
    ...row.order,
    status: calculateOrderStatus(row.order),
    restaurant: asSafeRestaurant(row.restaurant),
    items: await getOrderItems(row.order.id),
  };
}

export async function cancelOrder(userId: string, orderId: string) {
  const order = await getOrder(userId, orderId);
  if (!canCancelOrder(order.status)) {
    throw new CommerceError(
      "ORDER_CANNOT_BE_CANCELLED",
      "An order cannot be cancelled once it is out for delivery.",
      409,
    );
  }
  const [cancelled] = await getDb()
    .update(orders)
    .set({ status: "CANCELLED", cancelledAt: new Date() })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.userId, userId),
        inArray(orders.status, ["PLACED", "ACCEPTED", "PREPARING"]),
      ),
    )
    .returning();
  if (!cancelled) {
    throw new CommerceError("ORDER_CANNOT_BE_CANCELLED", "Order status changed; it cannot be cancelled.", 409);
  }
  return { ...cancelled, status: "CANCELLED" as OrderStatus };
}

export async function trackOrder(userId: string, orderId: string) {
  return getOrder(userId, orderId);
}

export async function getDishById(dishId: string) {
  const [row] = await getDb()
    .select({ dish: dishes, restaurant: restaurants })
    .from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(dishes.id, dishId))
    .limit(1);
  if (!row) throw new CommerceError("DISH_NOT_FOUND", "Dish not found.", 404);
  return row;
}
