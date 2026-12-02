import { spawn, type ChildProcess } from "node:child_process";
import { createHmac, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import { create } from "tar";
import { MockLanguageModelV4 } from "ai/test";
import { WorkerApi, createEventBuffer } from "../packages/agent/src/api";
import { solveIssue } from "../packages/agent/src/pipeline";
import { downloadRepo } from "../packages/agent/src/repo";
import { ProcessSandbox, detectCommands } from "../packages/agent/src/sandbox";
import { Workspace } from "../packages/agent/src/workspace";
import type { AgentEvent } from "../packages/agent/src/events";
import * as schema from "../src/lib/db/schema";

const APP_PORT = 3100;
const GH_PORT = 3200;
const APP = `http://localhost:${APP_PORT}`;
const GH = `http://localhost:${GH_PORT}`;
const DATABASE_URL = process.env.E2E_DATABASE_URL ?? "postgres://sudhaar:sudhaar@localhost:5432/sudhaar_test";
const WEBHOOK_SECRET = randomBytes(24).toString("hex");
const WORKER_SECRET = randomBytes(32).toString("hex");
const AUTH_SECRET = randomBytes(32).toString("hex");
const BASE_SHA = "a".repeat(40);
const REPO = { id: 9001, owner: "acme", name: "calc" };
const USERS: Record<string, { id: number; role: string }> = {
  alice: { id: 101, role: "write" },
  bob: { id: 102, role: "read" },
  carol: { id: 103, role: "none" },
};

type Call = { method: string; path: string; body: unknown; auth: string | undefined };
const calls: Call[] = [];
const minted = new Set<string>();
let counter = 0;

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

function send(res: ServerResponse, status: number, data?: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(data === undefined ? "" : JSON.stringify(data));
}

async function tarball() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sudhaar-e2e-src-"));
  const top = path.join(dir, "acme-calc-aaaaaaa");
  await mkdir(path.join(top, "src"), { recursive: true });
  await mkdir(path.join(top, "test"), { recursive: true });
  await writeFile(path.join(top, "package.json"), JSON.stringify({ name: "calc", type: "module", scripts: { test: "node --test" } }));
  await writeFile(path.join(top, "src/math.js"), "export function add(a, b) {\n  return a - b;\n}\n");
  await writeFile(
    path.join(top, "test/math.test.js"),
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { add } from "../src/math.js";\ntest("add", () => assert.equal(add(2, 3), 5));\n',
  );
  const stream = create({ cwd: dir, gzip: true }, ["acme-calc-aaaaaaa"]) as unknown as ReadableStream<Uint8Array>;
  return Buffer.from(await new Response(stream).arrayBuffer());
}

function startFakeGitHub(archive: Buffer) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", GH);
    const body = req.method === "GET" ? null : await readBody(req);
    const auth = req.headers.authorization;
    calls.push({ method: req.method ?? "", path: url.pathname, body, auth });
    const p = decodeURIComponent(url.pathname);
    const repoPrefix = `/repos/${REPO.owner}/${REPO.name}`;
    let m: RegExpExecArray | null;
    if (req.method === "POST" && (m = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(p))) {
      const token = `ghs_fake_${++counter}`;
      minted.add(token);
      return send(res, 201, { token, expires_at: new Date(Date.now() + 3600_000).toISOString(), permissions: (body as { permissions?: object })?.permissions ?? {} });
    }
    if (req.method === "GET" && (m = /^\/user\/(\d+)$/.exec(p))) {
      const entry = Object.entries(USERS).find(([, u]) => u.id === Number(m![1]));
      return entry ? send(res, 200, { login: entry[0], id: entry[1].id }) : send(res, 404, { message: "Not Found" });
    }
    if (req.method === "POST" && p === "/repos/acme/sudhaar/actions/workflows/agent.yml/dispatches") {
      return auth === "token github_pat_fake" ? send(res, 204) : send(res, 401, { message: "Bad credentials" });
    }
    if (!p.startsWith(repoPrefix)) return send(res, 404, { message: `unhandled ${p}` });
    const rest = p.slice(repoPrefix.length);
    if (req.method === "GET" && rest === "") return send(res, 200, { id: REPO.id, name: REPO.name, default_branch: "main", owner: { login: REPO.owner } });
    if (req.method === "GET" && (m = /^\/collaborators\/([^/]+)\/permission$/.exec(rest))) {
      const user = USERS[m[1]];
      if (!user || user.role === "none") return send(res, 404, { message: "Not Found" });
      return send(res, 200, { permission: user.role, role_name: user.role });
    }
    if (req.method === "GET" && (m = /^\/issues\/(\d+)$/.exec(rest))) {
      return send(res, 200, { number: Number(m[1]), title: "add() subtracts", body: "add(2, 3) returns -1 instead of 5.", state: "open" });
    }
    if (req.method === "POST" && /^\/issues\/\d+\/comments$/.test(rest)) return send(res, 201, { id: ++counter });
    if (req.method === "GET" && rest === "/git/ref/heads/main") return send(res, 200, { ref: "refs/heads/main", object: { sha: BASE_SHA, type: "commit" } });
    if (req.method === "GET" && rest === `/tarball/${BASE_SHA}`) {
      const token = auth?.replace(/^(Bearer|token) /, "") ?? "";
      if (!minted.has(token)) return send(res, 401, { message: "Bad credentials" });
      res.writeHead(200, { "content-type": "application/x-gzip" });
      return res.end(archive);
    }
    if (req.method === "GET" && rest === `/git/commits/${BASE_SHA}`) return send(res, 200, { sha: BASE_SHA, tree: { sha: "tree0" } });
    if (req.method === "GET" && rest === "/git/trees/tree0") {
      return send(res, 200, {
        sha: "tree0",
        truncated: false,
        tree: [
          { path: "package.json", mode: "100644", type: "blob", sha: "b1" },
          { path: "src", mode: "040000", type: "tree", sha: "t1" },
          { path: "src/math.js", mode: "100644", type: "blob", sha: "b2" },
          { path: "test/math.test.js", mode: "100644", type: "blob", sha: "b3" },
        ],
      });
    }
    if (req.method === "POST" && rest === "/git/blobs") return send(res, 201, { sha: `blob${++counter}` });
    if (req.method === "POST" && rest === "/git/trees") return send(res, 201, { sha: "tree1" });
    if (req.method === "POST" && rest === "/git/commits") return send(res, 201, { sha: "c".repeat(40) });
    if (req.method === "POST" && rest === "/git/refs") return send(res, 201, { ref: (body as { ref: string }).ref });
    if (req.method === "POST" && rest === "/pulls") return send(res, 201, { number: 42, html_url: `https://github.com/${REPO.owner}/${REPO.name}/pull/42` });
    return send(res, 404, { message: `unhandled ${req.method} ${p}` });
  });
  return new Promise<typeof server>((resolve) => server.listen(GH_PORT, () => resolve(server)));
}


function webhook(event: string, payload: object, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify(payload);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return fetch(`${APP}/api/github/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-github-event": event, "x-hub-signature-256": signature, "x-github-delivery": randomBytes(8).toString("hex") },
    body,
  });
}

function issuePayload(number: number, sender: string, extra: object = {}) {
  return {
    installation: { id: 77 },
    repository: { id: REPO.id, name: REPO.name, owner: { login: REPO.owner } },
    issue: { number, title: "add() subtracts", state: "open" },
    sender: { login: sender, type: "User" },
    ...extra,
  };
}

async function waitFor<T>(label: string, check: () => Promise<T | null | undefined | false>, timeoutMs = 15_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function sessionCookie(db: ReturnType<typeof drizzle<typeof schema>>, login: string) {
  const userId = `user_${login}`;
  await db.insert(schema.user).values({ id: userId, name: login, email: `${login}@example.com`, emailVerified: true, githubLogin: login }).onConflictDoNothing();
  await db
    .insert(schema.account)
    .values({ id: `acct_${login}`, accountId: String(USERS[login].id), providerId: "github", userId, updatedAt: new Date() })
    .onConflictDoNothing();
  const token = randomBytes(24).toString("base64url");
  await db.insert(schema.session).values({ id: `sess_${login}_${token.slice(0, 6)}`, token, userId, expiresAt: new Date(Date.now() + 3600_000), updatedAt: new Date() });
  const signature = createHmac("sha256", AUTH_SECRET).update(token).digest("base64");
  return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
}

function scriptedModel() {
  const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };
  const call = (toolName: string, input: object, i: number) => ({
    content: [{ type: "tool-call" as const, toolCallId: `e2e_${i}`, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
    usage,
    warnings: [],
  });
  return new MockLanguageModelV4({
    provider: "mock",
    modelId: "openai/gpt-oss-120b",
    doGenerate: [
      call("read_file", { path: "src/math.js" }, 1),
      call("edit_file", { path: "src/math.js", oldText: "return a - b;", newText: "return a + b;" }, 2),
      call("run_tests", {}, 3),
      call("finish", { summary: "add() subtracted; it now adds." }, 4),
    ],
  });
}

async function main() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
  const sql = postgres(DATABASE_URL, { max: 2 });
  const db = drizzle({ client: sql, schema });
  await sql`truncate run_events, runs, installations, session, account, "user" cascade`;
  const gh = await startFakeGitHub(await tarball());
  const env = {
    ...process.env,
    PORT: String(APP_PORT),
    DATABASE_URL,
    BETTER_AUTH_SECRET: AUTH_SECRET,
    BETTER_AUTH_URL: APP,
    GITHUB_APP_ID: "123",
    GITHUB_APP_SLUG: "sudhaar-test",
    GITHUB_APP_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n"),
    GITHUB_CLIENT_ID: "Iv1.test",
    GITHUB_CLIENT_SECRET: "test-secret",
    GITHUB_WEBHOOK_SECRET: WEBHOOK_SECRET,
    GITHUB_API_URL: GH,
    WORKER_SECRET,
    DISPATCH_MODE: "github",
    DISPATCH_TOKEN: "github_pat_fake",
    DISPATCH_REPO: "acme/sudhaar",
    AUTH_RATE_LIMIT: "off",
    NODE_ENV: "production" as const,
  };
  const app: ChildProcess = spawn("npx", ["next", "start", "-p", String(APP_PORT)], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  app.stderr?.on("data", (d) => process.stderr.write(`[app] ${d}`));
  let passed = 0;
  const step = (name: string) => {
    passed += 1;
    console.log(`ok ${passed} - ${name}`);
  };
  try {
    await waitFor("app", async () => (await fetch(`${APP}/api/health`).catch(() => null))?.ok, 60_000);
    step("app is healthy");

    assert.equal((await webhook("issues", issuePayload(7, "alice", { action: "labeled", label: { name: "sudhaar" } }), "wrong-secret-0000")).status, 401);
    step("rejects a webhook with a bad signature");

    assert.equal((await webhook("installation", { action: "created", installation: { id: 77, account: { login: "acme", type: "Organization" } }, sender: { login: "alice", type: "User" } })).status, 200);
    const [inst] = await db.select().from(schema.installations);
    assert.equal(inst.accountLogin, "acme");
    step("records the installation");

    const ignored = await (await webhook("issue_comment", issuePayload(7, "bob", { action: "created", comment: { body: "/sudhaar" } }))).json();
    assert.match(ignored.ignored, /read access/);
    const bot = await (await webhook("issue_comment", { ...issuePayload(7, "sudhaar[bot]", { action: "created", comment: { body: "/sudhaar" } }), sender: { login: "sudhaar[bot]", type: "Bot" } })).json();
    assert.match(bot.ignored, /bot/);
    step("ignores commands from readers and bots");

    const created = await webhook("issues", issuePayload(7, "alice", { action: "labeled", label: { name: "sudhaar" } }));
    assert.equal(created.status, 202);
    const { runId } = (await created.json()) as { runId: string };
    const dispatch = await waitFor("dispatch", async () => calls.find((c) => c.path === "/repos/acme/sudhaar/actions/workflows/agent.yml/dispatches"));
    assert.deepEqual(dispatch.body, { ref: "main", inputs: { run_id: runId } });
    assert.equal(dispatch.auth, "token github_pat_fake");
    await waitFor("start comment", async () => calls.find((c) => c.path.endsWith("/issues/7/comments") && JSON.stringify(c.body).includes(runId)));
    step("label creates a run, comments and dispatches the worker");

    const dup = await (await webhook("issue_comment", issuePayload(7, "alice", { action: "created", comment: { body: "/sudhaar reviewer" } }))).json();
    assert.equal(dup.duplicateOf, runId);
    step("a second trigger for the same issue is deduplicated");

    const badClaim = await fetch(`${APP}/api/worker/claim`, { method: "POST", headers: { authorization: "Bearer nope", "content-type": "application/json" }, body: JSON.stringify({ runId }) });
    assert.equal(badClaim.status, 401);
    step("worker claim requires the worker secret");

    const api = new WorkerApi(APP, WORKER_SECRET, runId);
    const claim = await api.claim();
    assert.equal(claim.repo.sha, BASE_SHA);
    assert.equal(claim.issue.body, "add(2, 3) returns -1 instead of 5.");
    const tokenCall = calls.filter((c) => c.path === "/app/installations/77/access_tokens").find((c) => (c.body as { repository_ids?: number[] })?.repository_ids);
    assert.deepEqual(tokenCall?.body, { repository_ids: [REPO.id], permissions: { contents: "read" } });
    const again = await fetch(`${APP}/api/worker/claim`, { method: "POST", headers: { authorization: `Bearer ${WORKER_SECRET}`, "content-type": "application/json" }, body: JSON.stringify({ runId }) });
    assert.equal(again.status, 409);
    step("claim returns a read-only single-repo token and works only once");

    const badEvents = await fetch(`${APP}/api/worker/runs/${runId}/events`, { method: "POST", headers: { authorization: `Bearer ${WORKER_SECRET}`, "content-type": "application/json" }, body: JSON.stringify({ events: [] }) });
    assert.equal(badEvents.status, 401);
    step("worker updates need the per-run lease, not the shared secret");

    const work = await mkdtemp(path.join(os.tmpdir(), "sudhaar-e2e-work-"));
    const repoDir = path.join(work, "repo");
    await downloadRepo(claim.repo, claim.token, repoDir, GH);
    const workspace = await Workspace.open(repoDir);
    const sandbox = new ProcessSandbox(workspace.root, await detectCommands(repoDir));
    const buffer = createEventBuffer(api, 500);
    const model = scriptedModel();
    const result = await solveIssue({
      issue: { number: 7, title: claim.issue.title, body: claim.issue.body, repo: claim.repo.fullName },
      workspace,
      sandbox,
      coder: { model, spec: { provider: "groq", modelId: "openai/gpt-oss-120b", raw: "groq:openai/gpt-oss-120b" }, fallback: null, state: { fallbackCalls: 0 } },
      mode: claim.run.mode,
      maxSteps: claim.run.maxSteps,
      sink: (event: Omit<AgentEvent, "at">) => buffer.push({ ...event, at: new Date().toISOString() }),
    });
    await buffer.close();
    await api.complete(result);
    await rm(work, { recursive: true, force: true });
    const [afterRun] = await db.select().from(schema.runs).where(eq(schema.runs.id, runId));
    assert.equal(afterRun.status, "awaiting_approval");
    const events = await db.select().from(schema.runEvents).where(eq(schema.runEvents.runId, runId));
    assert.ok(events.some((e) => e.message === "edit_file src/math.js"));
    assert.ok(calls.some((c) => c.path.endsWith("/issues/7/comments") && JSON.stringify(c.body).includes("ready for review")));
    step("worker downloads the repo, fixes it, streams events and reports the result");

    const alice = await sessionCookie(db, "alice");
    const bob = await sessionCookie(db, "bob");
    const carol = await sessionCookie(db, "carol");
    const dashboard = await (await fetch(`${APP}/dashboard`, { headers: { cookie: alice } })).text();
    assert.ok(dashboard.includes("add() subtracts"), "dashboard lists the run");
    const page = await (await fetch(`${APP}/runs/${runId}`, { headers: { cookie: alice } })).text();
    assert.ok(page.includes("Approve and open pull request"));
    assert.ok(page.includes("return a + b;"));
    step("signed-in maintainer sees the run, diff and approve button");

    const bobPage = await (await fetch(`${APP}/runs/${runId}`, { headers: { cookie: bob } })).text();
    assert.ok(bobPage.includes("Only people with write access"));
    assert.equal((await fetch(`${APP}/api/runs/${runId}/approve`, { method: "POST", headers: { cookie: bob } })).status, 403);
    assert.equal((await fetch(`${APP}/api/runs/${runId}`, { headers: { cookie: carol } })).status, 404);
    assert.equal((await fetch(`${APP}/api/runs/${runId}/approve`, { method: "POST" })).status, 401);
    step("readers cannot approve, outsiders cannot see the run");

    const approved = await fetch(`${APP}/api/runs/${runId}/approve`, { method: "POST", headers: { cookie: alice } });
    const approvedBody = (await approved.json()) as { status: string; prUrl: string };
    assert.equal(approved.status, 200, JSON.stringify(approvedBody));
    assert.equal(approvedBody.status, "pr_opened");
    const blob = calls.find((c) => c.path.endsWith("/git/blobs"));
    assert.equal(Buffer.from((blob?.body as { content: string }).content, "base64").toString("utf8"), "export function add(a, b) {\n  return a + b;\n}\n");
    const tree = calls.find((c) => c.path.endsWith("/git/trees") && c.method === "POST")?.body as { base_tree: string; tree: { path: string }[] };
    assert.equal(tree.base_tree, "tree0");
    assert.deepEqual(tree.tree.map((t) => t.path), ["src/math.js"]);
    const commit = calls.find((c) => c.path.endsWith("/git/commits") && c.method === "POST")?.body as { parents: string[]; message: string };
    assert.deepEqual(commit.parents, [BASE_SHA]);
    assert.match(commit.message, /Co-authored-by: alice <101\+alice@users\.noreply\.github\.com>/);
    const ref = calls.find((c) => c.path.endsWith("/git/refs"))?.body as { ref: string };
    assert.match(ref.ref, /^refs\/heads\/sudhaar\/issue-7-/);
    const pull = calls.find((c) => c.path.endsWith("/pulls"))?.body as { body: string; base: string };
    assert.equal(pull.base, "main");
    assert.match(pull.body, /Closes #7/);
    assert.match(pull.body, /Approved by @alice/);
    step("approval opens a pull request through the Git Data API");

    assert.equal((await fetch(`${APP}/api/runs/${runId}/approve`, { method: "POST", headers: { cookie: alice } })).status, 409);
    step("a run cannot be approved twice");

    const second = (await (await webhook("issue_comment", issuePayload(8, "alice", { action: "created", comment: { body: "/sudhaar reviewer" } }))).json()) as { runId: string };
    const [secondRun] = await db.select().from(schema.runs).where(eq(schema.runs.id, second.runId));
    assert.equal(secondRun.mode, "reviewer");
    const evil = new WorkerApi(APP, WORKER_SECRET, second.runId);
    await waitFor("second run queued", async () => (await db.select().from(schema.runs).where(eq(schema.runs.id, second.runId)))[0]?.status === "queued");
    await evil.claim();
    const forged = { ...result, changes: [{ path: ".github/workflows/steal.yml", content: "on: push" }], diff: "forged" };
    await evil.complete(forged);
    const [secondAfter] = await db.select().from(schema.runs).where(eq(schema.runs.id, second.runId));
    assert.equal(secondAfter.status, "failed");
    assert.match(secondAfter.error ?? "", /github/);
    step("the app re-checks the patch and refuses workflow changes from a compromised worker");

    const retry = await fetch(`${APP}/api/runs/${second.runId}/retry`, { method: "POST", headers: { cookie: alice, "content-type": "application/json" }, body: JSON.stringify({ mode: "single" }) });
    const retryBody = (await retry.json()) as { id: string; status: string };
    assert.equal(retry.status, 200, JSON.stringify(retryBody));
    assert.notEqual(retryBody.id, second.runId);
    await waitFor("retry dispatch", async () => calls.find((c) => c.path.endsWith("/dispatches") && JSON.stringify(c.body).includes(retryBody.id)));
    step("a maintainer can retry a failed run");

    console.log(`\nAll ${passed} end-to-end checks passed.`);
  } finally {
    try {
      if (app.pid) process.kill(-app.pid, "SIGTERM");
    } catch {}
    gh.close();
    await sql.end();
  }
}


main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
