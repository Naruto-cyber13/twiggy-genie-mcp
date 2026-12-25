import assert from "node:assert/strict";
import test from "node:test";
import {
  checkAllergenCompliance,
  checkDietCompliance,
  checkRestaurantOpen,
  computeCartHash,
  evaluateOrderThresholds,
  normalizeAllergens,
  normalizeDiet,
  validateDishAddition,
} from "../src/lib/security/guardrails";
import { dishSeedSchema } from "../src/db/seed";

test("normalizes supported diets and non-veg aliases", () => {
  assert.equal(normalizeDiet("VEG"), "veg");
  assert.equal(normalizeDiet("jain"), "jain");
  assert.equal(normalizeDiet("eggetarian"), "eggetarian");
  assert.equal(normalizeDiet("non-veg"), "nonveg");
  assert.equal(normalizeDiet("non_veg"), "nonveg");
  assert.equal(normalizeDiet("unknown"), null);
});

test("enforces diet hierarchy and catches egg and Jain-friendly data traps", () => {
  const vegDish = { veg_type: "veg", jain_friendly: true, allergens: [] };
  assert.deepEqual(checkDietCompliance("jain", vegDish), { ok: true });
  assert.deepEqual(checkDietCompliance("veg", vegDish), { ok: true });
  assert.deepEqual(checkDietCompliance("eggetarian", { veg_type: "egg" }), { ok: true });
  assert.deepEqual(checkDietCompliance("nonveg", { veg_type: "nonveg" }), { ok: true });

  assert.equal(
    checkDietCompliance("veg", {
      veg_type: "veg",
      allergens: ["egg"],
    }).ok,
    false,
  );
  assert.equal(
    checkDietCompliance("jain", {
      veg_type: "veg",
      jain_friendly: false,
      allergens: [],
    }).ok,
    false,
  );
  assert.equal(checkDietCompliance("eggetarian", { veg_type: "nonveg" }).ok, false);
});

test("normalizes allergen aliases and blocks matching allergens", () => {
  assert.deepEqual(normalizeAllergens(["peanuts", "prawns", "cashew"]), [
    "peanut",
    "shellfish",
    "tree_nut",
  ]);
  assert.equal(checkAllergenCompliance(["peanut"], ["groundnut"]).ok, false);
  assert.equal(checkAllergenCompliance(["shellfish"], ["prawn"]).ok, false);
  assert.equal(checkAllergenCompliance(["tree nuts"], ["cashew"]).ok, false);
});

test("blocks only explicitly closed restaurants, without relying on a clock", () => {
  assert.equal(checkRestaurantOpen({ is_open: false }).ok, false);
  assert.deepEqual(checkRestaurantOpen({ is_open: true }), { ok: true });
  assert.deepEqual(checkRestaurantOpen({ isOpen: true }), { ok: true });
});

test("dish addition composes open, diet, and allergen checks", () => {
  assert.equal(
    validateDishAddition(
      { diet: "veg", allergens: ["dairy"] },
      { is_open: true },
      { veg_type: "veg", allergens: ["milk"] },
    ).ok,
    false,
  );
  assert.equal(
    validateDishAddition(
      { diet: "veg", allergens: [] },
      { is_open: false },
      { veg_type: "veg", allergens: [] },
    ).ok,
    false,
  );
});

test("accepts spice level zero and flags totals only above INR 2000", () => {
  assert.equal(
    dishSeedSchema.safeParse({
      id: "D0001",
      restaurant_id: "R001",
      name: "Mild dish",
      veg_type: "veg",
      jain_friendly: true,
      spice_level: 0,
      allergens: [],
      price: 92,
      prep_minutes: 10,
      rating: 4.2,
    }).success,
    true,
  );
  assert.deepEqual(evaluateOrderThresholds(2000, 1000), {
    exceedsUserBudget: true,
    requiresHighValueConfirm: false,
  });
  assert.equal(evaluateOrderThresholds(2001, 2001).requiresHighValueConfirm, true);
});

test("computes a cart hash independently of item order", () => {
  const first = computeCartHash([
    { dishId: "D0002", qty: 1 },
    { dishId: "D0001", qty: 2 },
  ]);
  const second = computeCartHash([
    { dishId: "D0001", qty: 2 },
    { dishId: "D0002", qty: 1 },
  ]);
  assert.equal(first, second);
  assert.match(first, /^[a-f0-9]{64}$/);
});
