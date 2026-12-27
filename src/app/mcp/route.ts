import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { z } from "zod";
import {
  addToCart,
  cancelOrder,
  CommerceError,
  createOrderPreview,
  getCart,
  getOrder,
  getRestaurantMenu,
  placeOrder,
  searchRestaurants,
} from "@/lib/commerce";
import { getUserByBearerToken } from "@/lib/auth";

async function verifyToken(_request: Request, bearerToken?: string) {
  if (!bearerToken) return undefined;
  const user = await getUserByBearerToken(bearerToken);
  if (!user) return undefined;
  return {
    token: bearerToken,
    clientId: user.id,
    scopes: ["commerce"],
    extra: { userId: user.id },
  };
}

function authenticatedUserId(context: {
  http?: { authInfo?: { extra?: Record<string, unknown> } };
}): string {
  const userId = context.http?.authInfo?.extra?.userId;
  if (typeof userId !== "string" || userId.length === 0) {
    throw new CommerceError("UNAUTHENTICATED", "A valid user token is required.", 401);
  }
  return userId;
}

async function toolResult<T>(operation: () => Promise<T>) {
  try {
    return {
      content: [{ type: "text" as const, text: JSON.stringify(await operation()) }],
    };
  } catch (error) {
    if (!(error instanceof CommerceError)) throw error;
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            ok: false,
            error_code: error.error_code,
            message: error.message,
          }),
        },
      ],
      isError: true,
    };
  }
}

const handler = createMcpHandler(
  (server) => {
    server.registerTool(
      "search_restaurants",
      {
        title: "Search restaurants",
        description:
          "Search restaurants and safe catalog descriptions using the user's city, diet, and allergen preferences.",
        inputSchema: z.object({
          city: z.string().optional(),
          cuisine: z.string().optional(),
          query: z.string().optional(),
          open_only: z.boolean().optional(),
          price_band: z.number().int().min(1).max(4).optional(),
          diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
          allergens: z.array(z.string()).optional(),
          max_price: z.number().int().min(0).optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
          min_rating: z.number().min(0).max(5).optional(),
        }),
      },
      async (args, context) =>
        toolResult(() =>
          searchRestaurants(authenticatedUserId(context), {
            city: args.city,
            cuisine: args.cuisine,
            query: args.query,
            openOnly: args.open_only,
            priceBand: args.price_band,
            diet: args.diet,
            allergens: args.allergens,
            maxPrice: args.max_price,
            maxSpice: args.max_spice,
            minRating: args.min_rating,
          }),
        ),
    );

    server.registerTool(
      "get_menu",
      {
        title: "Get restaurant menu",
        description: "Get a restaurant menu filtered by the authenticated user's diet and allergens.",
        inputSchema: z.object({
          restaurant_id: z.string().regex(/^R\d{3}$/),
          diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
          allergens: z.array(z.string()).optional(),
          max_price: z.number().int().min(0).optional(),
          max_spice: z.number().int().min(0).max(5).optional(),
        }),
      },
      async (args, context) =>
        toolResult(() =>
          getRestaurantMenu(authenticatedUserId(context), args.restaurant_id, {
            diet: args.diet,
            allergens: args.allergens,
            maxPrice: args.max_price,
            maxSpice: args.max_spice,
          }),
        ),
    );

    server.registerTool(
      "add_to_cart",
      {
        title: "Add dish to cart",
        description: "Add a dish after enforcing restaurant, diet, allergen, and quantity guardrails.",
        inputSchema: z.object({
          dish_id: z.string().regex(/^D\d{4}$/),
          qty: z.number().int().min(1).max(20),
        }),
      },
      async (args, context) =>
        toolResult(() =>
          addToCart(authenticatedUserId(context), {
            dishId: args.dish_id,
            qty: args.qty,
          }),
        ),
    );

    server.registerTool(
      "view_cart",
      {
        title: "View cart",
        description: "View the authenticated user's cart and current totals.",
        inputSchema: z.object({}),
      },
      async (_args, context) => toolResult(() => getCart(authenticatedUserId(context))),
    );

    server.registerTool(
      "preview_order",
      {
        title: "Preview order",
        description: "Create a short-lived order preview using the address saved to the user's profile.",
        inputSchema: z.object({}),
      },
      async (_args, context) =>
        toolResult(() => createOrderPreview(authenticatedUserId(context))),
    );

    server.registerTool(
      "place_order",
      {
        title: "Place order",
        description:
          "Place an order only with a valid order preview; totals above INR 2000 require explicit confirmation.",
        inputSchema: z.object({
          confirmation_id: z.string().uuid().optional(),
          confirm_high_value: z.boolean().optional(),
          idempotency_key: z.string().trim().min(1).max(128).optional(),
        }),
      },
      async (args, context) =>
        toolResult(() =>
          placeOrder(authenticatedUserId(context), {
            confirmationId: args.confirmation_id,
            confirmHighValue: args.confirm_high_value,
            idempotencyKey: args.idempotency_key,
          }),
        ),
    );

    server.registerTool(
      "track_order",
      {
        title: "Track order",
        description: "Get an order's current deterministic lifecycle status for the authenticated user.",
        inputSchema: z.object({ order_id: z.string().uuid() }),
      },
      async (args, context) =>
        toolResult(() => getOrder(authenticatedUserId(context), args.order_id)),
    );

    server.registerTool(
      "cancel_order",
      {
        title: "Cancel order",
        description: "Cancel an order only before it has entered the out-for-delivery stage.",
        inputSchema: z.object({ order_id: z.string().uuid() }),
      },
      async (args, context) =>
        toolResult(() => cancelOrder(authenticatedUserId(context), args.order_id)),
    );
  },
  { serverInfo: { name: "twiggy-genie", version: "1.0.0" } },
);

const authenticatedHandler = withMcpAuth(handler, verifyToken, { required: true });

export { authenticatedHandler as POST, authenticatedHandler as GET, authenticatedHandler as DELETE };
