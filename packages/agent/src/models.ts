import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { APICallError, wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from "ai";

export type ModelSpec = { provider: "groq" | "google"; modelId: string; raw: string };

export const DEFAULT_MODEL = "groq:openai/gpt-oss-120b";
export const DEFAULT_FALLBACK_MODEL = "groq:openai/gpt-oss-20b";

export function parseModelSpec(raw: string): ModelSpec {
  const index = raw.indexOf(":");
  const provider = index === -1 ? "" : raw.slice(0, index);
  const modelId = index === -1 ? "" : raw.slice(index + 1);
  if ((provider !== "groq" && provider !== "google") || !modelId) {
    throw new Error(`Model "${raw}" must look like groq:<model id> or google:<model id>.`);
  }
  return { provider, modelId, raw };
}

export type ModelEnv = Record<string, string | undefined>;

export function baseModel(spec: ModelSpec, env: ModelEnv = process.env) {
  if (spec.provider === "groq") {
    if (!env.GROQ_API_KEY) throw new Error("GROQ_API_KEY is not set.");
    return createGroq({ apiKey: env.GROQ_API_KEY })(spec.modelId);
  }
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY) throw new Error("GOOGLE_GENERATIVE_AI_API_KEY is not set.");
  return createGoogle({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(spec.modelId);
}

export function isRetryableProviderError(error: unknown) {
  if (APICallError.isInstance(error)) {
    const status = error.statusCode ?? 0;
    return status === 429 || status >= 500 || error.isRetryable;
  }
  return error instanceof Error && /rate limit|overloaded|timeout|ECONNRESET|fetch failed/i.test(error.message);
}

export type ModelHandle = {
  model: LanguageModel;
  spec: ModelSpec;
  fallback: ModelSpec | null;
  state: { fallbackCalls: number; formatRetries?: number };
};

type ProviderModel = ReturnType<typeof baseModel>;

export function isToolCallFormatError(error: unknown) {
  const text = APICallError.isInstance(error)
    ? `${error.message} ${error.responseBody ?? ""}`
    : error instanceof Error
      ? error.message
      : String(error);
  return /tool_use_failed|failed to parse tool call|failed to call a function|tool choice is required|tool call validation failed/i.test(text);
}

export function withFallback(primary: ProviderModel, fallback: ProviderModel | null, state: { fallbackCalls: number; formatRetries?: number }): LanguageModel {
  const backup = fallback;
  const middleware: LanguageModelMiddleware = {
    wrapGenerate: async ({ doGenerate, params }) => {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await doGenerate();
        } catch (error) {
          lastError = error;
          if (isToolCallFormatError(error)) {
            state.formatRetries = (state.formatRetries ?? 0) + 1;
            continue;
          }
          if (backup && isRetryableProviderError(error)) {
            state.fallbackCalls += 1;
            return backup.doGenerate(params);
          }
          throw error;
        }
      }
      if (backup) {
        state.fallbackCalls += 1;
        return backup.doGenerate(params);
      }
      throw lastError;
    },
  };
  return wrapLanguageModel({ model: primary, middleware });
}

export function createModel(primaryRaw: string, fallbackRaw: string | null, env: ModelEnv = process.env): ModelHandle {
  const spec = parseModelSpec(primaryRaw);
  const fallback = fallbackRaw ? parseModelSpec(fallbackRaw) : null;
  const state = { fallbackCalls: 0, formatRetries: 0 };
  const primary = baseModel(spec, env);
  const backup = fallback && fallback.raw !== spec.raw ? baseModel(fallback, env) : null;
  return { model: withFallback(primary, backup, state), spec, fallback, state };
}

export function providerOptionsFor(spec: ModelSpec, reasoning: "low" | "medium" | "high"): Record<string, Record<string, string>> {
  if (spec.provider === "groq" && spec.modelId.startsWith("openai/gpt-oss")) {
    return { groq: { reasoningEffort: reasoning } };
  }
  return {};
}

const PRICING_USD_PER_MILLION: Record<string, { input: number; output: number }> = {
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6 },
  "openai/gpt-oss-20b": { input: 0.075, output: 0.3 },
  "gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
};

export function estimateCostUsd(modelId: string, inputTokens: number, outputTokens: number) {
  const price = PRICING_USD_PER_MILLION[modelId] ?? { input: 0.15, output: 0.6 };
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}