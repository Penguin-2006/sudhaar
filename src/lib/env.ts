import { z } from "zod";

const schema = z
  .object({
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32),
    GITHUB_APP_ID: z.string().regex(/^\d+$/),
    GITHUB_APP_SLUG: z.string().min(1),
    GITHUB_APP_PRIVATE_KEY: z.string().min(100),
    GITHUB_CLIENT_ID: z.string().min(1),
    GITHUB_CLIENT_SECRET: z.string().min(1),
    GITHUB_WEBHOOK_SECRET: z.string().min(16),
    GITHUB_API_URL: z.string().url().default("https://api.github.com"),
    WORKER_SECRET: z.string().min(32),
    DISPATCH_MODE: z.enum(["github", "none"]).default("github"),
    DISPATCH_TOKEN: z.string().optional(),
    DISPATCH_REPO: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(),
    DISPATCH_WORKFLOW: z.string().default("agent.yml"),
    DISPATCH_REF: z.string().default("main"),
    TRIGGER_LABEL: z.string().default("sudhaar"),
    DEFAULT_MODE: z.enum(["single", "reviewer"]).default("single"),
    MAX_STEPS: z.coerce.number().int().min(5).max(80).default(30),
  })
  .superRefine((value, ctx) => {
    if (value.DISPATCH_MODE === "github" && (!value.DISPATCH_TOKEN || !value.DISPATCH_REPO)) {
      ctx.addIssue({ code: "custom", message: "DISPATCH_TOKEN and DISPATCH_REPO are required when DISPATCH_MODE is github." });
    }
  });

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`).join("; ");
    throw new Error(`Invalid environment configuration. ${fields}`);
  }
  cached = { ...parsed.data, GITHUB_APP_PRIVATE_KEY: parsed.data.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, "\n") };
  return cached;
}

function vercelUrl(): string | undefined {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : undefined;
}

export const APP_URL = (process.env.BETTER_AUTH_URL || vercelUrl() || "http://localhost:3000").replace(/\/$/, "");
