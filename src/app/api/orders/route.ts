import { z } from "zod";
import { getOrders, placeOrder } from "@/lib/commerce";
import { errorResponse, readJson, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

const placeOrderSchema = z
  .object({
    confirmation_id: z.string().uuid(),
    confirm_high_value: z.boolean().optional(),
  })
  .strict();

export async function GET(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    return Response.json({ orders: await getOrders(user.id) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user) return unauthenticatedResponse();
    const parsed = placeOrderSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        {
          error_code: "INVALID_INPUT",
          message: "Provide a confirmation_id and optional confirm_high_value flag. Address overrides are not allowed.",
        },
        { status: 400 },
      );
    }
    return Response.json(
      await placeOrder(user.id, {
        confirmationId: parsed.data.confirmation_id,
        confirmHighValue: parsed.data.confirm_high_value,
      }),
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
