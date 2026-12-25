import assert from "node:assert/strict";
import test from "node:test";
import {
  ORDER_LIFECYCLE_MINUTES,
  calculateOrderStatus,
  canCancelOrder,
  validatePlaceOrderRequest,
  validatePreviewForPlacement,
} from "../src/lib/orders/lifecycle";

const placedAt = new Date("2026-01-01T00:00:00.000Z");
const elapsed = (minutes: number) => new Date(placedAt.getTime() + minutes * 60_000);

test("order status advances deterministically from elapsed time", () => {
  const order = { status: "PLACED" as const, placedAt };
  assert.equal(calculateOrderStatus(order, elapsed(0)), "PLACED");
  assert.equal(
    calculateOrderStatus(order, elapsed(ORDER_LIFECYCLE_MINUTES.accepted)),
    "ACCEPTED",
  );
  assert.equal(
    calculateOrderStatus(order, elapsed(ORDER_LIFECYCLE_MINUTES.preparing)),
    "PREPARING",
  );
  assert.equal(
    calculateOrderStatus(order, elapsed(ORDER_LIFECYCLE_MINUTES.outForDelivery)),
    "OUT_FOR_DELIVERY",
  );
  assert.equal(
    calculateOrderStatus(order, elapsed(ORDER_LIFECYCLE_MINUTES.delivered)),
    "DELIVERED",
  );
});

test("cancelled status is preserved and cancellation ends before out-for-delivery", () => {
  assert.equal(
    calculateOrderStatus({ status: "CANCELLED", placedAt }, elapsed(60)),
    "CANCELLED",
  );
  assert.equal(canCancelOrder("PLACED"), true);
  assert.equal(canCancelOrder("ACCEPTED"), true);
  assert.equal(canCancelOrder("PREPARING"), true);
  assert.equal(canCancelOrder("OUT_FOR_DELIVERY"), false);
  assert.equal(canCancelOrder("DELIVERED"), false);
  assert.equal(canCancelOrder("CANCELLED"), false);
});

const validPreview = {
  confirmationId: "preview-1",
  cartHash: "cart-hash",
  expiresAt: elapsed(10),
  usedAt: null,
  totalInr: 2501,
  requiresHighValueConfirm: true,
};

test("requires a preview and rejects a missing confirmation id", () => {
  const result = validatePreviewForPlacement({
    confirmationId: "",
    preview: null,
    currentCartHash: null,
    now: placedAt,
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error_code, "CONFIRMATION_REQUIRED");
});

test("rejects cart changes and high-value placement without explicit confirmation", () => {
  const mismatch = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: validPreview,
    currentCartHash: "other-cart",
    now: placedAt,
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.error_code, "CART_CHANGED");

  const highValue = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: validPreview,
    currentCartHash: "cart-hash",
    now: placedAt,
    confirmHighValue: false,
  });
  assert.equal(highValue.ok, false);
  if (!highValue.ok) {
    assert.equal(highValue.error_code, "HIGH_VALUE_CONFIRMATION_REQUIRED");
  }

  const missingStoredFlag = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: { ...validPreview, requiresHighValueConfirm: false },
    currentCartHash: "cart-hash",
    now: placedAt,
  });
  assert.equal(missingStoredFlag.ok, false);
  if (!missingStoredFlag.ok) {
    assert.equal(missingStoredFlag.error_code, "HIGH_VALUE_CONFIRMATION_REQUIRED");
  }
});

test("requires explicit confirmation on preview IDs and rejects delivery-address overrides", () => {
  const confirmed = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: validPreview,
    currentCartHash: "cart-hash",
    now: placedAt,
    confirmHighValue: true,
  });
  assert.deepEqual(confirmed, { ok: true });

  const addressOverride = validatePlaceOrderRequest({
    confirmationId: "preview-1",
    deliveryAddress: "attacker supplied address",
  });
  assert.equal(addressOverride.ok, false);
  if (!addressOverride.ok) {
    assert.equal(addressOverride.error_code, "ADDRESS_OVERRIDE_NOT_ALLOWED");
  }
});
