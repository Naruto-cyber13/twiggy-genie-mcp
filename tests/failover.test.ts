import assert from "node:assert/strict";
import test from "node:test";
import type { LanguageModelV4, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { UIMessageChunk } from "ai";
import {
  addSafeStreamFallback,
  createFailoverLanguageModel,
  isRateLimitError,
  resolveGenieProviderConfig,
} from "../src/lib/agent/genie";

async function readChunks(stream: ReadableStream<UIMessageChunk>) {
  const reader = stream.getReader();
  const chunks: UIMessageChunk[] = [];
  while (true) {
    const result = await reader.read();
    if (result.done) return chunks;
    chunks.push(result.value);
  }
}

test("adds a visible summary when tool-only output reaches the stream finish", async () => {
  const source = new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: "start" });
      controller.enqueue({ type: "finish", finishReason: "tool-calls" });
      controller.close();
    },
  });

  const chunks = await readChunks(addSafeStreamFallback(source));
  const fallback = chunks.find((chunk) => chunk.type === "text-delta");
  assert.ok(fallback && fallback.type === "text-delta");
  assert.match(fallback.delta, /couldn't produce a summary/);
  assert.equal(chunks.at(-1)?.type, "finish");
});

test("replaces stream error frames with a safe order-aware recovery message", async () => {
  const source = new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: "error", errorText: "provider error detail" });
      controller.enqueue({ type: "finish", finishReason: "error" });
      controller.close();
    },
  });

  const chunks = await readChunks(addSafeStreamFallback(source));
  assert.equal(chunks.some((chunk) => chunk.type === "error"), false);
  const fallback = chunks.find((chunk) => chunk.type === "text-delta");
  assert.ok(fallback && fallback.type === "text-delta");
  assert.match(fallback.delta, /check order history before retrying/);
});

test("recovers from a rejected stream read without exposing provider errors", async () => {
  const source = new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.error(new Error("sensitive provider detail"));
    },
  });

  const chunks = await readChunks(addSafeStreamFallback(source));
  assert.equal(chunks.some((chunk) => JSON.stringify(chunk).includes("sensitive")), false);
  const fallback = chunks.find((chunk) => chunk.type === "text-delta");
  assert.ok(fallback && fallback.type === "text-delta");
  assert.match(fallback.delta, /couldn't complete the response/);
});

test("reports silent stream termination after partial text", async () => {
  const source = new ReadableStream<UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: "text-start", id: "partial" });
      controller.enqueue({ type: "text-delta", id: "partial", delta: "Partial answer." });
      controller.close();
    },
  });

  const chunks = await readChunks(addSafeStreamFallback(source));
  const text = chunks
    .filter((chunk): chunk is Extract<UIMessageChunk, { type: "text-delta" }> => chunk.type === "text-delta")
    .map((chunk) => chunk.delta)
    .join("");
  assert.match(text, /Partial answer\./);
  assert.match(text, /stream ended early/);
});

test("uses Groq when the primary provider returns an empty stream", async () => {
  let fallbackCalled = false;
  const makeModel = (
    modelId: string,
    parts: LanguageModelV4StreamPart[],
    onCall?: () => void,
  ): LanguageModelV4 => ({
    specificationVersion: "v4",
    provider: "test",
    modelId,
    supportedUrls: {},
    doGenerate: async () => {
      throw new Error("not used");
    },
    doStream: async () => {
      onCall?.();
      return {
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  });
  const primary = makeModel("primary", []);
  const fallback = makeModel(
    "fallback",
    [{ type: "stream-start", warnings: [] }],
    () => {
      fallbackCalled = true;
    },
  );
  const fallbackState = { provider: "google" as const };
  const model = createFailoverLanguageModel(primary, fallback, fallbackState);
  const result = await model.doStream(
    {} as Parameters<LanguageModelV4["doStream"]>[0],
  );
  assert.equal(fallbackCalled, true);
  assert.equal(fallbackState.provider, "groq");
  const reader = result.stream.getReader();
  assert.equal((await reader.read()).value?.type, "stream-start");
});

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
