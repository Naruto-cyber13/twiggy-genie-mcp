import assert from "node:assert/strict";
import test from "node:test";
import {
  isRateLimitError,
  resolveGenieProviderConfig,
} from "../src/lib/agent/genie";

test("detects quota and rate-limit provider errors in nested error data", () => {
  assert.equal(isRateLimitError({ statusCode: 429 }), true);
  assert.equal(
    isRateLimitError({
      message: "Provider request failed",
      cause: { code: "RESOURCE_EXHAUSTED", message: "quota exceeded" },
    }),
    true,
  );
  assert.equal(isRateLimitError(new Error("Too many requests")), true);
});

test("does not classify unrelated provider failures as rate limits", () => {
  assert.equal(isRateLimitError(new Error("Invalid API key")), false);
  assert.equal(isRateLimitError({ statusCode: 500, message: "Internal server error" }), false);
  assert.equal(isRateLimitError(null), false);
});

test("uses the configured Google model by default and Groq only as available fallback", () => {
  assert.deepEqual(
    resolveGenieProviderConfig({
      GOOGLE_GENERATIVE_AI_API_KEY: "google-test-key",
      GROQ_API_KEY: "groq-test-key",
    }),
    {
      primaryProvider: "google",
      geminiModel: "gemini-3.5-flash-lite",
      groqModel: "openai/gpt-oss-120b",
      hasGoogleKey: true,
      hasGroqKey: true,
    },
  );
});

test("uses configured models and falls back to Groq when the Google key is missing", () => {
  const config = resolveGenieProviderConfig({
    GROQ_API_KEY: "groq-test-key",
    GEMINI_MODEL: "custom-gemini",
    GROQ_MODEL: "custom-groq",
  });
  assert.equal(config.primaryProvider, "groq");
  assert.equal(config.geminiModel, "custom-gemini");
  assert.equal(config.groqModel, "custom-groq");
  assert.equal(config.hasGoogleKey, false);
});

test("reports no available provider when neither key is configured", () => {
  assert.equal(resolveGenieProviderConfig({}).primaryProvider, null);
});
