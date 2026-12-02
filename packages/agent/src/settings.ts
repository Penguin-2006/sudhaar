import { DEFAULT_FALLBACK_MODEL, DEFAULT_MODEL, createModel, type ModelHandle } from "./models.js";

export type AgentSettings = {
  coder: ModelHandle;
  reviewer: ModelHandle;
  reasoning: "low" | "medium" | "high";
  sandbox: "docker" | "process";
  maxMinutes: number;
  contextChars: number;
  maxOutputTokens: number;
};

function positive(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function readSettings(env: Record<string, string | undefined> = process.env): AgentSettings {
  const coderSpec = env.SUDHAAR_MODEL || DEFAULT_MODEL;
  const fallbackSpec = env.SUDHAAR_FALLBACK_MODEL === "none" ? null : env.SUDHAAR_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL;
  const reviewerSpec = env.SUDHAAR_REVIEWER_MODEL || coderSpec;
  const reasoning = env.SUDHAAR_REASONING === "low" || env.SUDHAAR_REASONING === "high" ? env.SUDHAAR_REASONING : "medium";
  const coder = createModel(coderSpec, fallbackSpec, env);
  const reviewer = reviewerSpec === coderSpec ? coder : createModel(reviewerSpec, fallbackSpec, env);
  return {
    coder,
    reviewer,
    reasoning,
    sandbox: env.SUDHAAR_SANDBOX === "process" ? "process" : "docker",
    maxMinutes: positive(env.SUDHAAR_MAX_MINUTES, 45),
    contextChars: Math.max(8_000, positive(env.SUDHAAR_CONTEXT_CHARS, 14_000)),
    maxOutputTokens: positive(env.SUDHAAR_MAX_OUTPUT_TOKENS, 2_500),
  };
}

export function timeLog(prefix: string) {
  return (event: { agent: string; kind: string; message: string; detail?: string }) => {
    const time = new Date().toTimeString().slice(0, 8);
    console.log(`${time} [${prefix}:${event.agent}] ${event.message}`);
  };
}