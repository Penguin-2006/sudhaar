import Link from "next/link";
import { SignInButton } from "@/app/components/sign-in-button";
import { currentSession } from "@/lib/auth";

const STEPS = [
  ["Label an issue", "Add the sudhaar label to an issue, or comment /sudhaar (or /sudhaar reviewer for a second agent that reviews the patch)."],
  ["The agent works in a sandbox", "A GitHub Actions machine downloads your repository with a read-only token. The agent explores the code, edits files and runs your tests inside a Docker container with no network and no secrets."],
  ["You review the diff", "The dashboard shows a live timeline, the diff, test results before and after, and the reviewer's verdict."],
  ["Approve to open a pull request", "Nothing touches your repository until someone with write access clicks Approve. Then Sudhaar opens a pull request that closes the issue."],
];

function installUrl() {
  const slug = process.env.GITHUB_APP_SLUG;
  return slug ? `https://github.com/apps/${slug}/installations/new` : null;
}

export default async function Home() {
  const session = await currentSession().catch(() => null);
  const install = installUrl();
  return (
    <div className="space-y-10">
      <section className="space-y-4">
        <h1 className="text-3xl font-semibold tracking-tight">Sudhaar fixes GitHub issues and waits for your approval.</h1>
        <p className="max-w-2xl text-neutral-600">
          A coding agent for small, well-described issues. It reads your repository, makes the change, runs your tests in an isolated
          sandbox and shows you the result. A pull request is opened only after a maintainer approves.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {session ? (
            <Link href="/dashboard" className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700">
              Open your runs
            </Link>
          ) : (
            <SignInButton />
          )}
          {install ? (
            <a href={install} className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium hover:bg-neutral-100">
              Install on a repository
            </a>
          ) : null}
        </div>
      </section>
      <section>
        <h2 className="mb-4 text-lg font-semibold">How it works</h2>
        <ol className="grid gap-4 sm:grid-cols-2">
          {STEPS.map(([title, text], index) => (
            <li key={title} className="rounded-lg border border-neutral-200 bg-white p-4">
              <p className="text-sm font-medium">
                {index + 1}. {title}
              </p>
              <p className="mt-1 text-sm text-neutral-600">{text}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="rounded-lg border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
        <p className="font-medium text-neutral-900">Safety rules the agent cannot break</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>It never receives a token that can write to your repository.</li>
          <li>It cannot change workflows in .github/, .env files or the Sudhaar config, and cannot delete its way to green tests unnoticed.</li>
          <li>Your code runs in a container with no network access, no secrets, limited memory and a time limit.</li>
          <li>Only people with write access can start a run or approve a change.</li>
        </ul>
      </section>
    </div>
  );
}
