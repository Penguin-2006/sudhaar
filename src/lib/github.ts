import { createHmac, timingSafeEqual } from "node:crypto";
import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import { env } from "./env";

export type Permission = "admin" | "maintain" | "write" | "triage" | "read" | "none";

export function appOctokit() {
  const e = env();
  return new Octokit({
    baseUrl: e.GITHUB_API_URL,
    authStrategy: createAppAuth,
    auth: { appId: e.GITHUB_APP_ID, privateKey: e.GITHUB_APP_PRIVATE_KEY },
    userAgent: "sudhaar",
  });
}

export function installationOctokit(installationId: number) {
  const e = env();
  return new Octokit({
    baseUrl: e.GITHUB_API_URL,
    authStrategy: createAppAuth,
    auth: { appId: e.GITHUB_APP_ID, privateKey: e.GITHUB_APP_PRIVATE_KEY, installationId },
    userAgent: "sudhaar",
  });
}

export async function mintReadOnlyToken(installationId: number, repoId: number) {
  const { data } = await appOctokit().rest.apps.createInstallationAccessToken({
    installation_id: installationId,
    repository_ids: [repoId],
    permissions: { contents: "read" },
  });
  return { token: data.token, expiresAt: data.expires_at };
}

export function verifyWebhookSignature(secret: string, body: string, header: string | null) {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`);
  const received = Buffer.from(header);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function secretsMatch(expected: string, received: string | null | undefined) {
  if (!received) return false;
  const a = createHmac("sha256", "sudhaar-compare").update(expected).digest();
  const b = createHmac("sha256", "sudhaar-compare").update(received).digest();
  return timingSafeEqual(a, b);
}

export async function repoPermission(octokit: Octokit, owner: string, repo: string, login: string): Promise<Permission> {
  try {
    const { data } = await octokit.rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: login });
    const role = (data.role_name || data.permission) as string;
    if (role === "admin" || role === "maintain" || role === "write" || role === "triage" || role === "read") return role;
    return "none";
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 404 || status === 403) return "none";
    throw error;
  }
}

export function canWrite(permission: Permission) {
  return permission === "admin" || permission === "maintain" || permission === "write";
}

export function canRead(permission: Permission) {
  return permission !== "none";
}

export async function loginForGithubId(octokit: Octokit, githubId: string) {
  const { data } = await octokit.request("GET /user/{account_id}", { account_id: Number(githubId) });
  return (data as { login: string }).login;
}

export async function commentOnIssue(installationId: number, owner: string, repo: string, issueNumber: number, body: string) {
  try {
    await installationOctokit(installationId).rest.issues.createComment({ owner, repo, issue_number: issueNumber, body });
  } catch (error) {
    console.error(`[sudhaar] could not comment on ${owner}/${repo}#${issueNumber}: ${(error as Error).message}`);
  }
}

export async function dispatchWorker(runId: string) {
  const e = env();
  if (e.DISPATCH_MODE === "none") return { dispatched: false as const };
  const [owner, repo] = (e.DISPATCH_REPO ?? "").split("/");
  const octokit = new Octokit({ baseUrl: e.GITHUB_API_URL, auth: e.DISPATCH_TOKEN, userAgent: "sudhaar" });
  await octokit.rest.actions.createWorkflowDispatch({
    owner,
    repo,
    workflow_id: e.DISPATCH_WORKFLOW,
    ref: e.DISPATCH_REF,
    inputs: { run_id: runId },
  });
  return { dispatched: true as const };
}
