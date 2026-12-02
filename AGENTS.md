# Notes for coding agents working on this repository

- Node 24, npm workspaces. The root is the Next.js web app; `packages/agent` is the coding agent and worker.
- Build the agent before anything that imports it: `npm run build:agent`.
- Checks: `npm run typecheck`, `npm test`, `npm run eval -- --check`, and `npx tsx scripts/e2e.ts` (needs a Postgres database at `postgres://sudhaar:sudhaar@localhost:5432/sudhaar_test` and a production build from `npm run build`).
- The code has no comments by design. Explain decisions in commit messages or the README instead.
- Never commit `.env` files or private keys.
- Safety rules live in `packages/agent/src/policy.ts` and are enforced twice: by the agent's workspace and again by the web app before a pull request is created. Keep both paths using `validatePatch`.
- The worker must never receive a token that can write to a user's repository. Pull requests are created only in `src/lib/publish.ts` after a human approves.
- Eval tasks live in `packages/agent/evals/tasks/<name>` with `repo/`, `hidden/`, `solution/`, `issue.md` and `task.json`. `npm run eval -- --check` proves each hidden test fails on the original code and passes on the solution.
