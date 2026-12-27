import assert from "node:assert/strict";
import test from "node:test";
import { POST as placeOrder } from "../src/app/api/orders/route";
import { POST as cancelOrder } from "../src/app/api/orders/[id]/route";

test("place-order endpoint rejects unauthenticated requests before processing confirmation", async () => {
  const response = await placeOrder(
    new Request("http://localhost/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        confirmationId: "4b1f5ffc-148a-4f36-a860-a2e44fda6cb9",
        highValueConfirmed: true,
        idempotencyKey: "checkout-request-1",
      }),
    }),
  );

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error_code: "UNAUTHENTICATED",
    message: "Authentication is required.",
  });
});

test("cancel-order endpoint rejects unauthenticated requests before accessing order state", async () => {
  const response = await cancelOrder(
    new Request("http://localhost/api/orders/3df60916-4d76-45cc-a8fa-51f8a52c4df4", {
      method: "POST",
    }),
    { params: Promise.resolve({ id: "3df60916-4d76-45cc-a8fa-51f8a52c4df4" }) },
  );

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error_code: "UNAUTHENTICATED",
    message: "Authentication is required.",
  });
});
