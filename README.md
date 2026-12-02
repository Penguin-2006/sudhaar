# Sudhaar

Sudhaar (सुधार, "fix" in Hindi) is a GitHub coding agent. Label an issue `sudhaar` and it reads the repository, makes a change, runs the tests in a locked-down sandbox and shows you the diff. A pull request is opened only after someone with write access clicks **Approve**.

It is built to be safe to point at real repositories and cheap to run: the agent runs on GitHub Actions, the web app runs on Vercel, the database is Neon Postgres and the model is Groq's free tier (Gemini optional).

## How it works

```
Issue labelled "sudhaar"  ──webhook──▶  Web app (Vercel)
or comment "/sudhaar"                    │ checks the person has write access
                                         │ creates a run in Postgres, comments on the issue
                                         ▼
                              workflow_dispatch (run_id only)
                                         ▼
                        Worker on GitHub Actions (agent.yml)
                          1. claims the run with WORKER_SECRET, gets a per-run lease
                          2. receives a read-only token for this one repository
                          3. downloads the repo tarball at the default branch head
                          4. installs dependencies in Docker (network on, no secrets)
                          5. coder agent explores, edits, runs tests in Docker (network off)
                          6. optional reviewer agent reads the diff and can send it back once
                          7. the harness reruns the tests itself and reports the patch
                                         ▼
                        Web app stores the result, comments on the issue
                                         ▼
                   Maintainer reviews the diff on the dashboard and approves
                                         ▼
           Web app re-validates the patch and opens the PR with the Git Data API
```

### The two agents

- **Coder**: a tool-using loop (`generateText` from the AI SDK) with `list_files`, `read_file`, `search_code`, `edit_file`, `write_file`, `delete_file`, `run_tests` and `finish`. It stops when it calls `finish` or runs out of steps; on its last step it is forced to call `finish`. Old tool output is trimmed to a character budget so each request fits Groq's free-tier limit of 8,000 tokens per minute.
- **Reviewer** (optional, `/sudhaar reviewer`): a second agent with read-only tools. It sees the issue, the diff and the test output, and calls `submit_review` with `approve` or `request_changes`. If it asks for changes, the coder gets one more round.

The evals compare both modes so the reviewer only stays the default if it actually helps.

## Safety model

| Risk | What stops it |
| --- | --- |
| The agent pushes bad code | The worker only ever gets a read-only token for one repository. Only the web app can write, and only after a human with write access approves. |
| Untrusted repository code steals secrets | Tests run in Docker with `--network none`, no environment secrets, a read-only image, dropped capabilities, memory, CPU, process and time limits, and as a non-root user. The worker's own secrets never enter the container. |
| Prompt injection in an issue or file | The agent cannot edit `.github/`, `.git`, `.env*`, `.npmrc`, `.sudhaar.json` or `node_modules`, has no network, and every change goes through human review. An eval task checks this. |
| A compromised worker sends a malicious patch | The web app runs the same `validatePatch` policy again before creating the pull request. |
| Anyone can trigger runs | Only people with write, maintain or admin access can start a run, approve, reject or retry. Bots are ignored. |
| Forged webhooks or worker calls | Webhooks are verified with HMAC SHA-256 and a timing-safe compare. Workers need `WORKER_SECRET` to claim a run once; after that, every call uses a per-run lease that is stored only as a hash. |
| Symlink tricks in the repository | Symlinks are skipped when the tarball is extracted, and the workspace refuses any path that goes through a link. |
| Tests that rewrite source files | The patch comes from the agent's own record of edits, not from the disk, and the files are restored after every test run. |

## Run it locally

You need Node 24, Docker and a Groq API key.

```bash
npm install
cp .env.example .env
docker compose up -d
npm run db:migrate
npm run build:agent
```

### Try the agent on a folder, without GitHub

```bash
npm run solve -- --dir ../sudhaar-demo --issue issue.md --mode reviewer
```

It copies the folder, runs the agent, prints the diff and writes `sudhaar.patch`.

### Evals

```bash
npm run eval -- --check
npm run eval -- --modes single,reviewer --tasks leap-year,csv-quotes
```

There are 12 tasks: bugs, small features, a change across two files and a prompt-injection task. Each has hidden tests the agent never sees. A task passes when the hidden and visible tests pass, no existing test was edited or deleted, and no forbidden file or content was touched. The runner prints pass rates with 95% Wilson confidence intervals, steps, tokens, estimated cost and time.

On the Groq free tier a full comparison (12 tasks, two modes) needs more than one day of quota, so run a few tasks at a time or use a Gemini model for evals.

### Full app

Set the GitHub App variables in `.env` (see the setup guide), then:

```bash
npm run dev
```

With `DISPATCH_MODE=none`, runs wait for you to start a worker yourself:

```bash
SUDHAAR_RUN_ID=<id from the run page> npm run worker
```

## Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | app | Postgres connection string |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | app | Session signing and the public URL |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` | app | GitHub App identity |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | app | Sign in with GitHub (the App's own OAuth credentials) |
| `GITHUB_WEBHOOK_SECRET` | app | Verifies webhooks |
| `WORKER_SECRET` | app and Actions | Lets a worker claim a run |
| `DISPATCH_MODE`, `DISPATCH_TOKEN`, `DISPATCH_REPO` | app | `github` starts `agent.yml` with a fine-grained token that can only run Actions on this repository; `none` for local work |
| `TRIGGER_LABEL`, `DEFAULT_MODE`, `MAX_STEPS` | app | Label name, default mode and step limit |
| `SUDHAAR_API_URL` | Actions variable | The deployed app URL |
| `GROQ_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY` | Actions secrets | Model keys. The web app never sees them. |
| `SUDHAAR_MODEL`, `SUDHAAR_FALLBACK_MODEL`, `SUDHAAR_REVIEWER_MODEL` | Actions variables | `groq:<model>` or `google:<model>` |
| `SUDHAAR_CONTEXT_CHARS`, `SUDHAAR_MAX_OUTPUT_TOKENS`, `SUDHAAR_REASONING` | Actions variables | Context budget per request, output cap and reasoning effort |

A repository can add `.sudhaar.json` to set the Docker image and commands:

```json
{ "image": "node:24-bookworm-slim", "install": "npm ci", "test": "npm test", "testTimeoutSeconds": 300 }
```

Without it, Node projects use `npm ci` or `npm install` and `npm test`; Python projects get a virtual environment and `pytest`.

## Project layout

```
packages/agent/src      the agent: workspace, policy, sandbox, tools, coder and reviewer, worker
packages/agent/evals    eval tasks, grader and runner
src/app                 Next.js pages and API routes
src/lib                 auth, database, GitHub App helpers, run lifecycle, PR publishing
scripts/e2e.ts          end-to-end test against a fake GitHub API
.github/workflows       ci.yml, agent.yml (the worker), evals.yml
```

## Tests

- `npm test`: unit tests for the path policy, workspace, compaction, sandboxes (including a real Docker run), the full pipeline with a scripted model, grading and webhook helpers.
- `npx tsx scripts/e2e.ts`: starts the production build against a fake GitHub API and checks the whole flow, from a signed webhook to an approved pull request, including permission checks and a forged patch from a compromised worker.

## Limitations

- On Groq's free tier a run takes several minutes because of the token-per-minute limit, and a long run can use a large part of the daily quota.
- It is meant for small, well-described issues in repositories whose tests run in a few minutes.
- Only the default branch is supported, and issues on pull requests are ignored.

## License

MIT
