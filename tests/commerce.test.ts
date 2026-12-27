import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalizeConfirmationCart,
  computeConfirmationCartHash,
} from "../src/lib/security/guardrails";
import {
  ORDER_LIFECYCLE_MINUTES,
  calculateOrderStatus,
  canCancelOrder,
  resolveIdempotencyReplayOrder,
  validateIdempotencyKey,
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
  if (!result.ok) assert.equal(result.error_code, "CONFIRMATION_NOT_FOUND");
});

test("rejects cart changes and high-value placement without explicit confirmation", () => {
  const mismatch = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: validPreview,
    currentCartHash: "other-cart",
    now: placedAt,
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.equal(mismatch.error_code, "CONFIRMATION_CART_MISMATCH");
  }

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

test("confirmation expiry, cart mismatch, and replay use precise rejection codes", () => {
  const expired = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: { ...validPreview, expiresAt: elapsed(-1) },
    currentCartHash: "cart-hash",
    now: placedAt,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.error_code, "CONFIRMATION_EXPIRED");

  const replay = validatePreviewForPlacement({
    confirmationId: "preview-1",
    preview: { ...validPreview, usedAt: placedAt },
    currentCartHash: "cart-hash",
    now: placedAt,
  });
  assert.equal(replay.ok, false);
  if (!replay.ok) assert.equal(replay.error_code, "CONFIRMATION_ALREADY_USED");
});

test("confirmation cart hash covers sorted priced lines and all order totals", () => {
  const base = {
    userId: "user-1",
    restaurantId: "R001",
    items: [
      { dishId: "D0002", qty: 1, unitPriceInr: 90 },
      { dishId: "D0001", qty: 2, unitPriceInr: 50 },
    ],
    subtotalInr: 190,
    deliveryFeeInr: 20,
    totalInr: 210,
  };
  const hash = computeConfirmationCartHash(base);
  assert.equal(
    hash,
    computeConfirmationCartHash({ ...base, items: [...base.items].reverse() }),
  );
  assert.notEqual(hash, computeConfirmationCartHash({ ...base, userId: "user-2" }));
  assert.notEqual(hash, computeConfirmationCartHash({ ...base, restaurantId: "R002" }));
  assert.notEqual(
    hash,
    computeConfirmationCartHash({
      ...base,
      items: [{ ...base.items[0], unitPriceInr: 91 }, base.items[1]],
    }),
  );
  assert.notEqual(hash, computeConfirmationCartHash({ ...base, subtotalInr: 191 }));
  assert.notEqual(hash, computeConfirmationCartHash({ ...base, deliveryFeeInr: 21 }));
  assert.notEqual(hash, computeConfirmationCartHash({ ...base, totalInr: 211 }));
  assert.equal(
    canonicalizeConfirmationCart(base),
    "user-1|R001|D0001:2:50|D0002:1:90|190|20|210",
  );
});

test("idempotency is optional and only a matching same-user order replays", () => {
  assert.deepEqual(validateIdempotencyKey(undefined), { ok: true });
  assert.deepEqual(validateIdempotencyKey(" request-123 "), {
    ok: true,
    key: "request-123",
  });
  assert.equal(validateIdempotencyKey("  ").ok, false);
  assert.equal(validateIdempotencyKey("x".repeat(129)).ok, false);
  const concurrentWinner = {
    id: "order-created-by-racing-request",
    userId: "user-1",
    idempotencyKey: "request-123",
    status: "PLACED" as const,
  };
  assert.deepEqual(
    resolveIdempotencyReplayOrder(concurrentWinner, "user-1", "request-123"),
    concurrentWinner,
    "a request that lost a concurrent insert race maps to the winner's existing order",
  );
  assert.equal(
    resolveIdempotencyReplayOrder(
      { userId: "user-2", idempotencyKey: "request-123" },
      "user-1",
      "request-123",
    ),
    null,
  );
  assert.equal(
    resolveIdempotencyReplayOrder(
      { userId: "user-1", idempotencyKey: "different" },
      "user-1",
      "request-123",
    ),
    null,
  );
  assert.equal(
    resolveIdempotencyReplayOrder(
      { userId: "user-1", idempotencyKey: "request-123" },
      "user-1",
      undefined,
    ),
    null,
  );
  assert.equal(
    resolveIdempotencyReplayOrder(null, "user-1", "request-123"),
    null,
  );
});
