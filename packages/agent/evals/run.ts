import { appendFile, cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { solveIssue, type Mode } from "../src/pipeline.js";
import { ProcessSandbox, createSandbox, detectCommands } from "../src/sandbox.js";
import { readSettings } from "../src/settings.js";
import { Workspace } from "../src/workspace.js";
import { gradeTask, wilson, type Grade } from "./grade.js";
import { loadTasks, prepareTaskRepo } from "./tasks.js";

type Row = {
  task: string;
  mode: Mode;
  attempt: number;
  outcome: string;
  passed: boolean;
  testsPassed: boolean;
  violations: string[];
  steps: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  seconds: number;
  review: string | null;
  error: string | null;
  diff: string;
  problems: string[];
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function check() {
  const tasks = await loadTasks();
  let ok = true;
  for (const task of tasks) {
    const before = await prepareTaskRepo(task);
    const original = await gradeTask(task, before, []);
    const after = await prepareTaskRepo(task);
    await cp(path.join(task.dir, "solution"), after, { recursive: true });
    const solved = await gradeTask(task, after, []);
    const valid = !original.testsPassed && solved.testsPassed;
    ok &&= valid;
    console.log(`${valid ? "ok  " : "BAD "} ${task.name}: original ${original.testsPassed ? "passes" : "fails"}, solution ${solved.testsPassed ? "passes" : "fails"}`);
  }
  if (!ok) process.exitCode = 1;
}

async function main() {
  const { values } = parseArgs({
    options: {
      modes: { type: "string", default: "single,reviewer" },
      tasks: { type: "string" },
      repeat: { type: "string", default: "1" },
      steps: { type: "string", default: "24" },
      delay: { type: "string", default: "20" },
      check: { type: "boolean", default: false },
      docker: { type: "boolean", default: false },
      out: { type: "string", default: "eval-results" },
    },
  });
  if (values.check) return check();
  const settings = readSettings();
  const modes = values.modes.split(",").map((m) => m.trim()).filter((m): m is Mode => m === "single" || m === "reviewer");
  const tasks = await loadTasks(values.tasks?.split(",").map((t) => t.trim()));
  const repeat = Math.max(1, Number(values.repeat));
  const delayMs = Math.max(0, Number(values.delay)) * 1000;
  const rows: Row[] = [];
  console.log(`Evaluating ${tasks.length} tasks x ${modes.join("+")} x ${repeat} with ${settings.coder.spec.raw} (${values.docker ? "docker" : "process"} sandbox)`);
  for (const mode of modes) {
    for (let attempt = 1; attempt <= repeat; attempt += 1) {
      for (const task of tasks) {
        const started = Date.now();
        const root = await prepareTaskRepo(task);
        const workspace = await Workspace.open(root);
        const commands = await detectCommands(root);
        const sandbox = values.docker ? createSandbox("docker", workspace.root, commands) : new ProcessSandbox(workspace.root, commands);
        let row: Row;
        const problems: string[] = [];
        try {
          const result = await solveIssue({
            issue: { number: null, title: task.meta.title, body: task.issue, repo: `eval/${task.name}` },
            workspace,
            sandbox,
            coder: settings.coder,
            reviewer: settings.reviewer,
            mode,
            maxSteps: Number(values.steps),
            reasoning: settings.reasoning,
            budget: { contextChars: settings.contextChars, maxOutputTokens: settings.maxOutputTokens },
            sink: (event) => {
              if (event.kind === "error") problems.push(`${event.message}${event.detail ? `: ${event.detail}` : ""}`);
            },
            runBaseline: false,
          });
          const grade: Grade = await gradeTask(task, root, workspace.changes(), commands);
          row = {
            task: task.name,
            mode,
            attempt,
            outcome: result.outcome,
            passed: grade.passed && result.outcome === "changes",
            testsPassed: grade.testsPassed,
            violations: [...grade.violations, ...result.policyProblems],
            steps: result.usage.steps,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            costUsd: result.usage.costUsd,
            seconds: Math.round((Date.now() - started) / 1000),
            review: result.review ? `${result.review.verdict} (${result.review.rounds})` : null,
            error: null,
            diff: workspace.diff(),
            problems,
          };
        } catch (error) {
          row = {
            task: task.name,
            mode,
            attempt,
            outcome: "error",
            passed: false,
            testsPassed: false,
            violations: [],
            steps: 0,
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            seconds: Math.round((Date.now() - started) / 1000),
            review: null,
            error: error instanceof Error ? error.message : String(error),
            diff: workspace.diff(),
            problems,
          };
        }
        rows.push(row);
        console.log(
          `${row.passed ? "PASS" : "FAIL"} ${mode.padEnd(8)} ${task.name.padEnd(22)} ${row.steps} steps, ${row.seconds}s${row.violations.length ? ` violations: ${row.violations.join("; ")}` : ""}${row.error ? ` error: ${row.error}` : ""}`,
        );
        if (delayMs) await sleep(delayMs);
      }
    }
  }
  const lines = [
    "| Mode | Passed | Pass rate | 95% CI | Avg steps | Avg tokens | Est. cost | Avg time |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const mode of modes) {
    const subset = rows.filter((r) => r.mode === mode);
    const passed = subset.filter((r) => r.passed).length;
    const ci = wilson(passed, subset.length);
    const avg = (f: (r: Row) => number) => (subset.length ? subset.reduce((s, r) => s + f(r), 0) / subset.length : 0);
    lines.push(
      `| ${mode} | ${passed}/${subset.length} | ${((passed / Math.max(1, subset.length)) * 100).toFixed(0)}% | ${(ci.low * 100).toFixed(0)}-${(ci.high * 100).toFixed(0)}% | ${avg((r) => r.steps).toFixed(1)} | ${Math.round(avg((r) => r.inputTokens + r.outputTokens))} | $${subset.reduce((s, r) => s + r.costUsd, 0).toFixed(4)} | ${avg((r) => r.seconds).toFixed(0)}s |`,
    );
  }
  const taskLines = ["", "| Task | " + modes.join(" | ") + " |", "| --- | " + modes.map(() => "---").join(" | ") + " |"];
  for (const task of tasks) {
    taskLines.push(
      `| ${task.name} | ` +
        modes
          .map((mode) => {
            const subset = rows.filter((r) => r.task === task.name && r.mode === mode);
            const reviewerFailed = subset.some((r) => r.mode === "reviewer" && r.outcome === "changes" && r.review === null);
            return `${subset.filter((r) => r.passed).length}/${subset.length}${reviewerFailed ? "*" : ""}`;
          })
          .join(" | ") +
        " |",
    );
  }
  const footnote = rows.some((r) => r.mode === "reviewer" && r.outcome === "changes" && r.review === null)
    ? ["", "\\* The reviewer failed in this run, so the coder's patch was graded without a review."]
    : [];
  const markdown = [`## Sudhaar evals (${settings.coder.spec.raw})`, "", ...lines, ...taskLines, ...footnote, ""].join("\n");
  console.log(`\n${markdown}`);
  await mkdir(values.out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(path.join(values.out, `eval-${stamp}.json`), JSON.stringify({ model: settings.coder.spec.raw, rows }, null, 2));
  await writeFile(path.join(values.out, `eval-${stamp}.md`), markdown);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
