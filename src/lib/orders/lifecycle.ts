import type { OrderStatus } from "@/db/schema";

export interface LifecycleOrder {
  status: OrderStatus;
  placedAt: Date | string;
}

export const ORDER_LIFECYCLE_MINUTES = {
  accepted: 2,
  preparing: 8,
  outForDelivery: 15,
  delivered: 30,
} as const;

export function calculateOrderStatus(
  order: LifecycleOrder,
  now: Date = new Date(),
): OrderStatus {
  if (order.status === "CANCELLED") return "CANCELLED";
  const placedAt =
    order.placedAt instanceof Date ? order.placedAt : new Date(order.placedAt);
  const elapsedMinutes = Math.max(0, (now.getTime() - placedAt.getTime()) / 60_000);

  if (elapsedMinutes >= ORDER_LIFECYCLE_MINUTES.delivered) return "DELIVERED";
  if (elapsedMinutes >= ORDER_LIFECYCLE_MINUTES.outForDelivery) return "OUT_FOR_DELIVERY";
  if (elapsedMinutes >= ORDER_LIFECYCLE_MINUTES.preparing) return "PREPARING";
  if (elapsedMinutes >= ORDER_LIFECYCLE_MINUTES.accepted) return "ACCEPTED";
  return "PLACED";
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}

export function validatePlaceOrderRequest(input: {
  confirmationId?: string | null;
  deliveryAddress?: unknown;
  address?: unknown;
}): { ok: true } | { ok: false; error_code: string; message: string } {
  if (!input.confirmationId?.trim()) {
    return {
      ok: false,
      error_code: "CONFIRMATION_NOT_FOUND",
      message: "Create an order preview before placing an order.",
    };
  }
  if ("deliveryAddress" in input || "address" in input) {
    return {
      ok: false,
      error_code: "ADDRESS_OVERRIDE_NOT_ALLOWED",
      message: "Delivery address must come from the address saved in your profile.",
    };
  }
  return { ok: true };
}

export function validateIdempotencyKey(
  key: unknown,
): { ok: true; key?: string } | { ok: false; error_code: string; message: string } {
  if (key === undefined) return { ok: true };
  if (typeof key !== "string" || key.trim().length === 0 || key.length > 128) {
    return {
      ok: false,
      error_code: "INVALID_IDEMPOTENCY_KEY",
      message: "The idempotency key must be a non-empty string of at most 128 characters.",
    };
  }
  return { ok: true, key: key.trim() };
}

export function resolveIdempotencyReplayOrder<
  T extends { userId: string; idempotencyKey: string | null | undefined },
>(
  existingOrder: T | null | undefined,
  requestedUserId: string,
  requestedKey: string | undefined,
): T | null {
  return existingOrder &&
    requestedKey !== undefined &&
    existingOrder.userId === requestedUserId &&
    existingOrder.idempotencyKey === requestedKey
    ? existingOrder
    : null;
}

export function validatePreviewForPlacement(input: {
  confirmationId?: string | null;
  preview: {
    confirmationId?: string;
    cartHash: string;
    expiresAt: Date | string;
    usedAt?: Date | string | null;
    totalInr: number;
    requiresHighValueConfirm: boolean;
  } | null;
  currentCartHash: string | null;
  confirmHighValue?: boolean;
  now?: Date;
}): { ok: true } | { ok: false; error_code: string; message: string } {
  const request = validatePlaceOrderRequest({ confirmationId: input.confirmationId });
  if (!request.ok) return request;

  const preview = input.preview;
  if (!preview || (preview.confirmationId && preview.confirmationId !== input.confirmationId)) {
    return {
      ok: false,
      error_code: "CONFIRMATION_NOT_FOUND",
      message: "This order preview is not valid for your account.",
    };
  }
  if (preview.usedAt) {
    return {
      ok: false,
      error_code: "CONFIRMATION_ALREADY_USED",
      message: "This order preview has already been used.",
    };
  }
  if (new Date(preview.expiresAt).getTime() <= (input.now ?? new Date()).getTime()) {
    return {
      ok: false,
      error_code: "CONFIRMATION_EXPIRED",
      message: "This order preview has expired. Create a new preview to continue.",
    };
  }
  if (!input.currentCartHash || preview.cartHash !== input.currentCartHash) {
    return {
      ok: false,
      error_code: "CONFIRMATION_CART_MISMATCH",
      message: "Your cart changed after the preview. Create a new preview to continue.",
    };
  }
  if (
    (preview.totalInr > 2000 || preview.requiresHighValueConfirm) &&
    input.confirmHighValue !== true
  ) {
    return {
      ok: false,
      error_code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      message: "Please explicitly confirm this order total before placing it.",
    };
  }
  return { ok: true };
}
