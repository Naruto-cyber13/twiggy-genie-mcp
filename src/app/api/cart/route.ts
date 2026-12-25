import { z } from "zod";
import {
  addToCart,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItem,
} from "@/lib/commerce";
import { errorResponse, readJson, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

const cartItemSchema = z
  .object({
    dishId: z.string().regex(/^D\d{4}$/),
    qty: z.number().int().min(1).max(20),
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    return Response.json(await getCart(user.id));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const parsed = cartItemSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "Provide a canonical dishId and quantity from 1 to 20." },
        { status: 400 },
      );
    }
    return Response.json(await addToCart(user.id, parsed.data), { status: 200 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const parsed = cartItemSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "Provide a canonical dishId and quantity from 1 to 20." },
        { status: 400 },
      );
    }
    return Response.json(
      await updateCartItem(user.id, parsed.data.dishId, parsed.data.qty),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const dishId = new URL(request.url).searchParams.get("dishId");
    if (dishId && !/^D\d{4}$/.test(dishId)) {
      return Response.json(
        { error_code: "INVALID_INPUT", message: "dishId must use the canonical format." },
        { status: 400 },
      );
    }
    return Response.json(
      dishId ? await removeCartItem(user.id, dishId) : await clearCart(user.id),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
