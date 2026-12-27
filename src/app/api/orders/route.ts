import { z } from "zod";
import { getOrders, placeOrder } from "@/lib/commerce";
import { errorResponse, readJson, unauthenticatedResponse } from "@/lib/api-response";
import { getAuthenticatedUser } from "@/lib/auth";

const placeOrderSchema = z
  .object({
    confirmationId: z.string().uuid().optional(),
    confirmation_id: z.string().uuid().optional(),
    highValueConfirmed: z.boolean().optional(),
    confirm_high_value: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
    idempotency_key: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
  .superRefine((input, context) => {
    if (
      input.confirmationId !== undefined &&
      input.confirmation_id !== undefined &&
      input.confirmationId !== input.confirmation_id
    ) {
      context.addIssue({
        code: "custom",
        message: "confirmationId aliases must match.",
      });
    }
    if (
      input.highValueConfirmed !== undefined &&
      input.confirm_high_value !== undefined &&
      input.highValueConfirmed !== input.confirm_high_value
    ) {
      context.addIssue({
        code: "custom",
        message: "highValueConfirmed aliases must match.",
      });
    }
    if (
      input.idempotencyKey !== undefined &&
      input.idempotency_key !== undefined &&
      input.idempotencyKey !== input.idempotency_key
    ) {
      context.addIssue({
        code: "custom",
        message: "idempotencyKey aliases must match.",
      });
    }
  });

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
        confirmationId: parsed.data.confirmationId ?? parsed.data.confirmation_id,
        confirmHighValue:
          parsed.data.highValueConfirmed ?? parsed.data.confirm_high_value,
        idempotencyKey: parsed.data.idempotencyKey ?? parsed.data.idempotency_key,
      }),
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
