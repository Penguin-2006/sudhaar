import Link from "next/link";
import { SignInButton, SignOutButton } from "@/app/components/sign-in-button";
import { StatusBadge } from "@/app/components/status-badge";
import { currentSession } from "@/lib/auth";
import { visibleRuns } from "@/lib/runs";

export const dynamic = "force-dynamic";

function ago(date: Date) {
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86_400)}d ago`;
}

export default async function Dashboard() {
  const session = await currentSession();
  if (!session) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Runs</h1>
        <p className="text-neutral-600">Sign in with GitHub to see runs for repositories you can access.</p>
        <SignInButton />
      </div>
    );
  }
  const runs = await visibleRuns(session.user.id);
  const login = (session.user as { githubLogin?: string | null }).githubLogin ?? session.user.name;
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Runs</h1>
        <div className="flex items-center gap-3 text-sm text-neutral-600">
          <span>@{login}</span>
          <SignOutButton />
        </div>
      </div>
      {runs.length === 0 ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-6 text-sm text-neutral-600">
          No runs yet. Install the GitHub App on a repository, then add the <code>sudhaar</code> label to an issue or comment{" "}
          <code>/sudhaar</code>.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-200 text-xs text-neutral-500">
              <tr>
                <th className="px-4 py-2 font-medium">Issue</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Mode</th>
                <th className="px-4 py-2 font-medium">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {runs.map((run) => (
                <tr key={run.id} className="hover:bg-neutral-50">
                  <td className="px-4 py-3">
                    <Link href={`/runs/${run.id}`} className="font-medium hover:underline">
                      {run.issueTitle}
                    </Link>
                    <div className="text-xs text-neutral-500">
                      {run.owner}/{run.repo}#{run.issueNumber} by @{run.triggeredBy}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={run.status} />
                  </td>
                  <td className="px-4 py-3 text-neutral-600">{run.mode}</td>
                  <td className="px-4 py-3 text-neutral-600">{ago(run.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
