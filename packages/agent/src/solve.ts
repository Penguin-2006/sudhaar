import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { solveIssue, type Mode } from "./pipeline.js";
import { createSandbox, detectCommands } from "./sandbox.js";
import { readSettings, timeLog } from "./settings.js";
import { IGNORED_DIRS } from "./policy.js";
import { Workspace } from "./workspace.js";

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: "string" },
      issue: { type: "string" },
      title: { type: "string" },
      mode: { type: "string", default: "single" },
      steps: { type: "string", default: "30" },
      out: { type: "string", default: "sudhaar.patch" },
    },
  });
  if (!values.dir || !values.issue) {
    console.log("Usage: npm run solve -- --dir <repo folder> --issue <issue.md> [--title <title>] [--mode single|reviewer] [--steps 30]");
    process.exit(1);
  }
  const source = path.resolve(values.dir);
  const body = await readFile(path.resolve(values.issue), "utf8");
  const firstLine = body.split("\n").find((line) => line.trim()) ?? "Fix the issue";
  const title = values.title ?? firstLine.replace(/^#+\s*/, "");
  const work = path.join(await mkdtemp(path.join(os.tmpdir(), "sudhaar-solve-")), "repo");
  await cp(source, work, {
    recursive: true,
    filter: (src) => !IGNORED_DIRS.has(path.basename(src)) || src === source,
  });
  const settings = readSettings();
  const workspace = await Workspace.open(work);
  const commands = await detectCommands(work);
  const sandbox = createSandbox(settings.sandbox, workspace.root, commands);
  console.log(`Working copy: ${work}`);
  console.log(`Sandbox: ${sandbox.kind} | install: ${commands.install ?? "none"} | test: ${commands.test}`);
  const result = await solveIssue({
    issue: { number: null, title, body, repo: path.basename(source) },
    workspace,
    sandbox,
    coder: settings.coder,
    reviewer: settings.reviewer,
    mode: values.mode === "reviewer" ? "reviewer" : ("single" as Mode),
    maxSteps: Number(values.steps),
    reasoning: settings.reasoning,
    budget: { contextChars: settings.contextChars, maxOutputTokens: settings.maxOutputTokens },
    sink: timeLog("solve"),
  });
  console.log("\n=== Summary ===");
  console.log(result.summary || "(none)");
  console.log(`\nOutcome: ${result.outcome}`);
  console.log(`Final tests: ${result.finalTests ? (result.finalTests.passed ? "pass" : "fail") : "not run"}`);
  if (result.review) console.log(`Review: ${result.review.verdict} after ${result.review.rounds} round(s)`);
  console.log(
    `Usage: ${result.usage.steps} steps, ${result.usage.inputTokens} input + ${result.usage.outputTokens} output tokens, about $${result.usage.costUsd.toFixed(4)} at paid rates`,
  );
  if (result.policyProblems.length) console.log(`Policy problems:\n- ${result.policyProblems.join("\n- ")}`);
  if (result.diff) {
    await writeFile(path.resolve(values.out), result.diff, "utf8");
    console.log(`\nPatch written to ${path.resolve(values.out)}\n`);
    console.log(result.diff);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
