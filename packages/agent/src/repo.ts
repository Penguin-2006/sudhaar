import { mkdir } from "node:fs/promises";
import { extract } from "tar";

export type RepoRef = { owner: string; name: string; sha: string };

export async function extractTarball(input: ReadableStream<Uint8Array> | Uint8Array, dest: string) {
  await mkdir(dest, { recursive: true });
  let skipped = 0;
  await extract({
    input,
    cwd: dest,
    strip: 1,
    filter: (_path, entry) => {
      const ok = entry.type === "File" || entry.type === "OldFile" || entry.type === "Directory";
      if (!ok) skipped += 1;
      return ok;
    },
  });
  return { skippedEntries: skipped };
}

export async function downloadRepo(ref: RepoRef, token: string, dest: string, apiUrl = "https://api.github.com") {
  const url = `${apiUrl.replace(/\/$/, "")}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.name)}/tarball/${encodeURIComponent(ref.sha)}`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "sudhaar-worker",
    },
    redirect: "follow",
  });
  if (!response.ok || !response.body) {
    throw new Error(`Downloading ${ref.owner}/${ref.name}@${ref.sha.slice(0, 7)} failed with HTTP ${response.status}.`);
  }
  return extractTarball(response.body, dest);
}
