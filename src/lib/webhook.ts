import { eq } from "drizzle-orm";
import { db } from "./db";
import { installations } from "./db/schema";
import { env } from "./env";
import { canWrite, installationOctokit, repoPermission } from "./github";
import { createRun, type NewRun } from "./runs";

type Sender = { login: string; type: string };
type Repository = { id: number; name: string; owner: { login: string } };
type Issue = { number: number; title: string; state: string; pull_request?: unknown };

export type WebhookOutcome =
  | { kind: "ignored"; reason: string }
  | { kind: "installation"; action: string }
  | { kind: "duplicate"; runId: string }
  | { kind: "created"; run: Awaited<ReturnType<typeof createRun>>["run"] };

export function parseCommand(body: string): { mode: "single" | "reviewer" | null } | null {
  const first = body.trim().split("\n")[0].trim();
  const match = /^\/sudhaar(?:\s+(single|reviewer))?\s*$/i.exec(first);
  if (!match) return null;
  return { mode: match[1] ? (match[1].toLowerCase() as "single" | "reviewer") : null };
}

async function handleInstallation(payload: Record<string, unknown>): Promise<WebhookOutcome> {
  const action = String(payload.action);
  const installation = payload.installation as { id: number; account: { login: string; type: string } };
  if (action === "deleted") {
    await db.delete(installations).where(eq(installations.id, installation.id));
    return { kind: "installation", action };
  }
  await db
    .insert(installations)
    .values({
      id: installation.id,
      accountLogin: installation.account.login,
      accountType: installation.account.type,
      suspended: action === "suspend",
    })
    .onConflictDoUpdate({
      target: installations.id,
      set: { accountLogin: installation.account.login, accountType: installation.account.type, suspended: action === "suspend" },
    });
  return { kind: "installation", action };
}

async function trigger(
  payload: Record<string, unknown>,
  mode: "single" | "reviewer",
  how: "label" | "comment",
): Promise<WebhookOutcome> {
  const sender = payload.sender as Sender;
  const repository = payload.repository as Repository;
  const issue = payload.issue as Issue;
  const installationId = (payload.installation as { id: number } | undefined)?.id;
  if (!installationId) return { kind: "ignored", reason: "no installation" };
  if (sender.type === "Bot" || sender.login.endsWith("[bot]")) return { kind: "ignored", reason: "sender is a bot" };
  if (issue.pull_request) return { kind: "ignored", reason: "pull requests are not supported" };
  if (issue.state !== "open") return { kind: "ignored", reason: "issue is closed" };
  const octokit = installationOctokit(installationId);
  const permission = await repoPermission(octokit, repository.owner.login, repository.name, sender.login);
  if (!canWrite(permission)) return { kind: "ignored", reason: `@${sender.login} has ${permission} access, write is required` };
  const input: NewRun = {
    installationId,
    repoId: repository.id,
    owner: repository.owner.login,
    repo: repository.name,
    issueNumber: issue.number,
    issueTitle: issue.title,
    mode,
    trigger: how,
    triggeredBy: sender.login,
  };
  const { run, created } = await createRun(input);
  if (!created) return { kind: "duplicate", runId: run.id };
  return { kind: "created", run };
}

export async function handleWebhook(event: string, payload: Record<string, unknown>): Promise<WebhookOutcome> {
  const e = env();
  if (event === "installation") return handleInstallation(payload);
  if (event === "issues" && payload.action === "labeled") {
    const label = (payload.label as { name?: string } | undefined)?.name ?? "";
    if (label.toLowerCase() !== e.TRIGGER_LABEL.toLowerCase()) return { kind: "ignored", reason: "different label" };
    return trigger(payload, e.DEFAULT_MODE, "label");
  }
  if (event === "issue_comment" && payload.action === "created") {
    const body = (payload.comment as { body?: string } | undefined)?.body ?? "";
    const command = parseCommand(body);
    if (!command) return { kind: "ignored", reason: "not a command" };
    return trigger(payload, command.mode ?? e.DEFAULT_MODE, "comment");
  }
  return { kind: "ignored", reason: `unhandled event ${event}` };
}
